// @vitest-environment happy-dom
// AudioEngine clock watchdog (repairClock): Chromium renders a context with an AudioWorklet at 0.5x after a page
// freeze / resume or a back-forward cache restore (issues.chromium.org/issues/575891839); the engine re-attaches the
// output device on those page events, and when the clock runs slow for 2 s.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createTestEngine, FakeAudioContext, installAudioGlobals } from "../support/fake-audio";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

describe("clock watchdog (repairClock)", () => {
  /** A context whose clock renders at `speed` x real time until its output device is re-attached (Chromium, after a device change). */
  class StalledContext extends FakeAudioContext {
    speed = 0.5;
    sinkId: string | { type: "none" } = "";
    sinkCalls: (string | { type: "none" })[] = [];
    private t = 0;
    private at = Date.now();
    get currentTime(): number {
      const now = Date.now();
      if (this.state === "running") this.t += ((now - this.at) / 1000) * this.speed;
      this.at = now;
      return this.t;
    }
    /** Chromium after a back-forward cache restore: detaching the output leaves the context suspended. */
    suspendOnDetach = false;
    setSinkId(id: string | { type: "none" }) {
      this.sinkCalls.push(id);
      if (this.suspendOnDetach && typeof id !== "string") void this.suspend();
      this.sinkId = id;
      this.speed = 1;
      return Promise.resolve();
    }
  }

  beforeEach(() => void vi.spyOn(performance, "now").mockImplementation(() => Date.now()));
  afterEach(() => vi.restoreAllMocks());

  test("a context stuck at 0.5x real time gets its output device re-attached, then runs at full speed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = new StalledContext();
    const { engine } = createTestEngine({ ctx });
    await engine.initAudio();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.sinkCalls).toEqual([]); // one slow second is not enough
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.sinkCalls).toEqual([{ type: "none" }, ""]); // detached, then back on the default device
    const t0 = ctx.currentTime;
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctx.currentTime - t0).toBeCloseTo(5, 3);
    expect(ctx.sinkCalls).toHaveLength(2);
    engine.destroy();
  });

  test("Chromium bug 575891839: re-attaches at once when the page resumes from a freeze or the back-forward cache", async () => {
    const ctx = new StalledContext();
    ctx.speed = 1;
    const { engine } = createTestEngine({ ctx });
    await engine.initAudio();
    document.dispatchEvent(new Event("resume"));
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sinkCalls).toEqual([{ type: "none" }, ""]);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false })); // a normal load: nothing to fix
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sinkCalls).toHaveLength(2);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sinkCalls).toHaveLength(4);
    engine.destroy();
    document.dispatchEvent(new Event("resume")); // listeners removed
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sinkCalls).toHaveLength(4);
  });

  test("a context that Chromium suspends during the repair is resumed, and the owner is not told it paused", async () => {
    const ctx = new StalledContext();
    ctx.speed = 1;
    ctx.suspendOnDetach = true;
    const { engine } = createTestEngine({ ctx });
    await engine.initAudio();
    const states: string[] = [];
    engine.acquire({ releaseEngine: () => {}, contextStateChanged: (s) => void states.push(s) });
    document.dispatchEvent(new Event("resume"));
    await vi.advanceTimersByTimeAsync(10);
    expect(ctx.state).toBe("running");
    expect(ctx.resumeCalls).toBe(1);
    expect(states).toEqual([]); // a Player would otherwise pause as if the OS had interrupted it
    engine.destroy();
  });

  test("leaves a healthy, a suspended, and an opted-out context alone; gives up after 3 tries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const healthy = new StalledContext();
    healthy.speed = 1;
    const a = createTestEngine({ ctx: healthy });
    await a.engine.initAudio();
    const suspended = new StalledContext({ state: "suspended" });
    const b = createTestEngine({ ctx: suspended });
    await b.engine.initAudio();
    await suspended.suspend(); // initAudio resumed it
    const optedOut = new StalledContext();
    const c = createTestEngine({ ctx: optedOut, repairClock: false });
    await c.engine.initAudio();
    // the repair doesn't help (e.g. the synth really is too slow): 3 tries, then no more dropouts
    const hopeless = new StalledContext();
    hopeless.setSinkId = (id) => (hopeless.sinkCalls.push(id), Promise.resolve());
    const d = createTestEngine({ ctx: hopeless });
    await d.engine.initAudio();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(healthy.sinkCalls).toEqual([]);
    expect(suspended.sinkCalls).toEqual([]);
    expect(optedOut.sinkCalls).toEqual([]);
    expect(hopeless.sinkCalls).toHaveLength(6);
    expect(warn).toHaveBeenCalledTimes(3);
    for (const e of [a, b, c, d]) e.engine.destroy();
  });
});
