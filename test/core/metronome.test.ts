import { describe, expect, test } from "vitest";
import { BeatGrid } from "../../src/core/beatgrid";
import { TempoMap } from "../../src/core/tempo";
import { METRONOME_DEFAULTS, clickGain, clickSamples, metronomeClicks, type MetronomeClick } from "../../src/core/metronome";

const tm120 = new TempoMap(480, [{ tick: 0, bpm: 120 }]);
const round = (cs: MetronomeClick[]) => cs.map((c) => [Math.round(c.time * 1e6) / 1e6, c.level]);

// Guards 84ebf92 (metronome + shared beat source): source selection, accents, subdivisions, [t0, t1) windows.
describe("metronomeClicks from the tempo map", () => {
  test("4/4 at 120 BPM: bar starts accented", () => {
    const clicks = metronomeClicks(0, 4, { tempoMap: tm120, beatGrid: null }, "midi");
    expect(round(clicks)).toEqual([
      [0, 0], [0.5, 1], [1, 1], [1.5, 1],
      [2, 0], [2.5, 1], [3, 1], [3.5, 1],
    ]);
  });

  test("window is half-open [t0, t1)", () => {
    const clicks = metronomeClicks(0.5, 1.5, { tempoMap: tm120, beatGrid: null }, "midi");
    expect(round(clicks)).toEqual([[0.5, 1], [1, 1]]);
  });

  test("subdivision adds level-2 clicks between beats", () => {
    const clicks = metronomeClicks(0, 1, { tempoMap: tm120, beatGrid: null }, "midi", 2);
    expect(round(clicks)).toEqual([[0, 0], [0.25, 2], [0.5, 1], [0.75, 2]]);
  });

  test("subdivision < 1 or fractional is floored to at least 1", () => {
    const src = { tempoMap: tm120, beatGrid: null };
    expect(metronomeClicks(0, 2, src, "midi", 0)).toEqual(metronomeClicks(0, 2, src, "midi", 1));
    expect(metronomeClicks(0, 2, src, "midi", 2.9)).toEqual(metronomeClicks(0, 2, src, "midi", 2));
  });

  test("6/8 with a tempo change", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }, { tick: 1440, bpm: 60 }], [{ tick: 0, numerator: 6, denominator: 8 }]);
    // bar 1: six eighths of 0.25 s; bar 2 at 1.5 s, eighths of 0.5 s
    const clicks = metronomeClicks(0, 2.6, { tempoMap: tm, beatGrid: null }, "midi");
    expect(round(clicks)).toEqual([
      [0, 0], [0.25, 1], [0.5, 1], [0.75, 1], [1, 1], [1.25, 1],
      [1.5, 0], [2, 1], [2.5, 1],
    ]);
  });

  test("windows that tile [0, T) give the same clicks as one window (no doubles / gaps at boundaries)", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 137 }, { tick: 3000, bpm: 91 }], [{ tick: 0, numerator: 7, denominator: 8 }]);
    const src = { tempoMap: tm, beatGrid: null };
    const whole = metronomeClicks(0, 10, src, "midi", 3);
    const parts: MetronomeClick[] = [];
    for (let t = 0; t < 10; t += 0.1) parts.push(...metronomeClicks(t, Math.min(10, t + 0.1), src, "midi", 3));
    expect(round(parts)).toEqual(round(whole));
  });

  test("empty / inverted window and missing tempo map", () => {
    expect(metronomeClicks(1, 1, { tempoMap: tm120, beatGrid: null }, "midi")).toEqual([]);
    expect(metronomeClicks(2, 1, { tempoMap: tm120, beatGrid: null }, "midi")).toEqual([]);
    expect(metronomeClicks(0, 4, { tempoMap: null, beatGrid: null }, "midi")).toEqual([]);
    expect(metronomeClicks(0, 4, { tempoMap: null, beatGrid: null }, "auto")).toEqual([]);
  });
});

describe("metronomeClicks from a beat grid", () => {
  const grid = new BeatGrid({ beats: [0.1, 0.6, 1.0, 1.5, 2.1, 2.5], downbeats: [0.1, 2.1] });

  test("downbeats accented, irregular beats followed", () => {
    const clicks = metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: grid }, "beats");
    expect(clicks).toEqual([
      { time: 0.1, level: 0 }, { time: 0.6, level: 1 }, { time: 1.0, level: 1 },
      { time: 1.5, level: 1 }, { time: 2.1, level: 0 }, { time: 2.5, level: 1 },
    ]);
  });

  test("\"auto\" prefers the beat grid; falls back to MIDI without one", () => {
    expect(metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: grid }, "auto")).toEqual(
      metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: grid }, "beats"),
    );
    expect(metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: null }, "auto")).toEqual(
      metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: null }, "midi"),
    );
    // "midi" ignores the grid
    expect(round(metronomeClicks(0, 1, { tempoMap: tm120, beatGrid: grid }, "midi"))).toEqual([[0, 0], [0.5, 1]]);
    // "beats" without a grid is silent (does not fall back)
    expect(metronomeClicks(0, 3, { tempoMap: tm120, beatGrid: null }, "beats")).toEqual([]);
  });

  test("subdivisions split each (irregular) beat gap; none after the last beat", () => {
    const g = new BeatGrid({ beats: [0, 1, 1.5] });
    const clicks = metronomeClicks(0, 5, { tempoMap: null, beatGrid: g }, "beats", 2);
    expect(clicks).toEqual([
      { time: 0, level: 1 }, { time: 0.5, level: 2 }, { time: 1, level: 1 }, { time: 1.25, level: 2 }, { time: 1.5, level: 1 },
    ]);
  });

  test("a window starting between beats still gets the subdivision of the previous beat", () => {
    const g = new BeatGrid({ beats: [0, 1, 2] });
    const clicks = metronomeClicks(0.4, 1.2, { tempoMap: null, beatGrid: g }, "beats", 4);
    expect(clicks).toEqual([{ time: 0.5, level: 2 }, { time: 0.75, level: 2 }, { time: 1, level: 1 }]);
  });

  test("windows that tile the timeline give the same clicks as one window", () => {
    const beats = [0.13, 0.61, 1.02, 1.58, 2.2, 2.71, 3.3, 3.77, 4.31];
    const g = new BeatGrid({ beats, downbeats: [0.13, 2.2] });
    const src = { tempoMap: null, beatGrid: g };
    const whole = metronomeClicks(0, 5, src, "beats", 3);
    const parts: MetronomeClick[] = [];
    for (let t = 0; t < 5; t += 0.07) parts.push(...metronomeClicks(t, Math.min(5, t + 0.07), src, "beats", 3));
    expect(round(parts)).toEqual(round(whole));
  });

  test("downbeats-only grid clicks once per bar (accented)", () => {
    const g = new BeatGrid({ downbeats: [0, 2, 4] });
    expect(metronomeClicks(0, 5, { tempoMap: null, beatGrid: g }, "beats")).toEqual([
      { time: 0, level: 0 }, { time: 2, level: 0 }, { time: 4, level: 0 },
    ]);
  });

  test("a beat 0.4 ms off its downbeat gives one accented click, not two", () => {
    const g = new BeatGrid({ beats: [0, 0.5004, 1], downbeats: [0, 0.5] });
    expect(metronomeClicks(0, 2, { tempoMap: null, beatGrid: g }, "beats")).toEqual([
      { time: 0, level: 0 }, { time: 0.5, level: 0 }, { time: 1, level: 1 },
    ]);
  });
});

describe("click sound helpers", () => {
  test("defaults", () => {
    expect(METRONOME_DEFAULTS).toEqual({ enabled: false, gainDb: -6, accent: true, subdivision: 1, frequency: 1000, accentFrequency: 1600 });
  });

  test("clickGain: accent only boosts downbeats when enabled; subdivisions quieter", () => {
    expect(clickGain(0, true)).toBe(1);
    expect(clickGain(0, false)).toBe(clickGain(1, true));
    expect(clickGain(1, false)).toBe(0.7);
    expect(clickGain(2, true)).toBeLessThan(clickGain(1, true));
  });

  test("clickSamples: length, silent start, bounded, decays", () => {
    const d = clickSamples(48000, 1000, 0.05);
    expect(d.length).toBe(2400);
    expect(d[0]).toBe(0);
    const peak = (a: Float32Array, from: number, to: number) => a.slice(from, to).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    expect(peak(d, 0, d.length)).toBeLessThanOrEqual(1);
    expect(peak(d, 0, 480)).toBeGreaterThan(0.5);
    expect(peak(d, 1920, 2400)).toBeLessThan(peak(d, 0, 480) * 0.1);
  });
});
