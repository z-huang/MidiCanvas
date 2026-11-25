// Musical positions: positionAt / barStart / barEnd / hasBars / bpmAt prefer the beat grid over the MIDI tempo map
// (beatSource "auto"), and follow an explicit beatSource.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { installAudioGlobals } from "../support/fake-audio";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** 120 BPM 4/4 (2 s bars) and a beat grid with bars of 2.5 s and 3 s. */
const GRID = { downbeats: [0, 2.5, 5.5], beatsPerBar: 2 };

async function song(o: { grid?: boolean; bpm?: number | null } = {}) {
  const { player } = setup();
  const bpm = o.bpm === null ? undefined : (o.bpm ?? 120);
  await player.load({ notes: [lane(16)], bpm, beatGrid: o.grid ? GRID : undefined });
  return player;
}

describe("MIDI tempo map", () => {
  test("bars of 2 s at 120 BPM 4/4", async () => {
    const p = await song();
    expect(p.hasBars).toBe(true);
    expect(p.positionAt(3)).toEqual({ bar: 2, beat: 3 });
    expect(p.barStart(3)).toBeCloseTo(2, 9);
    expect(p.barEnd(3)).toBeCloseTo(4, 9);
    expect(p.bpmAt(1)).toBeCloseTo(120, 9);
  });

  test("notes without bpm have no bars and no tempo", async () => {
    const p = await song({ bpm: null });
    expect(p.hasBars).toBe(false);
    expect(p.hasMidiTempo).toBe(false);
    expect(p.bpmAt(1)).toBeNull();
  });
});

describe("beat grid preferred (beatSource auto)", () => {
  test("positions and bar edges come from the grid", async () => {
    const p = await song({ grid: true });
    expect(p.resolveBeatSource()).toBe("beats");
    expect(p.hasBars).toBe(true);
    expect(p.positionAt(3)).toEqual({ bar: 2, beat: 1 });
    expect(p.positionAt(4.3)).toEqual({ bar: 2, beat: 2 }); // interpolated beat at 4.0
    expect(p.barStart(3)).toBe(2.5);
    expect(p.barEnd(3)).toBe(5.5);
    expect(p.bpmAt(3)).toBeCloseTo(40, 6); // 1.5 s per beat
  });

  test("beatSource 'midi' ignores the grid", async () => {
    const p = await song({ grid: true });
    p.setBeatSource("midi");
    expect(p.positionAt(3)).toEqual({ bar: 2, beat: 3 });
    expect(p.barStart(3)).toBeCloseTo(2, 9);
    expect(p.positionAt(3, "beats")).toEqual({ bar: 2, beat: 1 }); // per-call override
  });

  test("beatSource 'beats' without a grid: no bars (time is returned as is)", async () => {
    const p = await song();
    p.setBeatSource("beats");
    expect(p.hasBars).toBe(false);
    expect(p.positionAt(3)).toEqual({ bar: 0, beat: 0 });
    expect(p.barStart(3)).toBe(3);
    expect(p.barEnd(3)).toBe(3);
    expect(p.bpmAt(3)).toBeNull();
  });

  test("setBeatGrid emits grid; an empty grid counts as none", async () => {
    const p = await song();
    const ev = record(p, "grid");
    p.setBeatGrid(GRID);
    expect(p.barStart(3)).toBe(2.5);
    p.setBeatGrid({ beats: [] });
    expect(p.beatGrid).toBeNull();
    expect(p.barStart(3)).toBeCloseTo(2, 9);
    expect(ev.map((e) => (e.payload as { beatGrid: unknown }).beatGrid === null)).toEqual([false, true]);
  });

  test("setBeatSource emits grid and metronome; same source again is a no-op", async () => {
    const p = await song();
    const ev = record(p, "grid", "metronome");
    p.setBeatSource("midi");
    p.setBeatSource("midi");
    expect(ev.map((e) => e.event)).toEqual(["grid", "metronome"]);
    expect(p.metronome.source).toBe("midi");
  });
});
