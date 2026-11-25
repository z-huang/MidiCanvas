import { afterEach, describe, expect, test, vi } from "vitest";
import { Viewport } from "../../src/ui/viewport";

/** A fitted viewport `width` px wide over a `duration` s timeline (tail padding 1 s). */
function vp(width = 1000, duration = 99, opts: ConstructorParameters<typeof Viewport>[0] = {}): Viewport {
  const v = new Viewport({ zoomAnimationMs: 0, ...opts });
  v.reportWidth({}, width);
  v.setDuration(duration);
  return v;
}

describe("Viewport defaults", () => {
  test("follow defaults to anchor at 25 %, comfort zoom 80 px/s, 250 ms zoom animation", () => {
    const v = new Viewport();
    expect(v.follow).toBe("anchor");
    expect(v.followAnchor).toBe(0.25);
    expect(v.followCatchUp).toBe(1);
    expect(v.comfortPxPerSecond).toBe(80);
    expect(v.zoomAnimationMs).toBe(250);
    expect(v.maxPxPerSecond).toBe(1500);
    expect(v.tailPadding).toBe(1);
  });

  test("options override the defaults", () => {
    const v = new Viewport({ follow: "page", followAnchor: 0.5, comfortPxPerSecond: 120, maxPxPerSecond: 300, tailPadding: 0 });
    expect([v.follow, v.followAnchor, v.comfortPxPerSecond, v.maxPxPerSecond, v.tailPadding]).toEqual(["page", 0.5, 120, 300, 0]);
  });
});

describe("time ↔ x mapping", () => {
  test("timeToX and xToTime are inverses and honour scroll + zoom", () => {
    const v = vp(1000, 99);
    v.setView(10, 50);
    expect(v.timeToX(10)).toBe(0);
    expect(v.timeToX(12)).toBe(100);
    expect(v.xToTime(100)).toBe(12);
    for (const t of [0, 3.3, 10, 47.25]) expect(v.xToTime(v.timeToX(t))).toBeCloseTo(t, 9);
    expect(v.endTime).toBeCloseTo(30, 9);
  });

  test("fit shows duration + tail padding across the width", () => {
    const v = vp(1000, 99);
    expect(v.pxPerSecond).toBeCloseTo(10, 9); // 1000 px / (99 + 1) s
    expect(v.scrollTime).toBe(0);
    expect(v.minPxPerSecond).toBeCloseTo(10, 9);
  });

  test("an empty timeline shows only the tail padding (not 1 px/s)", () => {
    const v = vp(500, 0);
    expect(v.pxPerSecond).toBe(500); // 500 / max(0.5, 1)
    const noTail = vp(500, 0, { tailPadding: 0 });
    expect(noTail.pxPerSecond).toBe(1000); // tail floor of 0.5 s
  });

  test("minPxPerSecond is 1 before any width is known", () => {
    expect(new Viewport().minPxPerSecond).toBe(1);
  });
});

describe("zoom", () => {
  test("zoom keeps the anchor time under the same x", () => {
    const v = vp(1000, 99);
    v.setView(20, 20);
    const x = v.timeToX(30);
    v.zoom(2, 30);
    expect(v.pxPerSecond).toBe(40);
    expect(v.timeToX(30)).toBeCloseTo(x, 9);
  });

  test("zoom without an anchor keeps the view's center", () => {
    const v = vp(1000, 99);
    v.setView(20, 20); // center at 45 s
    v.zoom(2);
    expect(v.xToTime(500)).toBeCloseTo(45, 9);
  });

  test("zoom is clamped to [min, max] px/s and a no-op at the limit", () => {
    const v = vp(1000, 99);
    v.zoom(1e6);
    expect(v.pxPerSecond).toBe(1500);
    const changes = vi.fn();
    v.on("change", changes);
    v.zoom(2);
    expect(changes).not.toHaveBeenCalled();
    v.zoom(1e-6);
    expect(v.pxPerSecond).toBeCloseTo(10, 9);
    expect(v.scrollTime).toBe(0);
  });

  test("zooming out to the minimum makes the view fitted again (no following)", () => {
    const v = vp(1000, 99);
    v.zoom(4, 50);
    expect(v.revealEnd).toBe(Infinity); // not fitted
    v.zoom(0.001);
    expect(v.revealEnd).toBeCloseTo(99, 9); // fitted: scroll 0 + 100 s visible - 1 s tail
  });

  test("showRange shows exactly [t0, t1]", () => {
    const v = vp(1000, 99);
    v.showRange(10, 20);
    expect(v.scrollTime).toBe(10);
    expect(v.pxPerSecond).toBe(100);
  });

  test("showRange / zoomComfort do nothing without a width", () => {
    const v = new Viewport();
    v.setDuration(10);
    const before = [v.scrollTime, v.pxPerSecond];
    v.showRange(1, 2);
    v.zoomComfort(5);
    expect([v.scrollTime, v.pxPerSecond]).toEqual(before);
  });
});

describe("scroll clamping", () => {
  test("scrollBy clamps to [0, duration + tail - visible]", () => {
    const v = vp(1000, 99);
    v.setView(0, 100); // 10 s visible
    v.scrollBy(-500);
    expect(v.scrollTime).toBe(0);
    v.scrollBy(1e9);
    expect(v.scrollTime).toBeCloseTo(90, 9); // 99 + 1 - 10
    v.scrollBy(-100); // 1 s back
    expect(v.scrollTime).toBeCloseTo(89, 9);
  });

  test("scrollBy that does not move emits nothing", () => {
    const v = vp(1000, 99);
    v.setView(0, 100);
    const changes = vi.fn();
    v.on("change", changes);
    v.scrollBy(-10);
    expect(changes).not.toHaveBeenCalled();
  });

  test("setView clamps zoom and scroll", () => {
    const v = vp(1000, 99);
    v.setView(-5, 1e9);
    expect(v.scrollTime).toBe(0);
    expect(v.pxPerSecond).toBe(1500);
    v.setView(1e9, 100);
    expect(v.scrollTime).toBeCloseTo(90, 9);
  });

  test("very long songs: fit, zoom limits and scroll clamp stay finite", () => {
    const v = vp(1200, 10 * 3600);
    expect(v.pxPerSecond).toBeCloseTo(1200 / 36001, 12);
    v.zoom(1e9, 20000);
    expect(v.pxPerSecond).toBe(1500);
    expect(Number.isFinite(v.timeToX(20000))).toBe(true);
    v.scrollBy(1e12);
    expect(v.scrollTime).toBeCloseTo(36001 - 1200 / 1500, 6);
  });
});

describe("widths (shared viewport)", () => {
  test("the narrowest reported view width wins; detach re-evaluates", () => {
    const v = new Viewport();
    const a = {}, b = {};
    v.reportWidth(a, 800);
    v.reportWidth(b, 600);
    expect(v.width).toBe(600);
    v.detach(b);
    expect(v.width).toBe(800);
  });

  test("a zero / negative width (hidden view, resize to 0) is ignored", () => {
    const v = vp(800, 10);
    const pps = v.pxPerSecond;
    v.reportWidth({}, 0);
    v.reportWidth({}, -260);
    expect(v.width).toBe(800);
    expect(v.pxPerSecond).toBe(pps);
  });

  test("resizing a fitted view re-fits; a zoomed view keeps its zoom", () => {
    const view = {};
    const v = new Viewport({ zoomAnimationMs: 0 });
    v.reportWidth(view, 1000);
    v.setDuration(99);
    v.reportWidth(view, 500);
    expect(v.pxPerSecond).toBeCloseTo(5, 9);
    v.setView(10, 50);
    v.reportWidth(view, 400);
    expect(v.pxPerSecond).toBe(50);
    expect(v.scrollTime).toBe(10);
  });

  test("change is emitted to every listener (views sharing the viewport)", () => {
    const v = vp(1000, 99);
    const a = vi.fn(), b = vi.fn();
    v.on("change", a);
    v.on("change", b);
    v.zoom(2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe("extents / duration", () => {
  test("the timeline spans the largest extent of all views", () => {
    const v = new Viewport();
    v.reportWidth({}, 1000);
    const a = {}, b = {};
    v.setExtent(a, 10, "fit");
    v.setExtent(b, 30, "fit");
    expect(v.duration).toBe(30);
    v.setExtent(b, 5, "fit");
    expect(v.duration).toBe(10);
    v.detach(a);
    v.setExtent(b, 5, "fit");
    expect(v.duration).toBe(5);
  });

  test("negative extents count as 0", () => {
    const v = new Viewport();
    v.setExtent({}, -3, "fit");
    expect(v.duration).toBe(0);
  });

  test("'grow' keeps a user zoom while content is added", () => {
    const v = vp(1000, 10);
    const view = {};
    v.setExtent(view, 10, "fit");
    v.setView(2, 200);
    v.setExtent(view, 50, "grow");
    expect(v.duration).toBe(50);
    expect(v.pxPerSecond).toBe(200);
    expect(v.scrollTime).toBe(2);
  });

  test("setDuration(keepZoom) on a fitted view re-fits", () => {
    const v = vp(1000, 9);
    v.setDuration(99, true);
    expect(v.pxPerSecond).toBeCloseTo(10, 9);
  });

  test("shrinking the duration clamps a zoomed view's scroll", () => {
    const v = vp(1000, 99);
    v.setView(80, 100);
    v.setDuration(20, true);
    expect(v.scrollTime).toBeCloseTo(11, 9); // 20 + 1 - 10
  });
});

describe("followTime", () => {
  const zoomed = (follow: "anchor" | "page" | "center" | "off") => {
    const v = vp(1000, 99, { follow });
    v.setView(0, 100); // 10 s visible
    return v;
  };

  test("does nothing while fitted, while interacting, with follow 'off', or without width", () => {
    expect(vp(1000, 99).followTime(50)).toBe(false);
    const off = zoomed("off");
    expect(off.followTime(50)).toBe(false);
    const busy = zoomed("anchor");
    busy.interacting = true;
    expect(busy.followTime(50)).toBe(false);
    expect(busy.scrollTime).toBe(0);
    expect(new Viewport().followTime(50)).toBe(false);
  });

  test("'center' keeps the playhead centred", () => {
    const v = zoomed("center");
    expect(v.followTime(50)).toBe(true);
    expect(v.scrollTime).toBe(45);
  });

  test("'page' jumps a page only when the playhead reaches the right edge", () => {
    const v = zoomed("page");
    expect(v.followTime(5)).toBe(false);
    expect(v.followTime(9.6)).toBe(true); // > 95 % of the view
    expect(v.scrollTime).toBeCloseTo(9.1, 9);
  });

  test("'anchor' (default) snaps an off-screen playhead to the anchor", () => {
    const v = zoomed("anchor");
    expect(v.followTime(50)).toBe(true);
    expect(v.timeToX(50)).toBeCloseTo(250, 6); // 25 % of 1000 px
  });

  test("'anchor' leaves the view alone while the playhead is left of the anchor", () => {
    const v = zoomed("anchor");
    expect(v.followTime(1)).toBe(false);
    expect(v.scrollTime).toBe(0);
  });

  test("'anchor' glides toward the anchor when the playhead is right of it", () => {
    const v = zoomed("anchor");
    v.followTime(5); // first call: right of the anchor (2.5 s), on screen
    const s1 = v.scrollTime;
    expect(s1).toBeGreaterThan(0);
    expect(s1).toBeLessThan(2.5); // eases, doesn't jump
  });

  test("the anchor position follows followAnchor", () => {
    const v = zoomed("anchor");
    v.followAnchor = 0.5;
    v.followTime(50);
    expect(v.timeToX(50)).toBeCloseTo(500, 6);
  });

  test("near the end, following clamps to the scroll limit", () => {
    const v = zoomed("center");
    v.followTime(99);
    expect(v.scrollTime).toBeCloseTo(90, 9);
  });

  test("a view that already shows everything does not follow", () => {
    const v = vp(1000, 5, { follow: "center" });
    v.setView(0, 1000 / 6); // not fitted, but all 6 s (5 + tail) visible
    expect(v.followTime(3)).toBe(false);
  });
});

describe("zoomComfort", () => {
  test("zooms to comfortPxPerSecond keeping a visible time where it is on screen", () => {
    const v = vp(1000, 99);
    const x = v.timeToX(40); // 400 px in the fitted view
    v.zoomComfort(40);
    expect(v.pxPerSecond).toBe(80);
    expect(v.timeToX(40)).toBeCloseTo(x, 6);
  });

  test("an off-screen time is put at the follow anchor", () => {
    const v = vp(1000, 99);
    v.setView(0, 100); // 0..10 s visible
    v.zoomComfort(60);
    expect(v.pxPerSecond).toBe(80);
    expect(v.timeToX(60)).toBeCloseTo(250, 6);
  });

  test("without a time it keeps the view's center", () => {
    const v = vp(1000, 99);
    v.zoomComfort();
    expect(v.pxPerSecond).toBe(80);
    expect(v.xToTime(500)).toBeCloseTo(50, 6);
  });

  test("short songs (fit is already closer) just fit", () => {
    const v = vp(1000, 4); // fit = 200 px/s > 80
    v.setView(1, 1000);
    v.zoomComfort(2);
    expect(v.pxPerSecond).toBe(200);
    expect(v.scrollTime).toBe(0);
  });

  test("does nothing when already at the comfortable zoom (no scroll to an off-screen time)", () => {
    const v = vp(1000, 99);
    v.setView(5, 80); // 5..17.5 s visible, already comfortable
    let changes = 0;
    v.on("change", () => changes++);
    v.zoomComfort(60);
    v.zoomComfort();
    expect([v.scrollTime, v.pxPerSecond]).toEqual([5, 80]);
    expect(changes).toBe(0);
  });

  test("comfort zoom is clamped by maxPxPerSecond", () => {
    const v = vp(1000, 99, { comfortPxPerSecond: 5000, maxPxPerSecond: 300 });
    v.zoomComfort(50);
    expect(v.pxPerSecond).toBe(300);
  });
});

describe("animated zoom", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("glides over zoomAnimationMs and ends exactly on the target", () => {
    let now = 0;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const v = vp(1000, 99, { zoomAnimationMs: 100 });
    v.zoom(4, 50, true);
    expect(v.animating).toBe(true);
    expect(v.pxPerSecond).toBeCloseTo(10, 9); // not yet moved
    now = 50;
    frames.shift()!(now);
    expect(v.pxPerSecond).toBeGreaterThan(10);
    expect(v.pxPerSecond).toBeLessThan(40);
    // a second press while animating steps from the target, so presses add up
    v.zoom(2, 50, true);
    now = 1000;
    while (frames.length) frames.shift()!(now);
    expect(v.animating).toBe(false);
    expect(v.pxPerSecond).toBeCloseTo(80, 9);
    expect(v.timeToX(50)).toBeCloseTo(500, 6); // anchor kept
    vi.restoreAllMocks();
  });

  test("zoomAnimationMs 0 jumps", () => {
    const v = vp(1000, 99, { zoomAnimationMs: 0 });
    v.zoom(2, undefined, true);
    expect(v.animating).toBe(false);
    expect(v.pxPerSecond).toBeCloseTo(20, 9);
  });

  test("following is paused while an animated zoom runs", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const v = vp(1000, 99, { zoomAnimationMs: 100, follow: "center" });
    v.zoom(4, 50, true);
    expect(v.followTime(80)).toBe(false);
  });
});
