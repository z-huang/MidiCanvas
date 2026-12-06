// Player.clear(): empty every track at once but keep the lanes (ids, names, colours, mixer), tempo, beat grid and
// length; and load() / clear() moving the playheads back to 0 (a "timeupdate", not only the position).
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** Two note lanes (one drums, coloured) and two audio tracks, 120 BPM, a beat grid, minDuration 30. */
async function loaded() {
  const env = setup();
  await env.player.load({
    notes: [lane(4, { name: "Keys", color: "#123456" }), lane(2, { name: "Kit", isDrum: true })],
    bpm: 120,
    audio: [{ src: audioBuffer(2), name: "Song" }, { src: audioBuffer(1), name: "Stem", offset: 1, subtitle: "Drums" }],
    beatGrid: { beats: [0, 0.5, 1, 1.5, 2], downbeats: [0, 2], firstBar: 5 },
    minDuration: 30,
  });
  return env;
}

describe("clear", () => {
  test("lanes stay with their ids, names, colours, channels and offsets; notes and audio are gone", async () => {
    const { player } = await loaded();
    const before = player.tracks.map((t) => [t.id, t.name, t.color, t.kind === "midi" ? [t.isDrum, t.channels] : t.offset]);
    player.clear();
    expect(player.tracks.map((t) => [t.id, t.name, t.color, t.kind === "midi" ? [t.isDrum, t.channels] : t.offset])).toEqual(before);
    for (const t of player.tracks) {
      if (t.kind === "midi") expect(t.notes).toEqual([]);
      else expect([t.streaming, t.duration]).toEqual([true, 0]);
    }
    expect(player.tracks.find((t) => t.id === "audio-1")).toMatchObject({ subtitle: "Drums" });
  });

  test("cleared: true from clear() (already while its load event runs) until the next load()", async () => {
    const { player } = await loaded();
    expect(player.cleared).toBe(false);
    const seen: boolean[] = [];
    player.on("load", () => seen.push(player.cleared));
    player.clear();
    expect([player.cleared, seen]).toEqual([true, [true]]);
    await player.load({ notes: [lane(1)] });
    expect([player.cleared, seen]).toEqual([false, [true, false]]);
  });

  test("mixer, tempo, beat grid, title and length stay", async () => {
    const { player } = await loaded();
    player.setMuted("midi-1", true);
    player.setSolo("audio-0", true);
    player.setGainDb("audio-1", -6);
    player.setTrimDb("audio-1", -3);
    player.setPan("midi-0", -0.5);
    const mix = player.tracks.map((t) => player.getMixer(t.id));
    const { title, duration } = player;
    player.clear();
    expect(player.tracks.map((t) => player.getMixer(t.id))).toEqual(mix);
    expect([player.title, player.duration, player.hasMidiTempo]).toEqual([title, duration, true]);
    expect(player.beatGrid).toMatchObject({ downbeats: [0, 2], firstBar: 5 });
  });

  test("stops playback, rewinds and tells the views (load + timeupdate 0), synchronously", async () => {
    const { player } = await loaded();
    await player.play();
    player.seek(3);
    const ev = record(player, "load", "timeupdate", "pause");
    player.clear();
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBe(0);
    expect(ev[0].event).toBe("pause");
    expect(ev.slice(-2).map((e) => e.event)).toEqual(["load", "timeupdate"]); // pause() may report its own time first
    expect(ev.at(-1)!.payload).toEqual({ time: 0 });
  });

  test("cancels a load() still in progress; a load() after it wins", async () => {
    const { player } = await loaded();
    const stale = player.load({ notes: [lane(8, { name: "Late" })] });
    player.clear();
    await stale;
    expect(player.tracks[0].name).toBe("Keys"); // the stale load did not land over the cleared lanes
    await player.load({ notes: [lane(1, { name: "Next" })] });
    expect(player.tracks.map((t) => t.name)).toEqual(["Next"]);
  });

  test("an empty player stays empty", async () => {
    const { player } = setup();
    player.clear();
    expect(player.tracks).toEqual([]);
  });
});

describe("load moves the playheads to 0", () => {
  test("loading over a song that was played to 3 s emits timeupdate 0 after load", async () => {
    const { player } = await loaded();
    player.seek(3);
    const ev = record(player, "load", "timeupdate");
    await player.load({ notes: [lane(2)] });
    expect(ev.map((e) => [e.event, e.event === "timeupdate" ? e.payload : null])).toEqual([["load", null], ["timeupdate", { time: 0 }]]);
  });
});
