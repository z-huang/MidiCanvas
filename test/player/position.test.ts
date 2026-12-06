// Track positions: addTrack / addAudioTrack with at / before / after, and moveTrack (order only; playback untouched).
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { lane, record, setup, type PlayerEnv } from "./helpers";
import { parseMidi } from "../../src/core/midi";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

const ids = (env: PlayerEnv) => env.player.tracks.map((t) => t.id);
const indices = (env: PlayerEnv) => env.player.tracks.map((t) => t.index);

/** Three MIDI lanes (Piano, Bass, Strings) and two audio tracks. */
async function mixed() {
  const env = setup();
  await env.player.load({
    notes: [lane(8, { name: "Piano" }, 60), lane(8, { name: "Bass", program: 33 }, 40), lane(8, { name: "Strings", program: 48 }, 72)],
    audio: [{ src: audioBuffer(4), name: "A" }, { src: audioBuffer(4), name: "B" }],
    progressiveAudio: false,
  });
  return env;
}

describe("addTrack / addAudioTrack positions", () => {
  test("at: index among the tracks of the same kind (clamped); default: the end of that kind", async () => {
    const env = await mixed();
    env.player.addTrack({ name: "First", at: 0 });
    env.player.addTrack({ name: "Last", at: 99 });
    env.player.addTrack({ name: "Default" });
    env.player.addAudioTrack({ name: "Top audio", at: 0 });
    expect(env.player.tracks.map((t) => t.name)).toEqual(["First", "Piano", "Bass", "Strings", "Last", "Default", "Top audio", "A", "B"]);
    expect(indices(env)).toEqual([0, 1, 2, 3, 4, 5, 0, 1, 2]);
    expect(env.player.song!.tracks.map((t) => t.name)).toEqual(["First", "Piano", "Bass", "Strings", "Last", "Default"]);
  });

  test("before / after a track id; an unknown id or one of the other kind throws, adding nothing", async () => {
    const env = await mixed();
    env.player.addTrack({ name: "X", before: "midi-1" });
    env.player.addTrack({ name: "Y", after: "midi-2" });
    env.player.addAudioTrack({ name: "Z", after: "audio-0" });
    expect(env.player.tracks.map((t) => t.name)).toEqual(["Piano", "X", "Bass", "Strings", "Y", "A", "Z", "B"]);
    expect(() => env.player.addTrack({ before: "audio-0" })).toThrow(/no MIDI track "audio-0"/);
    expect(() => env.player.addAudioTrack({ after: "nope" })).toThrow(/no audio track "nope"/);
    expect(env.player.tracks).toHaveLength(8);
  });

  test("a lane created on first use by appendNotes takes a position too", async () => {
    const env = await mixed();
    env.player.appendNotes({ name: "Lead", program: 80, at: 0 }, [{ pitch: 80, start: 0 }]);
    expect(env.player.tracks[0].name).toBe("Lead");
  });

  test("ids, palette slots and mixer state don't depend on the position", async () => {
    const env = await mixed();
    env.player.setGainDb("midi-0", -3);
    const t = env.player.addTrack({ name: "First", at: 0 });
    expect(t.id).toBe("midi-3");
    expect(env.player.paletteIndex(t)).toBe(5);
    expect(env.player.paletteIndex(env.player.tracks[1])).toBe(0);
    expect(env.player.getMixer("midi-0").gainDb).toBe(-3);
  });

  test("a lane added in front while playing is heard; nothing restarts", async () => {
    const env = await mixed();
    await env.player.play();
    const played = env.ctx.played.length;
    env.player.addTrack({ name: "Pad", program: 88, at: 0, notes: [{ pitch: 50, start: 0.5, duration: 1 }] });
    await advance(0.6);
    expect(env.synth.noteOns().map((n) => n.pitch)).toContain(50);
    expect(env.ctx.played).toHaveLength(played); // audio not restarted
  });
});

describe("moveTrack", () => {
  test("by index or position, within its kind; emits tracks with moved", async () => {
    const env = await mixed();
    const ev = record(env.player, "tracks");
    env.player.moveTrack("midi-2", 0);
    expect(ids(env)).toEqual(["midi-2", "midi-0", "midi-1", "audio-0", "audio-1"]);
    expect(ev[0].payload).toEqual({ tracks: env.player.tracks, moved: env.player.tracks[0] });
    env.player.moveTrack("midi-2", { after: "midi-1" });
    expect(ids(env)).toEqual(["midi-0", "midi-1", "midi-2", "audio-0", "audio-1"]);
    env.player.moveTrack("audio-1", { before: "audio-0" });
    expect(ids(env)).toEqual(["midi-0", "midi-1", "midi-2", "audio-1", "audio-0"]);
    expect(indices(env)).toEqual([0, 1, 2, 0, 1]);
    // at counts without the moved track: the last place
    env.player.moveTrack("midi-0", { at: 2 });
    expect(ids(env).slice(0, 3)).toEqual(["midi-1", "midi-2", "midi-0"]);
    expect(env.player.song!.tracks.map((t) => t.id)).toEqual(["midi-1", "midi-2", "midi-0"]);
  });

  test("no event when the track is already there; null for an unknown id; other kind throws", async () => {
    const env = await mixed();
    const ev = record(env.player, "tracks");
    expect(env.player.moveTrack("midi-1", 1)?.id).toBe("midi-1");
    expect(env.player.moveTrack("midi-1", { before: "midi-1" })?.id).toBe("midi-1");
    expect(env.player.moveTrack("midi-1", { after: "midi-0" })?.id).toBe("midi-1");
    expect(env.player.moveTrack("midi-9", 0)).toBeNull();
    expect(ev).toEqual([]);
    expect(() => env.player.moveTrack("midi-0", { before: "audio-0" })).toThrow(/no MIDI track/);
  });

  test("playback goes on untouched: no restart of the synth or the audio", async () => {
    const env = await mixed();
    await env.player.play();
    await advance(0.3);
    const log = env.synth.log.length, played = env.ctx.played.length, ops = env.seq.ops.length;
    const ev = record(env.player, "pause", "play", "seek");
    env.player.moveTrack("midi-2", 0);
    env.player.moveTrack("audio-1", 0);
    expect(env.synth.log.slice(log)).toEqual([]);
    expect(env.ctx.played).toHaveLength(played);
    expect(env.seq.ops.slice(ops)).toEqual([]);
    expect(ev).toEqual([]);
    const before = env.synth.noteOns().length;
    await advance(0.5);
    expect(env.synth.noteOns().slice(before).map((n) => n.pitch).sort()).toEqual([40, 60, 72]);
  });

  test("the MIDI export of a notes song follows the new order; clear() keeps it", async () => {
    const env = await mixed();
    env.player.moveTrack("midi-2", 0);
    const song = parseMidi(await (await env.player.export("midi")).arrayBuffer());
    expect(song.tracks.map((t) => t.name)).toEqual(["Strings", "Piano", "Bass"]);
    env.player.clear();
    expect(ids(env)).toEqual(["midi-2", "midi-0", "midi-1", "audio-0", "audio-1"]);
  });
});
