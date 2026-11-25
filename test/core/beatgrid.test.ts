import { describe, expect, test } from "vitest";
import { BeatGrid } from "../../src/core/beatgrid";

describe("BeatGrid input cleaning", () => {
  test("sorts, dedups, drops negative / non-finite times", () => {
    const g = new BeatGrid({ beats: [1.5, 0.5, NaN, -1, 1, 0.5, Infinity], downbeats: [2, 0, -0.5] });
    expect(g.downbeats).toEqual([0, 2]);
    expect(g.allBeats).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(g.beats).toEqual([0.5, 1, 1.5]);
    expect(g.firstBar).toBe(1);
  });

  test("empty / beats-only / downbeats-only flags", () => {
    expect(new BeatGrid({}).isEmpty).toBe(true);
    expect(new BeatGrid({}).hasBars).toBe(false);
    const b = new BeatGrid({ beats: [0, 1] });
    expect(b.isEmpty).toBe(false);
    expect(b.hasBars).toBe(false);
    const d = new BeatGrid({ downbeats: [0, 2] });
    expect(d.hasBars).toBe(true);
    expect(d.allBeats).toEqual([0, 2]);
    expect(d.beats).toEqual([]);
  });

  test("beatsPerBar interpolates beats between downbeats (irregular bar lengths)", () => {
    const g = new BeatGrid({ downbeats: [0, 2, 5], beatsPerBar: 4 });
    expect(g.beats).toEqual([0.5, 1, 1.5, 2.75, 3.5, 4.25]);
    expect(g.allBeats).toEqual([0, 0.5, 1, 1.5, 2, 2.75, 3.5, 4.25, 5]);
  });

  test("beatsPerBar is ignored when beats are given, and with < 2 downbeats", () => {
    expect(new BeatGrid({ downbeats: [0, 2], beats: [1], beatsPerBar: 4 }).beats).toEqual([1]);
    expect(new BeatGrid({ downbeats: [0], beatsPerBar: 4 }).beats).toEqual([]);
    expect(new BeatGrid({ downbeats: [0, 2], beatsPerBar: 1 }).beats).toEqual([]);
  });

  // Regression (bug found while adding these tests): allBeats was deduplicated by exact value only, so a beat
  // 0.4 ms off its downbeat stayed in allBeats next to it — positionAt counted it as beat 2 of the bar, lines()
  // drew a second line and the metronome clicked twice.
  test("beats that coincide with a downbeat within 1 ms count as that downbeat (not as an extra beat)", () => {
    // Beat and downbeat times from different sources rarely match bit for bit (0.1 + 0.2 !== 0.3).
    const g = new BeatGrid({ beats: [0, 0.1 + 0.2 + 0.0004, 0.6, 0.9], downbeats: [0, 0.3] });
    expect(g.beats).toEqual([0.6, 0.9]);
    expect(g.allBeats).toEqual([0, 0.3, 0.6, 0.9]);
    expect(g.positionAt(0.3)).toEqual({ bar: 2, beat: 1 });
    expect(g.positionAt(0.6)).toEqual({ bar: 2, beat: 2 });
    // one line per beat, not a downbeat plus a beat line 0.4 ms later
    expect(g.lines(0, 1, 1000, 1).map((l) => l.time)).toEqual([0, 0.3, 0.6, 0.9]);
  });
});

describe("positions and bar edges", () => {
  // Irregular: bar 1 = 2 s (4 beats), bar 2 = 1.5 s (3 beats), bar 3 starts at 3.5
  const g = new BeatGrid({ beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], downbeats: [0, 2, 3.5] });

  test("positionAt", () => {
    expect(g.positionAt(0)).toEqual({ bar: 1, beat: 1 });
    expect(g.positionAt(0.49)).toEqual({ bar: 1, beat: 1 });
    expect(g.positionAt(0.5)).toEqual({ bar: 1, beat: 2 });
    expect(g.positionAt(1.9)).toEqual({ bar: 1, beat: 4 });
    expect(g.positionAt(2)).toEqual({ bar: 2, beat: 1 });
    expect(g.positionAt(3.2)).toEqual({ bar: 2, beat: 3 });
    expect(g.positionAt(3.5)).toEqual({ bar: 3, beat: 1 });
    expect(g.positionAt(100)).toEqual({ bar: 3, beat: 2 }); // after the last beat: stays on the last one
  });

  test("a time a hair before a beat (float error) counts as that beat", () => {
    expect(g.positionAt(2 - 1e-6)).toEqual({ bar: 2, beat: 1 });
  });

  test("firstBar offsets bar numbers", () => {
    const h = new BeatGrid({ downbeats: [1, 3], firstBar: 0 });
    expect(h.positionAt(1)).toMatchObject({ bar: 0 });
    expect(h.positionAt(3.1)).toMatchObject({ bar: 1 });
  });

  test("before the first downbeat (pickup): bar 0, beats counted from the first beat", () => {
    const p = new BeatGrid({ beats: [0.5, 1, 1.5, 2, 2.5], downbeats: [1.5] });
    expect(p.positionAt(0.1)).toEqual({ bar: 0, beat: 1 });
    expect(p.positionAt(1.1)).toEqual({ bar: 0, beat: 2 });
    expect(p.positionAt(1.5)).toEqual({ bar: 1, beat: 1 });
    expect(p.positionAt(2.6)).toEqual({ bar: 1, beat: 3 });
  });

  test("beats-only grid: bar 0, beat number from the start", () => {
    const b = new BeatGrid({ beats: [0, 0.5, 1] });
    expect(b.positionAt(0.7)).toEqual({ bar: 0, beat: 2 });
  });

  test("barStart / barEnd", () => {
    expect(g.barStart(0)).toBe(0);
    expect(g.barStart(1.99)).toBe(0);
    expect(g.barStart(2)).toBe(2);
    expect(g.barStart(10)).toBe(3.5);
    expect(g.barEnd(0)).toBe(2);
    expect(g.barEnd(2.1)).toBe(3.5);
    // after the last downbeat: extrapolate with the last bar length (1.5 s)
    expect(g.barEnd(3.5)).toBe(5);
    expect(g.barEnd(5.2)).toBe(6.5);
  });

  test("barStart before the first downbeat is 0; without downbeats both are identity", () => {
    const p = new BeatGrid({ downbeats: [1, 3] });
    expect(p.barStart(0.5)).toBe(0);
    expect(p.barEnd(0.5)).toBe(1);
    const b = new BeatGrid({ beats: [0, 1] });
    expect(b.barStart(0.7)).toBe(0.7);
    expect(b.barEnd(0.7)).toBe(0.7);
  });

  test("a single downbeat extrapolates 2 s bars", () => {
    const s = new BeatGrid({ downbeats: [1] });
    expect(s.barEnd(1)).toBe(3);
    expect(s.barEnd(4)).toBe(5);
  });
});

describe("spacing / tempo", () => {
  test("spacingAt and bpmAt follow irregular spacing", () => {
    const g = new BeatGrid({ beats: [0, 0.5, 1, 1.6, 2.2], downbeats: [0, 2.2] });
    expect(g.bpmAt(0.2)).toBeCloseTo(120, 9);
    expect(g.bpmAt(1.3)).toBeCloseTo(100, 9);
    expect(g.bpmAt(-1)).toBeCloseTo(120, 9); // before: first gap
    expect(g.bpmAt(50)).toBeCloseTo(100, 9); // after: last gap
    expect(g.spacingAt(1, "bar")).toBeCloseTo(2.2, 12);
  });

  test("fewer than two beats → Infinity spacing, NaN tempo", () => {
    expect(new BeatGrid({ beats: [1] }).spacingAt(1, "beat")).toBe(Infinity);
    expect(new BeatGrid({ beats: [1] }).bpmAt(1)).toBeNaN();
    expect(new BeatGrid({}).bpmAt(0)).toBeNaN();
  });
});

describe("lines", () => {
  const beats = Array.from({ length: 17 }, (_, i) => i * 0.5); // 0 … 8 s at 120 BPM
  const downbeats = [0, 2, 4, 6, 8];
  const g = new BeatGrid({ beats, downbeats });

  test("downbeats labelled with bar numbers, beats at level 1, subdivisions at level 2", () => {
    // 200 px/s: bar = 400 px, beat = 100 px → 4 subdivisions of 25 px
    const lines = g.lines(0, 2, 200, 4);
    expect(lines.filter((l) => l.level === 0)).toEqual([
      { time: 0, level: 0, label: "1" },
      { time: 2, level: 0, label: "2" },
    ]);
    expect(lines.filter((l) => l.level === 1).map((l) => l.time)).toEqual([0.5, 1, 1.5]);
    const subs = lines.filter((l) => l.level === 2).map((l) => l.time);
    expect(subs.slice(0, 3)).toEqual([0.125, 0.25, 0.375]);
    expect(subs).toHaveLength(12 + 3); // 4 beats in [0, 2) plus the subdivisions after the 2 s beat
  });

  test("zoomed out: thinned bars, labels further apart, no beats", () => {
    // 5 px/s: bar = 10 px → barStep 2 (20 px), labels every 16 bars? (minLabelPx 44 → 8 bars = 80 px ≥ 44 → step 8)
    const lines = g.lines(0, 8, 5);
    expect(lines.every((l) => l.level === 0)).toBe(true);
    expect(lines.map((l) => l.time)).toEqual([0, 4, 8]);
    expect(lines.map((l) => l.label)).toEqual(["1", undefined, undefined]);
  });

  test("beats hidden when they would be closer than 8 px", () => {
    // 15 px/s: bar = 30 px (no thinning), beat = 7.5 px → beats dropped
    const lines = g.lines(0, 8, 15);
    expect(lines.every((l) => l.level === 0)).toBe(true);
    expect(lines).toHaveLength(5);
  });

  test("beats-only grid: numbered beats, thinned when dense", () => {
    const b = new BeatGrid({ beats });
    // 60 px/s: beat = 30 px → every beat, label every 2nd (60 px ≥ 44)
    const wide = b.lines(0, 1, 60, 1);
    expect(wide).toEqual([
      { time: 0, level: 0, label: "1" },
      { time: 0.5, level: 1, label: undefined },
      { time: 1, level: 0, label: "3" },
    ]);
    expect(b.lines(0, 1, 200, 1).map((l) => l.label)).toEqual(["1", "2", "3"]);
    // 10 px/s: beat = 5 px → every 2nd beat (10 px), labels every 16th (80 px)
    const dense = b.lines(0, 8, 10, 1);
    expect(dense.map((l) => l.time)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(dense.filter((l) => l.label).map((l) => l.label)).toEqual(["1", "17"]);
  });

  test("starts at the line before t0 and stops at t1 (downbeats first, then beats)", () => {
    const lines = g.lines(3.1, 4.2, 200, 1);
    expect(lines.map((l) => [l.time, l.level])).toEqual([[2, 0], [4, 0], [3, 1], [3.5, 1]]);
  });

  test("empty grid has no lines", () => {
    expect(new BeatGrid({}).lines(0, 10, 100)).toEqual([]);
  });
});
