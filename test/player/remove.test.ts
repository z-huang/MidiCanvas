// removeTrack: taking MIDI lanes and audio tracks out at runtime without reloading or interrupting playback.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { cc, note, smf, tempo, trackName } from "../support/midi";
import { lane, record, setup, type PlayerEnv } from "./helpers";
import { parseMidi } from "../../src/core/midi";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

const ids = (env: PlayerEnv) => env.player.tracks.map((t) => t.id);
const params = (env: PlayerEnv, ch: number) => env.synth.midiChannels[ch].params;

/** Piano (ch 0), bass (ch 1), strings (ch 2): 8 notes each, 0.5 s apart, as a notes (live) song. */
async function threeLanes() {
  const env = setup();
  await env.player.load({
    notes: [lane(8, { name: "Piano", channel: 0 }, 60), lane(8, { name: "Bass", program: 33, channel: 1 }, 40), lane(8, { name: "Strings", program: 48, channel: 2 }, 72)],
  });
  return env;
}

/** A file with a conductor track and three SMF tracks: Piano (ch 0), Bass (ch 1), Pad (also ch 0). */
const FILE = () =>
  smf([
    [tempo(0, 120)],
    [trackName("Piano"), cc(0, 0, 64, 127), ...Array.from({ length: 8 }, (_, i) => note(i * 480, 240, 0, 60)).flat()],
    [trackName("Bass"), ...Array.from({ length: 8 }, (_, i) => note(i * 480, 240, 1, 40)).flat()],
    [trackName("Pad"), ...Array.from({ length: 8 }, (_, i) => note(i * 480, 240, 0, 72)).flat()],
  ]);

describe("removeTrack: MIDI lanes of a notes song", () => {
  test("the lane stops sounding; the others play on without a restart", async () => {
    const env = await threeLanes();
    await env.player.play();
    await advance(0.6);
    const ev = record(env.player, "tracks", "pause", "play", "seek");
    const log = env.synth.log.length;
    const removed = env.player.removeTrack("midi-1");
    expect(removed?.name).toBe("Bass");
    expect(ev.map((e) => e.event)).toEqual(["tracks"]);
    expect(ev[0].payload).toEqual({ tracks: env.player.tracks, removed });
    expect(env.player.playing).toBe(true);
    // its channel is silenced at once
    expect(env.synth.log.slice(log)).toContainEqual({ type: "controllerChange", channel: 1, controller: 120, value: 0 });
    expect(params(env, 1).isMuted).toBe(true);
    // nothing was restarted: no stopAll, no reset of the other channels
    expect(env.synth.log.slice(log).filter((e) => e.type === "stopAll" || (e.type === "controllerChange" && e.channel !== 1))).toEqual([]);
    const before = env.synth.noteOns().length;
    await advance(1);
    const later = env.synth.noteOns().slice(before);
    expect(later.map((n) => n.pitch).sort()).toEqual([60, 60, 72, 72]);
  });

  test("the other lanes keep their ids, mixer state and palette slots; a removed id is never reused", async () => {
    const env = await threeLanes();
    env.player.setGainDb("midi-2", -6);
    const slot = env.player.paletteIndex(env.player.tracks[2]);
    env.player.removeTrack("midi-1");
    expect(ids(env)).toEqual(["midi-0", "midi-2"]);
    expect(env.player.tracks.map((t) => t.kind === "midi" && t.index)).toEqual([0, 1]);
    expect(env.player.getMixer("midi-2").gainDb).toBe(-6);
    expect(env.player.paletteIndex(env.player.tracks[1])).toBe(slot);
    const added = env.player.addTrack({ name: "Lead" });
    expect(added.id).toBe("midi-3");
    expect(env.player.paletteIndex(added)).toBe(3);
    env.player.removeTrack("midi-3");
    expect(env.player.addTrack().id).toBe("midi-4");
  });

  test("the song gets shorter when the removed lane was the last to end", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(2), lane(8, { channel: 1 })] });
    expect(env.player.duration).toBeCloseTo(3.75, 9);
    env.player.removeTrack("midi-1");
    expect(env.player.duration).toBeCloseTo(0.75, 9);
  });

  test("a removed lane is gone from the MIDI export", async () => {
    const env = await threeLanes();
    env.player.removeTrack("midi-0");
    const blob = await env.player.export("midi");
    const song = parseMidi(await blob.arrayBuffer());
    expect(song.tracks.map((t) => t.name)).toEqual(["Bass", "Strings"]);
  });

  test("unknown ids return null and emit nothing", async () => {
    const env = await threeLanes();
    const ev = record(env.player, "tracks");
    expect(env.player.removeTrack("midi-9")).toBeNull();
    expect(ev).toEqual([]);
  });

  test("clear() keeps the ids of the remaining tracks", async () => {
    const env = await threeLanes();
    env.player.removeTrack("midi-0");
    env.player.clear();
    expect(ids(env)).toEqual(["midi-1", "midi-2"]);
    expect(env.player.addTrack().id).toBe("midi-3");
  });
});

describe("removeTrack: MIDI lanes of a loaded file", () => {
  test("a lane on its own channel is muted, the sequencer keeps running; the file loses the lane", async () => {
    const env = setup();
    await env.player.load({ midi: FILE(), parse: { splitBy: "track" } });
    expect(env.player.tracks.map((t) => t.name)).toEqual(["Piano", "Bass", "Pad"]);
    await env.player.play();
    await advance(0.5);
    const ops = env.seq.ops.length;
    env.player.removeTrack("midi-1");
    expect(env.seq.ops.slice(ops)).toEqual([]); // not reloaded, not seeked
    expect(params(env, 1).isMuted).toBe(true);
    const song = parseMidi(env.player.song!.bytes, { splitBy: "track" });
    expect(song.tracks.map((t) => t.name)).toEqual(["Piano", "Pad"]);
    // the Piano track's sustain pedal is still in the file
    expect(song.tracks[0].pedals?.length).toBe(1);
    // the channel stays muted after a seek (the sequencer still plays the old file)
    env.player.seek(1);
    expect(params(env, 1).isMuted).toBe(true);
    // the next play loads the file without the lane
    env.player.pause();
    await env.player.play();
    expect(new Uint8Array(env.seq.loaded.at(-1)!)).toEqual(new Uint8Array(env.player.song!.bytes));
  });

  test("a lane added while the file plays doesn't take a removed lane's channel", async () => {
    const env = setup();
    await env.player.load({ midi: FILE(), parse: { splitBy: "track" } });
    await env.player.play();
    env.player.removeTrack("midi-1");
    const t = env.player.addTrack({ name: "New" });
    expect(t.kind === "midi" && t.channels).toEqual([2]);
    expect(params(env, 1).isMuted).toBe(true);
  });

  test("a lane sharing its channel: the file is reloaded and continues at the current position", async () => {
    const env = setup();
    await env.player.load({ midi: FILE(), parse: { splitBy: "track" } });
    await env.player.play();
    await advance(1);
    const ops = env.seq.ops.length;
    env.player.removeTrack("midi-2"); // Pad, on channel 0 like Piano
    expect(params(env, 0).isMuted).toBe(false);
    await advance(0);
    const after = env.seq.ops.slice(ops);
    expect(after[after.indexOf("load") + 1]).toBe("pause");
    expect(after.at(-1)).toBe("play");
    expect(Number(after.at(-2)!.split("=")[1])).toBeCloseTo(1, 3);
    expect(new Uint8Array(env.seq.loaded.at(-1)!)).toEqual(new Uint8Array(env.player.song!.bytes));
    expect(parseMidi(env.player.song!.bytes, { splitBy: "track" }).tracks.map((t) => t.name)).toEqual(["Piano", "Bass"]);
    expect(env.player.playing).toBe(true);
  });
});

describe("removeTrack: audio tracks", () => {
  test("its sources stop, the others keep playing; ids and indices", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(4), name: "A" }, { src: audioBuffer(4), name: "B" }, { src: audioBuffer(2), name: "C" }], progressiveAudio: false });
    await env.player.play();
    await advance(0.5);
    const [a, b, c] = env.ctx.played;
    env.player.removeTrack("audio-1");
    expect([a.stopped, b.stopped, c.stopped]).toEqual([false, true, false]);
    expect(env.ctx.played).toHaveLength(3); // nothing restarted
    expect(ids(env)).toEqual(["audio-0", "audio-2"]);
    expect(env.player.tracks.map((t) => t.kind === "audio" && t.index)).toEqual([0, 1]);
    expect(env.player.addAudioTrack().id).toBe("audio-3");
    expect(env.player.addAudioTrack().name).toBe("Audio 5");
  });

  test("the timeline shrinks to the remaining content", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(4) }, { src: audioBuffer(2) }], progressiveAudio: false });
    env.player.removeTrack("audio-0");
    expect(env.player.duration).toBe(2);
  });
});
