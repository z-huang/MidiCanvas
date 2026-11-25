// Streaming content: appendAudio / addAudioTrack (PCM arriving while playing) and appendNotes / addTrack (lanes
// created on first use).
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

const SR = 8000;
const pcm = (seconds: number) => new Float32Array(Math.round(seconds * SR)).fill(0.25);

/** A 10 s timeline with one empty streaming track (8 kHz), playing. */
async function streaming(o: { muted?: boolean } = {}) {
  const env = setup();
  await env.player.load({ audio: [{ name: "Model", sampleRate: SR, muted: o.muted }], minDuration: 10 });
  await env.player.play();
  return { ...env, runStart: env.ctx.currentTime };
}

describe("appendAudio", () => {
  test("chunks are laid end to end and scheduled at their place on the timeline", async () => {
    const env = await streaming();
    const ev = record(env.player, "audio");
    env.player.appendAudio("Model", pcm(1)); // 0 … 1 s
    env.player.appendAudio("Model", pcm(1)); // 1 … 2 s
    const [a, b] = env.ctx.played;
    expect(a.started).toEqual({ when: env.runStart, offset: 0 });
    expect(b.started).toEqual({ when: env.runStart + 1, offset: 0 });
    expect(b.buffer!.length).toBe(SR);
    expect(ev.map((e) => e.payload)).toEqual([
      { trackId: "audio-0", start: 0, end: 1 },
      { trackId: "audio-0", start: 1, end: 2 },
    ]);
    const t = env.player.tracks[0];
    expect(t.kind === "audio" && t.duration).toBe(2);
  });

  test("a chunk arriving after playback passed its start plays from the current position", async () => {
    const env = await streaming();
    await advance(0.5);
    env.player.appendAudio("Model", pcm(1));
    const src = env.ctx.played[0];
    expect(src.started!.when).toBeCloseTo(env.ctx.currentTime, 9);
    expect(src.started!.offset).toBeCloseTo(0.5, 9);
  });

  test("a chunk that playback has already passed entirely is not played", async () => {
    const env = await streaming();
    await advance(1.5);
    env.player.appendAudio("Model", pcm(1));
    expect(env.ctx.played).toEqual([]);
  });

  test("follows the playback rate", async () => {
    const env = setup({ player: { playbackRate: 2 } });
    await env.player.load({ audio: [{ name: "Model", sampleRate: SR }], minDuration: 10 });
    await env.player.play();
    const runStart = env.ctx.currentTime;
    env.player.appendAudio("Model", pcm(1));
    env.player.appendAudio("Model", pcm(1));
    expect(env.ctx.played[1].started!.when).toBeCloseTo(runStart + 0.5, 9);
    expect(env.ctx.played[1].playbackRate.value).toBe(2);
  });

  test("a muted streaming track gets silent nodes", async () => {
    const env = await streaming({ muted: true });
    env.player.appendAudio("Model", pcm(1));
    const gain = env.ctx.played[0].outputs[0] as unknown as { gain: { final: number } };
    expect(gain.gain.final).toBe(0);
  });

  test("after a seek / restart, the whole stream so far plays from the new position", async () => {
    const env = await streaming();
    env.player.appendAudio("Model", pcm(2));
    env.player.seek(1.25);
    const src = env.ctx.sounding[0];
    expect(src.buffer!.length).toBe(2 * SR);
    expect(src.started!.offset).toBeCloseTo(1.25, 9);
  });

  test("an unknown name creates the track (emits tracks); a non-streaming track can't be appended to", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(1), name: "Loaded" }], progressiveAudio: false });
    const ev = record(env.player, "tracks");
    env.player.appendAudio({ name: "New", sampleRate: 16000 }, pcm(0.5));
    expect(env.player.tracks.map((t) => [t.id, t.name])).toEqual([
      ["audio-0", "Loaded"],
      ["audio-1", "New"],
    ]);
    expect(ev).toHaveLength(1);
    expect(() => env.player.appendAudio("Loaded", pcm(0.5))).toThrow(/not a streaming audio track/);
  });
});

describe("appendNotes / addTrack", () => {
  test("lanes are created on first use, matched by id, name, or instrument", async () => {
    const env = setup();
    await env.player.load({ notes: [] });
    const ev = record(env.player, "tracks", "notes");
    env.player.appendNotes({ program: 33 }, [{ pitch: 40, start: 0 }]);
    env.player.appendNotes("Finger Bass", [{ pitch: 41, start: 1 }]); // same lane, by its GM name (program 33)
    env.player.appendNotes("midi-0", [{ pitch: 42, start: 2 }]);
    env.player.appendNotes("Lead", [{ pitch: 80, start: 0.5 }]);
    expect(env.player.tracks.map((t) => [t.id, t.name, t.kind === "midi" && t.notes.length])).toEqual([
      ["midi-0", "Finger Bass", 3],
      ["midi-1", "Lead", 1],
    ]);
    expect(ev.filter((e) => e.event === "tracks")).toHaveLength(2);
    expect(env.player.duration).toBeCloseTo(2.25, 9);
  });

  test("addTrack inserts MIDI lanes before the audio tracks", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(1)], audio: [{ src: audioBuffer(1) }], progressiveAudio: false });
    env.player.addTrack({ name: "Extra" });
    expect(env.player.tracks.map((t) => t.id)).toEqual(["midi-0", "midi-1", "audio-0"]);
    expect(env.player.getMixer("midi-1")).toEqual({ muted: false, solo: false, gainDb: 0, trimDb: 0, pan: 0 });
  });

  test("a lane added while playing is set up on the synth and its notes are heard", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(8)] });
    await env.player.play();
    env.player.addTrack({ name: "Pad", program: 88, notes: [{ pitch: 50, start: 0.5, duration: 1 }] });
    expect(env.synth.log).toContainEqual({ type: "programChange", channel: 1, program: 88 });
    await advance(0.6);
    expect(env.synth.noteOns().map((n) => n.pitch)).toContain(50);
  });

  test("minDuration keeps the timeline fixed until the content grows past it", async () => {
    const env = setup();
    await env.player.load({ notes: [], minDuration: 5 });
    expect(env.player.duration).toBe(5);
    env.player.appendNotes("Piano", [{ pitch: 60, start: 6, duration: 1 }]);
    expect(env.player.duration).toBe(7);
  });

  test("noteAge: Infinity for loaded notes, ms since appended for streamed ones", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(1)] });
    const [added] = env.player.appendNotes("midi-0", [{ pitch: 70, start: 1 }]);
    const loaded = env.player.tracks[0].kind === "midi" ? env.player.tracks[0].notes[0] : null;
    expect(env.player.noteAge(loaded!)).toBe(Infinity);
    expect(env.player.noteAge(added)).toBeGreaterThanOrEqual(0);
    expect(env.player.noteAge(added)).toBeLessThan(1000);
  });
});
