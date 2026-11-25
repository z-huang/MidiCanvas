import { describe, expect, test } from "vitest";
import { computeGrid, drawGrid, drawRuler, type GridSpec } from "../../src/ui/grid";
import { Viewport } from "../../src/ui/viewport";
import { TempoMap } from "../../src/core/tempo";
import { BeatGrid } from "../../src/core/beatgrid";
import { darkTheme } from "../../src/ui/theme";
import { createFakeContext } from "../support/fake-canvas";

function view(width: number, pps: number, scroll = 0, duration = 1000): Viewport {
  const v = new Viewport({ maxPxPerSecond: 10000, zoomAnimationMs: 0 });
  v.reportWidth({}, width);
  v.setDuration(duration);
  v.setView(scroll, pps);
  return v;
}

const tempo120 = () => new TempoMap(480, [{ tick: 0, bpm: 120 }], [{ tick: 0, numerator: 4, denominator: 4 }]);
const labels = (g: GridSpec) => g.lines.filter((l) => l.label).map((l) => l.label);
const levels = (g: GridSpec) => new Set(g.lines.map((l) => l.level));

describe("computeGrid: seconds", () => {
  test("1 s labels with quarter-second minor lines at 100 px/s", () => {
    const g = computeGrid(view(1000, 100), tempo120(), "seconds");
    expect(labels(g).slice(0, 4)).toEqual(["0s", "1s", "2s", "3s"]);
    const major = g.lines.filter((l) => l.level === 0);
    expect(major[1].x - major[0].x).toBeCloseTo(100, 6);
    const minor = g.lines.filter((l) => l.level !== 0);
    expect(minor[0].x).toBeCloseTo(25, 6); // step / 4
    expect(levels(g)).toEqual(new Set([0, 1]));
  });

  test("zoomed out: 10 s steps split in fifths, minutes formatted as m:ss", () => {
    const g = computeGrid(view(1000, 10, 0, 1000), tempo120(), "seconds");
    const l = labels(g);
    expect(l.slice(0, 3)).toEqual(["0s", "10s", "20s"]);
    expect(l).toContain("1:00");
    expect(l).toContain("1:30");
    const minor = g.lines.filter((x) => x.level !== 0);
    expect(minor[0].x).toBeCloseTo(20, 6); // 2 s at 10 px/s
  });

  test("zoomed in: sub-second labels with 1 or 2 decimals", () => {
    expect(labels(computeGrid(view(1000, 1000), tempo120(), "seconds")).slice(0, 3)).toEqual(["0.0s", "0.1s", "0.2s"]);
    expect(labels(computeGrid(view(1000, 1500), tempo120(), "seconds")).slice(0, 3)).toEqual(["0.00s", "0.05s", "0.10s"]);
  });

  test("labels are never closer than ~minLabelPx", () => {
    for (const pps of [0.5, 3, 17, 80, 333, 1500]) {
      const g = computeGrid(view(1000, pps, 0, 5000), tempo120(), "seconds");
      const xs = g.lines.filter((l) => l.label).map((l) => l.x);
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(44);
    }
  });

  test("minor lines too dense to read are demoted to level 2", () => {
    const g = computeGrid(view(1000, 7, 0, 5000), tempo120(), "seconds");
    // step 10 s → minor 2 s = 14 px ≥ 10: still a beat-level line
    expect(levels(g).has(1)).toBe(true);
    const g2 = computeGrid(view(1000, 0.5, 0, 5000), tempo120(), "seconds");
    // step 120 s → minor 24 s = 12 px
    expect(g2.lines.some((l) => l.level !== 0)).toBe(true);
  });

  test("lines cover the scrolled range", () => {
    const v = view(1000, 100, 30);
    const g = computeGrid(v, tempo120(), "seconds");
    expect(labels(g)[0]).toBe("30s");
    expect(g.lines[0].x).toBeLessThanOrEqual(0);
    expect(g.lines[g.lines.length - 1].x).toBeGreaterThanOrEqual(1000);
  });
});

describe("computeGrid: bars", () => {
  test("bars, beats and 16ths at a readable zoom (120 bpm 4/4: 2 s per bar)", () => {
    const g = computeGrid(view(1000, 100), tempo120(), "bars");
    expect(labels(g).slice(0, 3)).toEqual(["1", "2", "3"]);
    const bars = g.lines.filter((l) => l.level === 0).map((l) => l.x);
    expect(bars[1] - bars[0]).toBeCloseTo(200, 6);
    const beats = g.lines.filter((l) => l.level === 1).map((l) => l.x);
    expect(beats[0]).toBeCloseTo(50, 6);
    expect(levels(g)).toEqual(new Set([0, 1, 2]));
    const subs = g.lines.filter((l) => l.level === 2).map((l) => l.x);
    expect(subs[0]).toBeCloseTo(12.5, 6); // 16ths
  });

  test("subdivision limits lines per beat", () => {
    const g = computeGrid(view(1000, 400), tempo120(), "bars", 2);
    const subs = g.lines.filter((l) => l.level === 2).map((l) => l.x);
    expect(subs[0]).toBeCloseTo(100, 6); // 8ths: beat = 200 px
    const none = computeGrid(view(1000, 400), tempo120(), "bars", 1);
    expect(none.lines.some((l) => l.level === 2)).toBe(false);
  });

  test("zoomed far out: bars thin out in powers of two, no beats, sparse labels", () => {
    const g = computeGrid(view(1000, 2, 0, 2000), tempo120(), "bars"); // 4 px per bar
    expect(levels(g)).toEqual(new Set([0]));
    const bars = g.lines.map((l) => l.x);
    expect(bars[1] - bars[0]).toBeCloseTo(16, 6); // every 4th bar
    expect(labels(g).slice(0, 3)).toEqual(["1", "17", "33"]); // label every 16 bars (≥ 44 px)
  });

  test("tempo changes move the bar lines", () => {
    const tm = new TempoMap(480, [{ tick: 0, bpm: 120 }, { tick: 480 * 4, bpm: 60 }]);
    const g = computeGrid(view(2000, 100), tm, "bars");
    const bars = g.lines.filter((l) => l.level === 0).map((l) => l.x);
    expect(bars[1] - bars[0]).toBeCloseTo(200, 6); // bar 1 at 120 bpm
    expect(bars[2] - bars[1]).toBeCloseTo(400, 6); // bar 2 at 60 bpm
  });
});

describe("computeGrid: beats (user beat grid)", () => {
  test("uses the beat grid's downbeats / beats", () => {
    const bg = new BeatGrid({ downbeats: [0, 1.5, 3, 4.5], beatsPerBar: 3 });
    const g = computeGrid(view(1000, 100), tempo120(), "beats", 4, 44, bg);
    const down = g.lines.filter((l) => l.level === 0).map((l) => l.x);
    expect(down.slice(0, 3).map((x) => Math.round(x))).toEqual([0, 150, 300]);
    expect(labels(g).slice(0, 2)).toEqual(["1", "2"]);
    expect(g.lines.some((l) => l.level === 1 && Math.abs(l.x - 50) < 1e-6)).toBe(true);
  });

  test("falls through to the tempo map when no beat grid is given", () => {
    const g = computeGrid(view(1000, 100), tempo120(), "beats", 4, 44, null);
    expect(labels(g).slice(0, 2)).toEqual(["1", "2"]);
  });
});

describe("computeGrid: own width (regression 48c157e)", () => {
  // A view sharing a viewport with a narrower one must compute lines up to its own width, not viewport.width.
  test("lines reach the given width, past the viewport's (narrowest) width", () => {
    const v = view(500, 100);
    const narrow = computeGrid(v, tempo120(), "seconds");
    const wide = computeGrid(v, tempo120(), "seconds", 4, 44, null, 1000);
    const maxX = (g: GridSpec) => Math.max(...g.lines.map((l) => l.x));
    expect(maxX(narrow)).toBeLessThan(600);
    expect(maxX(wide)).toBeGreaterThanOrEqual(1000);
    expect(labels(wide)).toContain("9s");
    const bars = computeGrid(v, tempo120(), "bars", 4, 44, null, 1000);
    expect(labels(bars)).toContain("5"); // bar 5 starts at 8 s = 800 px
  });
});

describe("drawGrid / drawRuler", () => {
  const spec: GridSpec = { lines: [{ x: 0, level: 0, label: "1" }, { x: 10, level: 1 }, { x: 20, level: 2 }, { x: 30.4, level: 0 }] };

  test("gridDetail limits the finest level drawn", () => {
    for (const [detail, colors] of [
      ["bar", [darkTheme.gridBar]],
      ["beat", [darkTheme.gridBeat, darkTheme.gridBar]],
      ["sub", [darkTheme.gridSub, darkTheme.gridBeat, darkTheme.gridBar]],
    ] as const) {
      const ctx = createFakeContext();
      drawGrid(ctx, spec, darkTheme, 0, 100, detail);
      expect(ctx.callsOf("stroke").map((c) => c.strokeStyle)).toEqual(colors);
    }
  });

  test("lines are drawn on half pixels for crisp 1 px strokes", () => {
    const ctx = createFakeContext();
    drawGrid(ctx, spec, darkTheme, 0, 100, "bar");
    expect(ctx.callsOf("moveTo").map((c) => c.args[0])).toEqual([0.5, 30.5]);
  });

  test("the ruler labels bar lines and skips lines far off screen", () => {
    const ctx = createFakeContext();
    drawRuler(ctx, { lines: [...spec.lines, { x: 500, level: 0, label: "off" }, { x: -100, level: 0, label: "left" }] }, darkTheme, 200, 30);
    expect(ctx.texts()).toEqual(["1"]);
    expect(ctx.callsOf("fillText")[0].fillStyle).toBe(darkTheme.rulerText);
  });
});
