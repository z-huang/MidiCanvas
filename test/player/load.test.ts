// Player.load(): notes, MIDI bytes / URLs, decoded audio; track list and ids, duration, title, overrides, errors.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { audioBuffer, FakeServer, installAudioGlobals } from "../support/fake-audio";
import { note, program, smf, tempo, trackName } from "../support/midi";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** Two SMF tracks: piano (ch 0) to 2 s, bass (ch 1, program 33) to 3 s, at 120 BPM. */
const MIDI = () =>
  smf([
    [tempo(0, 120)],
    [trackName("Keys"), program(0, 0, 0), ...note(0, 1920, 0, 60)],
    [trackName("Bass"), program(0, 1, 33), ...note(960, 1920, 1, 40)],
  ]);

describe("load", () => {
  test("MIDI bytes: one lane per track (midi-N), channels and programs, duration, title", async () => {
    const { player } = setup();
    const ev = record(player, "load");
    await player.load({ midi: MIDI(), title: "Song" });
    expect(player.tracks.map((t) => t.kind === "midi" && [t.id, t.name, t.channels, t.program])).toEqual([
      ["midi-0", "Keys", [0], 0],
      ["midi-1", "Bass", [1], 33],
    ]);
    expect(player.duration).toBeCloseTo(3, 9);
    expect(player.title).toBe("Song");
    expect(player.song?.live).toBeFalsy();
    expect(ev).toHaveLength(1);
    expect((ev[0].payload as { tracks: unknown[] }).tracks).toBe(player.tracks);
  });

  test("a MIDI URL is fetched; its file name is the title", async () => {
    new FakeServer().add("http://test/files/My%20Song.mid", MIDI()).install();
    const { player } = setup();
    await player.load({ midi: "http://test/files/My%20Song.mid" });
    expect(player.title).toBe("My Song");
    expect(player.tracks).toHaveLength(2);
  });

  test("notes: live song, lanes in order, duration = last note end (or minDuration)", async () => {
    const { player } = setup();
    await player.load({ notes: [lane(4), lane(2, { isDrum: true })], bpm: 100, minDuration: 1 });
    expect(player.song?.live).toBe(true);
    expect(player.tracks.map((t) => [t.id, t.name])).toEqual([
      ["midi-0", "Acoustic Grand Piano"],
      ["midi-1", "Drums"],
    ]);
    expect(player.duration).toBeCloseTo(1.75, 9);
    await player.load({ notes: [lane(1)], minDuration: 30 });
    expect(player.duration).toBe(30);
  });

  test("audio: MIDI lanes first, then audio-N; offsets; duration covers the latest audio end", async () => {
    const { player } = setup();
    await player.load({
      midi: MIDI(),
      audio: [{ src: audioBuffer(2), name: "Vox" }, { src: audioBuffer(1.5), offset: 2.5 }],
      progressiveAudio: false,
    });
    expect(player.tracks.map((t) => [t.id, t.kind, t.name])).toEqual([
      ["midi-0", "midi", "Keys"],
      ["midi-1", "midi", "Bass"],
      ["audio-0", "audio", "Vox"],
      ["audio-1", "audio", "Audio 2"],
    ]);
    const a1 = player.tracks[3];
    expect(a1.kind === "audio" && [a1.offset, a1.duration, a1.index, a1.subtitle]).toEqual([2.5, 1.5, 1, "Audio"]);
    expect(player.duration).toBe(4);
  });

  test("trackOverrides by id or MIDI lane index; audio gainDb / muted from the source", async () => {
    const { player } = setup();
    await player.load({
      midi: MIDI(),
      audio: [{ src: audioBuffer(1), gainDb: -3, muted: true }],
      trackOverrides: { 1: { name: "Low", solo: true, color: "#f00" }, "midi-0": { pan: -0.5, meta: { k: 1 } }, "audio-9": { muted: true } },
      progressiveAudio: false,
    });
    expect(player.tracks[1].name).toBe("Low");
    expect(player.tracks[1].color).toBe("#f00");
    expect(player.tracks[0].meta).toEqual({ k: 1 });
    expect(player.getMixer("midi-0")).toEqual({ muted: false, solo: false, gainDb: 0, trimDb: 0, pan: -0.5 });
    expect(player.getMixer("midi-1").solo).toBe(true);
    expect(player.getMixer("audio-0")).toEqual({ muted: true, solo: false, gainDb: -3, trimDb: 0, pan: 0 });
  });

  test("a new load resets the mixer, the position and the beat grid", async () => {
    const { player } = setup();
    await player.load({ notes: [lane(8)], beatGrid: { downbeats: [0, 2] } });
    player.setMuted("midi-0", true);
    player.seek(2);
    await player.load({ notes: [lane(8)] });
    expect(player.getMixer("midi-0").muted).toBe(false);
    expect(player.currentTime).toBe(0);
    expect(player.beatGrid).toBeNull();
  });

  test("a failing load rejects and emits error; the previous content stays", async () => {
    new FakeServer().install(); // every URL 404s
    const { player } = setup();
    await player.load({ notes: [lane(2)], title: "kept" });
    const ev = record(player, "error");
    await expect(player.load({ midi: "http://test/missing.mid" })).rejects.toThrow(/404/);
    expect(ev).toHaveLength(1);
    expect(player.title).toBe("kept");
    expect(player.tracks).toHaveLength(1);
  });

  test("a streaming audio source (no src) starts empty", async () => {
    const { player } = setup();
    await player.load({ audio: [{ name: "Gen", sampleRate: 24000 }] });
    const t = player.tracks[0];
    expect(t.kind === "audio" && [t.id, t.streaming, t.duration]).toEqual(["audio-0", true, 0]);
    expect(player.duration).toBe(0);
  });

  test("status / soundfont events from the engine are relayed until destroy", async () => {
    const env = setup();
    const ev = record(env.player, "status");
    const emit = (env.engine as unknown as { emit: (e: string, p: unknown) => void }).emit.bind(env.engine);
    emit("status", { status: "loading", message: "x" });
    env.player.destroy();
    emit("status", { status: "ready" });
    expect(ev.map((e) => e.payload)).toEqual([{ status: "loading", message: "x" }]);
  });
});
