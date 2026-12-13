// replaceTrack: new content for a track at runtime, keeping its id, place, mixer state and colour.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { note, smf, tempo, trackName } from "../support/midi";
import { parseMidi } from "../../src/core/midi";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

describe("replaceTrack: MIDI lanes", () => {
  async function threeLanes() {
    const env = setup();
    await env.player.load({
      notes: [lane(8, { name: "Piano", channel: 0 }, 60), lane(8, { name: "Bass", program: 33, channel: 1, color: "#ff0000" }, 40), lane(8, { name: "Strings", program: 48, channel: 2 }, 72)],
    });
    return env;
  }

  test("same id, place, mixer, colour, palette slot, name and program; one `tracks` event", async () => {
    const env = await threeLanes();
    env.player.setGainDb("midi-1", -6);
    env.player.setMuted("midi-1", true);
    const old = env.player.tracks[1];
    const slot = env.player.paletteIndex(old);
    const ev = record(env.player, "tracks");
    const t = env.player.replaceTrack("midi-1", { notes: [{ pitch: 45, start: 0, end: 1 }] })!;
    expect(env.player.tracks.map((x) => x.id)).toEqual(["midi-0", "midi-1", "midi-2"]);
    expect(env.player.tracks[1]).toBe(t);
    expect(t).not.toBe(old);
    expect(t.kind === "midi" && [t.name, t.program, t.index, t.notes.map((n) => n.pitch)]).toEqual(["Bass", 33, 1, [45]]);
    expect(t.color).toBe("#ff0000");
    expect(env.player.getMixer("midi-1")).toMatchObject({ gainDb: -6, muted: true });
    expect(env.player.paletteIndex(t)).toBe(slot);
    expect(ev.map((e) => e.payload)).toEqual([{ tracks: env.player.tracks, replaced: t, previous: old }]);
    // ids handed out afterwards are unaffected
    expect(env.player.addTrack().id).toBe("midi-3");
  });

  test("while playing: the old notes stop, the new ones sound, no restart", async () => {
    const env = await threeLanes();
    await env.player.play();
    await advance(0.6);
    const ev = record(env.player, "pause", "play", "seek");
    env.player.replaceTrack("midi-1", { notes: Array.from({ length: 4 }, (_, i) => ({ pitch: 50, start: 1 + i * 0.5, end: 1.2 + i * 0.5 })) });
    expect(ev).toEqual([]);
    expect(env.player.playing).toBe(true);
    const before = env.synth.noteOns().length;
    await advance(1);
    const pitches = env.synth.noteOns().slice(before).map((n) => n.pitch);
    expect(pitches).not.toContain(40);
    expect(pitches).toContain(50);
    expect(pitches).toContain(60);
  });

  test("a lane of a loaded file: replaced in the file too (export, next play)", async () => {
    const env = setup();
    const file = smf([
      [tempo(0, 120)],
      [trackName("Piano"), ...Array.from({ length: 4 }, (_, i) => note(i * 480, 240, 0, 60)).flat()],
      [trackName("Bass"), ...Array.from({ length: 4 }, (_, i) => note(i * 480, 240, 1, 40)).flat()],
    ]);
    await env.player.load({ midi: file, parse: { splitBy: "track" } });
    env.player.replaceTrack("midi-1", { notes: [{ pitch: 43, start: 0, end: 1 }] });
    const song = parseMidi(await (await env.player.export("midi")).arrayBuffer());
    expect(song.tracks.map((t) => [t.name, t.notes.map((n) => n.pitch)])).toEqual([
      ["Piano", [60, 60, 60, 60]],
      ["Bass", [43]],
    ]);
  });

  test("unknown ids return null and emit nothing", async () => {
    const env = await threeLanes();
    const ev = record(env.player, "tracks");
    expect(env.player.replaceTrack("midi-9", {})).toBeNull();
    expect(ev).toEqual([]);
  });
});

describe("replaceTrack: audio tracks", () => {
  test("a new take: same id, place, mixer, offset; old sources stop, the new one plays", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(4), name: "A" }, { src: audioBuffer(4), name: "B", offset: 1 }, { src: audioBuffer(2), name: "C" }], progressiveAudio: false });
    env.player.setPan("audio-1", -0.5);
    await env.player.play();
    await advance(1.5);
    const [a, b, c] = env.ctx.played;
    const t = env.player.replaceTrack("audio-1", { src: audioBuffer(6) })!;
    expect([a.stopped, b.stopped, c.stopped]).toEqual([false, true, false]);
    expect(env.ctx.played).toHaveLength(4); // only the new take started
    expect(env.player.tracks.map((x) => x.id)).toEqual(["audio-0", "audio-1", "audio-2"]);
    expect(t.kind === "audio" && [t.name, t.offset, t.index, t.duration]).toEqual(["B", 1, 1, 6]);
    expect(env.player.getMixer("audio-1").pan).toBe(-0.5);
    expect(env.player.duration).toBe(7);
    expect(env.player.addAudioTrack().id).toBe("audio-3");
  });

  test("without src: an empty streaming track to fill with appendAudio", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(4), name: "A" }], progressiveAudio: false });
    const t = env.player.replaceTrack("audio-0", { name: "Live" })!;
    expect(t.kind === "audio" && [t.id, t.name, t.duration, t.streaming]).toEqual(["audio-0", "Live", 0, true]);
    env.player.appendAudio("audio-0", new Float32Array(44100));
    expect(t.kind === "audio" && t.duration).toBeCloseTo(1, 6);
  });
});
