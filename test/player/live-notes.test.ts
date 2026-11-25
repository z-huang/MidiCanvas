// Live songs (built from `notes` or grown with appendNotes) are played by Player's own note scheduler: notes are sent
// to the synth ~100 ms ahead with `{ time }` in AudioContext time.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, flush, installAudioGlobals } from "../support/fake-audio";
import { note, smf, tempo } from "../support/midi";
import { setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** Pitches 60, 61, … at 0, 0.5, 1.0 … s, 0.25 s long. */
const SCALE = Array.from({ length: 8 }, (_, i) => ({ pitch: 60 + i, start: i * 0.5, duration: 0.25 }));

async function livePlayer(o: { rate?: number; startAt?: number } = {}) {
  const env = setup({ player: { playbackRate: o.rate ?? 1 } });
  await env.player.load({ notes: [{ name: "Piano", program: 4, notes: SCALE }] });
  await advance(1.234); // the context clock is not at 0 when playback starts
  if (o.startAt) env.player.seek(o.startAt);
  await env.player.play();
  const runStart = env.ctx.currentTime;
  return { ...env, runStart };
}

// Regression: 09ff8d9. Notes are scheduled in context time: noteOn time = runStartCtx + (start - position) / rate, so
// they line up with audio tracks started on the same clock (the patched worklet plays them at exactly that time).
describe("note times on the context clock", () => {
  test("rate 1 from 0: noteOn / noteOff at runStart + note time", async () => {
    const { synth, runStart } = await livePlayer();
    await advance(1.2);
    const ons = synth.noteOns();
    expect(ons.map((n) => n.pitch)).toEqual([60, 61, 62]);
    ons.forEach((n, i) => expect(n.time).toBeCloseTo(runStart + i * 0.5, 9));
    const offs = synth.noteOffs();
    expect(offs.slice(0, 2).map((n) => n.time! - runStart)).toEqual([expect.closeTo(0.25, 9), expect.closeTo(0.75, 9)]);
  });

  test("rate 2 from a seek to 1.2 s: (start - position) / rate", async () => {
    const { synth, runStart } = await livePlayer({ rate: 2, startAt: 1.2 });
    await advance(0.5); // song time 1.2 → 2.2
    const ons = synth.noteOns();
    expect(ons.map((n) => n.pitch)).toEqual([63, 64]); // 1.5 s and 2.0 s; the 1.0 s note is behind the start
    expect(ons[0].time).toBeCloseTo(runStart + (1.5 - 1.2) / 2, 9);
    expect(ons[1].time).toBeCloseTo(runStart + (2.0 - 1.2) / 2, 9);
  });

  test("events are sent ahead of time, never more than the look-ahead (~100 ms × rate) early", async () => {
    const { synth } = await livePlayer();
    await advance(3);
    for (const e of [...synth.noteOns(), ...synth.noteOffs()]) {
      expect(e.time! - e.sentAt).toBeGreaterThanOrEqual(0);
      expect(e.time! - e.sentAt).toBeLessThanOrEqual(0.1 + 0.03); // look-ahead + one scheduler interval
    }
  });

  test("lanes are set up on start: controller reset (121) and their program (none for drums)", async () => {
    const env = setup();
    await env.player.load({ notes: [{ program: 4, notes: SCALE }, { isDrum: true, notes: SCALE }] });
    await env.player.play();
    const setupEvents = env.synth.log.filter((e) => e.type === "controllerChange" || e.type === "programChange");
    expect(setupEvents).toEqual([
      { type: "controllerChange", channel: 0, controller: 121, value: 0 },
      { type: "programChange", channel: 0, program: 4 },
      { type: "controllerChange", channel: 9, controller: 121, value: 0 },
    ]);
    expect(env.seq.ops).not.toContain("play"); // the sequencer isn't used for live songs
  });
});

describe("late notes", () => {
  test("a note appended a little late (< 40 ms) plays right away: its time is clamped to now", async () => {
    const env = await livePlayer();
    await advance(2.11); // between notes
    const t = env.player.currentTime;
    env.player.appendNotes("Piano", [{ pitch: 90, start: t - 0.02, duration: 0.3 }]);
    await advance(0.03);
    const on = env.synth.noteOns().find((n) => n.pitch === 90)!;
    expect(on).toBeDefined();
    expect(on.time).toBe(on.sentAt); // not in the past
  });

  test("a note appended well after its start (> 40 ms) is skipped", async () => {
    const env = await livePlayer();
    await advance(2.11);
    env.player.appendNotes("Piano", [{ pitch: 91, start: env.player.currentTime - 0.2, duration: 1 }]);
    await advance(0.1);
    expect(env.synth.noteOns().find((n) => n.pitch === 91)).toBeUndefined();
  });

  test("a note appended ahead of the playhead is heard when playback reaches it", async () => {
    const env = await livePlayer();
    await advance(0.5);
    env.player.appendNotes("Piano", [{ pitch: 92, start: 2.25, duration: 0.1 }]);
    await advance(2);
    const on = env.synth.noteOns().find((n) => n.pitch === 92)!;
    expect(on.time).toBeCloseTo(env.runStart + 2.25, 9);
  });
});

describe("stopping", () => {
  test("pause stops all voices and releases note-ons already queued in the synth right after they fire", async () => {
    const env = await livePlayer();
    await advance(0.44); // the 0.5 s note is queued (sent ahead) but hasn't sounded yet
    const queued = env.synth.noteOns().find((n) => n.pitch === 61)!;
    expect(queued.time).toBeGreaterThan(env.ctx.currentTime);
    env.player.pause();
    const after = env.synth.log.slice(env.synth.log.findIndex((e) => e.type === "stopAll"));
    expect(after[0]).toEqual({ type: "stopAll", force: true });
    expect(after.slice(1)).toEqual([expect.objectContaining({ type: "noteOff", pitch: 61, time: queued.time! + 0.002 })]);
    const n = env.synth.log.length;
    await advance(1);
    expect(env.synth.log.length).toBe(n); // the scheduler is stopped
  });
});

describe("switching to live", () => {
  test("appendNotes to a loaded MIDI file while it plays: sequencer stops, the note scheduler takes over", async () => {
    const env = setup();
    await env.player.load({ midi: smf([[tempo(0, 120)], [...note(0, 480, 0, 60), ...note(3840, 480, 0, 72)]]) });
    await env.player.play();
    expect(env.seq.paused).toBe(false);
    await advance(0.5);
    env.player.appendNotes("midi-0", [{ pitch: 80, start: 1, duration: 0.25 }]);
    expect(env.player.song!.live).toBe(true);
    expect(env.seq.paused).toBe(true);
    await advance(0.6);
    expect(env.synth.noteOns().map((n) => n.pitch)).toContain(80);
  });

  test("notes appended to an audio-only player start the synthesizer and join in", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(4) }], progressiveAudio: false });
    await env.player.play();
    expect(env.calls.init).toBe(0);
    await advance(0.5);
    env.player.appendNotes({ program: 0 }, [{ pitch: 70, start: 1, duration: 0.2 }]);
    expect(env.player.tracks.map((t) => t.id)).toEqual(["midi-0", "audio-0"]);
    await flush(2);
    expect(env.calls.init).toBe(1);
    expect(env.player.playing).toBe(true);
    await advance(0.6);
    expect(env.synth.noteOns().map((n) => n.pitch)).toEqual([70]);
  });
});
