import { describe, expect, test } from "vitest";
import { TempoMap } from "../../src/core/tempo";

const ts = (tick: number, numerator: number, denominator: number) => ({ tick, numerator, denominator });

describe("TempoMap construction", () => {
  test("defaults to 480 PPQ, 120 BPM, 4/4", () => {
    const tm = new TempoMap();
    expect(tm.ppq).toBe(480);
    expect(tm.tempos).toEqual([{ tick: 0, bpm: 120, time: 0 }]);
    expect(tm.timeSignatures).toEqual([ts(0, 4, 4)]);
  });

  test("invalid ppq falls back to 480", () => {
    expect(new TempoMap(0).ppq).toBe(480);
    expect(new TempoMap(-96).ppq).toBe(480);
  });

  test("first tempo after tick 0 is extended back to tick 0", () => {
    const tm = new TempoMap(480, [{ tick: 960, bpm: 90 }]);
    expect(tm.tempos.map((t) => [t.tick, t.bpm])).toEqual([[0, 90], [960, 90]]);
  });

  test("unsorted tempos are sorted, non-positive bpm dropped, duplicates keep the last", () => {
    const tm = new TempoMap(480, [
      { tick: 960, bpm: 60 },
      { tick: 0, bpm: 120 },
      { tick: 480, bpm: 0 },
      { tick: 480, bpm: -5 },
      { tick: 0, bpm: 100 },
    ]);
    expect(tm.tempos.map((t) => [t.tick, t.bpm])).toEqual([[0, 100], [960, 60]]);
    // 960 ticks at 100 BPM = 2 beats * 0.6 s
    expect(tm.tempos[1].time).toBeCloseTo(1.2, 10);
  });

  test("time signature changes off a bar line snap to the nearest bar of the previous signature", () => {
    // 4/4 bar = 1920 ticks; 3/4 written at 1900 (sloppy) → 1920
    const tm = new TempoMap(480, [], [ts(0, 4, 4), ts(1900, 3, 4)]);
    expect(tm.timeSignatures).toEqual([ts(0, 4, 4), ts(1920, 3, 4)]);
  });

  test("a signature that snaps onto the previous one's tick replaces it", () => {
    const tm = new TempoMap(480, [], [ts(0, 4, 4), ts(100, 6, 8)]);
    expect(tm.timeSignatures).toEqual([ts(0, 6, 8)]);
  });

  test("first time signature after tick 0 is extended back; invalid ones dropped", () => {
    const tm = new TempoMap(480, [], [ts(3840, 3, 4), ts(0, 0, 4)]);
    expect(tm.timeSignatures[0]).toEqual(ts(0, 3, 4));
  });
});

describe("ticks ↔ seconds", () => {
  test("constant tempo", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }]);
    expect(tm.tickToTime(0)).toBe(0);
    expect(tm.tickToTime(480)).toBeCloseTo(0.5, 12);
    expect(tm.tickToTime(1920)).toBeCloseTo(2, 12);
    expect(tm.timeToTick(2)).toBeCloseTo(1920, 9);
    expect(tm.timeToTick(0.25)).toBeCloseTo(240, 9); // fractional ticks
  });

  test("tempo change mid-bar (and mid-beat)", () => {
    // 120 BPM until tick 240 (0.25 s), then 60 BPM (1 s per beat)
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }, { tick: 240, bpm: 60 }]);
    expect(tm.tickToTime(240)).toBeCloseTo(0.25, 12);
    expect(tm.tickToTime(480)).toBeCloseTo(0.75, 12);
    expect(tm.tickToTime(1920)).toBeCloseTo(0.25 + 3.5, 12);
    expect(tm.bpmAt(0.2)).toBe(120);
    expect(tm.bpmAt(0.25)).toBe(60);
    expect(tm.bpmAt(100)).toBe(60);
  });

  test("tickToTime and timeToTick are inverses across several tempo changes", () => {
    const tm = new TempoMap(96, [
      { tick: 0, bpm: 97 },
      { tick: 300, bpm: 143.5 },
      { tick: 301, bpm: 40 },
      { tick: 5000, bpm: 220 },
    ]);
    for (const tick of [0, 1, 150, 299.5, 300, 300.5, 301, 1234, 4999, 5000, 9999]) {
      expect(tm.timeToTick(tm.tickToTime(tick))).toBeCloseTo(tick, 6);
    }
    // monotonic
    let prev = -Infinity;
    for (let tick = 0; tick < 6000; tick += 37) {
      const t = tm.tickToTime(tick);
      expect(t).toBeGreaterThan(prev);
      prev = t;
    }
  });

  test("negative times / ticks extrapolate with the first tempo", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }, { tick: 480, bpm: 60 }]);
    expect(tm.tickToTime(-480)).toBeCloseTo(-0.5, 12);
    expect(tm.timeToTick(-1)).toBeCloseTo(-960, 9);
    expect(tm.bpmAt(-5)).toBe(120);
  });
});

describe("musical positions", () => {
  test("positionAt in 4/4", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }]);
    expect(tm.positionAt(0)).toEqual({ bar: 1, beat: 1, tickInBeat: 0, beatsPerBar: 4 });
    expect(tm.positionAt(0.5)).toEqual({ bar: 1, beat: 2, tickInBeat: 0, beatsPerBar: 4 });
    expect(tm.positionAt(0.75)).toEqual({ bar: 1, beat: 2, tickInBeat: 240, beatsPerBar: 4 });
    expect(tm.positionAt(2)).toEqual({ bar: 2, beat: 1, tickInBeat: 0, beatsPerBar: 4 });
    expect(tm.positionAt(3.9)).toMatchObject({ bar: 2, beat: 4 });
  });

  test("negative time clamps to bar 1 beat 1", () => {
    const tm = new TempoMap();
    expect(tm.positionAt(-3)).toEqual({ bar: 1, beat: 1, tickInBeat: 0, beatsPerBar: 4 });
  });

  test("6/8 counts eighth-note beats", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }], [ts(0, 6, 8)]);
    // eighth = 240 ticks = 0.25 s, bar = 1.5 s
    expect(tm.positionAt(0.25)).toMatchObject({ bar: 1, beat: 2, beatsPerBar: 6 });
    expect(tm.positionAt(1.25)).toMatchObject({ bar: 1, beat: 6 });
    expect(tm.positionAt(1.5)).toMatchObject({ bar: 2, beat: 1 });
    expect(tm.barToTime(3)).toBeCloseTo(3, 12);
    expect(tm.secondsPerBarAt(0)).toBeCloseTo(1.5, 12);
  });

  test("signature changes: 4/4 → 7/8 → 3/4", () => {
    // 2 bars of 4/4 (3840 ticks), 3 bars of 7/8 (3*1680 = 5040), then 3/4
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }], [ts(0, 4, 4), ts(3840, 7, 8), ts(8880, 3, 4)]);
    expect(tm.barToTime(1)).toBe(0);
    expect(tm.barToTime(3)).toBeCloseTo(tm.tickToTime(3840), 12);
    expect(tm.barToTime(4)).toBeCloseTo(tm.tickToTime(3840 + 1680), 12);
    expect(tm.barToTime(6)).toBeCloseTo(tm.tickToTime(8880), 12);
    expect(tm.barToTime(7)).toBeCloseTo(tm.tickToTime(8880 + 1440), 12);
    expect(tm.positionAt(tm.tickToTime(3840 + 1680 + 240 * 6))).toEqual({ bar: 4, beat: 7, tickInBeat: 0, beatsPerBar: 7 });
    expect(tm.positionAt(tm.tickToTime(8880 + 1440 + 480))).toEqual({ bar: 7, beat: 2, tickInBeat: 0, beatsPerBar: 3 });
    expect(tm.timeSignatureAtTick(3839)).toEqual(ts(0, 4, 4));
    expect(tm.timeSignatureAtTick(3840)).toEqual(ts(3840, 7, 8));
    expect(tm.timeSignatureAtTick(1e9)).toEqual(ts(8880, 3, 4));
    // positionAt(barToTime(b)) round-trips
    for (let b = 1; b <= 10; b++) expect(tm.positionAt(tm.barToTime(b))).toMatchObject({ bar: b, beat: 1, tickInBeat: 0 });
  });

  test("barToTime follows tempo changes", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }]);
    expect(tm.barToTime(2)).toBeCloseTo(2, 12);
    expect(tm.barToTime(3)).toBeCloseTo(6, 12);
    expect(tm.secondsPerBarAt(1)).toBeCloseTo(2, 12);
    expect(tm.secondsPerBarAt(3)).toBeCloseTo(4, 12);
  });
});

describe("gridLines", () => {
  test("bars, beats and subdivisions in the first bar", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }]);
    const lines = tm.gridLines(0, 1.99, 2);
    expect(lines.filter((l) => l.level === 0).map((l) => [l.bar, l.time])).toEqual([[1, 0]]);
    expect(lines.filter((l) => l.level === 1).map((l) => [l.beat, l.time])).toEqual([[2, 0.5], [3, 1], [4, 1.5]]);
    expect(lines.filter((l) => l.level === 2).map((l) => l.time)).toEqual([0.25, 0.75, 1.25, 1.75]);
  });

  test("subdivision 0/1 disables level 2, includeBeats=false only bars", () => {
    const tm = new TempoMap();
    expect(tm.gridLines(0, 4, 1).some((l) => l.level === 2)).toBe(false);
    expect(tm.gridLines(0, 4, 0).some((l) => l.level === 2)).toBe(false);
    const bars = tm.gridLines(0, 4.5, 4, 1, false);
    expect(bars.map((l) => [l.level, l.bar])).toEqual([[0, 1], [0, 2], [0, 3]]);
  });

  test("barStep emits only every n-th bar and no beats", () => {
    const tm = new TempoMap();
    const lines = tm.gridLines(0, 20, 4, 4);
    expect(lines.every((l) => l.level === 0)).toBe(true);
    expect(lines.map((l) => l.bar)).toEqual([1, 5, 9]);
  });

  test("bar numbers carry across signature changes and windows starting later", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }], [ts(0, 4, 4), ts(3840, 7, 8), ts(8880, 3, 4)]);
    const all = tm.gridLines(0, 100, 1).filter((l) => l.level === 0);
    expect(all.slice(0, 8).map((l) => l.bar)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(all.slice(0, 8).map((l) => l.tick)).toEqual([0, 1920, 3840, 5520, 7200, 8880, 10320, 11760]);
    // the same bars from a window that starts inside the 3/4 section
    const late = tm.gridLines(tm.tickToTime(10320), tm.tickToTime(11760), 1).filter((l) => l.level === 0);
    expect(late.map((l) => [l.bar, l.tick])).toEqual([[7, 10320], [8, 11760]]);
    // window inside the 7/8 section: 7 beats per bar
    const mid = tm.gridLines(tm.tickToTime(5520), tm.tickToTime(7199), 1);
    expect(mid.filter((l) => l.level === 1 && l.bar === 4).map((l) => l.beat)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  test("lines stay near the window, match their ticks, no duplicates", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 100 }, { tick: 2000, bpm: 150 }]);
    const t0 = 3.3, t1 = 7.1;
    const lines = tm.gridLines(t0, t1, 4);
    for (const l of lines) {
      expect(l.time).toBeLessThanOrEqual(t1 + 1e-9);
      // may start up to one bar before t0 (the bar line of the bar containing t0)
      expect(l.time).toBeGreaterThan(t0 - tm.secondsPerBarAt(t0) - 1e-9);
      expect(l.time).toBeCloseTo(tm.tickToTime(l.tick), 9);
    }
    const ticks = lines.map((l) => l.tick).sort((a, b) => a - b);
    expect(new Set(ticks).size).toBe(ticks.length); // no duplicates
  });

  test("negative window starts at bar 1", () => {
    const tm = new TempoMap();
    const lines = tm.gridLines(-5, 1, 1);
    expect(lines[0]).toMatchObject({ time: 0, level: 0, bar: 1 });
  });
});
