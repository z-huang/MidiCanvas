// @vitest-environment happy-dom
// Level meters: where the track header puts them (meter option), the transport "meter" item, and the meter's
// ballistics (instant rise, fall-off, peak hold, clip mark) driven by the shared per-player loop.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { buildTrackHeader, type TrackHeaderConfig } from "../../src/ui/trackheader";
import { LevelMeter } from "../../src/ui/meter";
import { TransportBar } from "../../src/ui/transport";
import type { Player, Track } from "../../src/core/player";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { lane, setup } from "../player/helpers";

let restore: () => void;
let player: Player;
/** What getLevel reports, per track id ("" = master). */
let levels: Record<string, number[]>;

beforeEach(async () => {
  restore = installAudioGlobals();
  player = setup().player;
  await player.load({ notes: [lane(8, { name: "Piano" })], audio: [{ src: audioBuffer(4), name: "Vox" }], progressiveAudio: false });
  levels = {};
  const real = player.getLevel.bind(player);
  player.getLevel = (id?: string) => (real(id) === null ? null : levels[id ?? ""] ?? [0, 0]);
});
afterEach(() => {
  document.body.replaceChildren();
  restore();
});

const track = (id: string) => player.tracks.find((t) => t.id === id)!;

function header(t: Track, cfg: Partial<TrackHeaderConfig> = {}) {
  const el = document.createElement("div");
  buildTrackHeader(el, t, { player, color: { base: "#123456", light: "#abcdef" }, ...cfg });
  document.body.append(el);
  return el;
}

describe("track header meter option", () => {
  test("no meter by default (and no slot)", () => {
    const el = header(track("audio-0"));
    expect(el.querySelector(".ml-meter")).toBeNull();
    expect(el.querySelector(".ml-meter-slot")).toBeNull();
    expect(el.querySelector(".ml-fader-metered")).toBeNull();
  });

  test('"strip": a vertical stereo meter as the header\'s last part, for audio and MIDI tracks', () => {
    const el = header(track("audio-0"), { meter: "strip" });
    const m = el.lastElementChild as HTMLElement;
    expect(m.classList.contains("ml-meter-strip")).toBe(true);
    expect(m.classList.contains("ml-meter-v")).toBe(true);
    expect(m.querySelectorAll(".ml-meter-ch")).toHaveLength(2);
    expect(header(track("midi-0"), { meter: "strip" }).lastElementChild!.classList.contains("ml-meter-strip")).toBe(true);
  });

  test("a track that can't be metered gets an empty slot of the strip's width, so controls line up", async () => {
    player.hasLevel = (id?: string) => id !== "midi-0";
    const midi = header(track("midi-0"), { meter: "strip" });
    expect(midi.querySelector(".ml-meter")).toBeNull();
    expect(midi.lastElementChild!.className).toBe("ml-meter-slot");
    expect(header(track("midi-0"), { meter: "fader" }).querySelector(".ml-meter-slot")).toBeNull();
  });

  test('the strip stays with showMixer: false; "fader" fills the fader background with a stereo meter, and not without a fader', () => {
    expect(header(track("audio-0"), { meter: "strip", showMixer: false }).querySelector(".ml-meter-strip")).not.toBeNull();
    const el = header(track("audio-0"), { meter: "fader" });
    const m = el.querySelector(".ml-fader > .ml-meter-fader")!;
    expect(m.classList.contains("ml-meter-h")).toBe(true);
    expect(m.querySelectorAll(".ml-meter-ch")).toHaveLength(2);
    expect(el.querySelector(".ml-fader")!.classList.contains("ml-fader-metered")).toBe(true);
    expect(header(track("audio-0")).querySelector(".ml-fader-metered")).toBeNull();
    expect(el.querySelector(".ml-fader > .ml-fader-knob")).not.toBeNull(); // a neutral knob marks the gain
    expect(el.querySelectorAll(".ml-fader-knob")).toHaveLength(1); // one knob, not also the plain fader's one
    expect(el.querySelector(".ml-fader-knobbed")).toBeNull();
    expect(el.querySelector(".ml-fader")!.firstElementChild).toBe(m); // under the gain handle and the label
    expect(el.querySelector(".ml-meter-strip")).toBeNull();
    expect(header(track("audio-0"), { meter: "fader", showMixer: false }).querySelector(".ml-meter")).toBeNull();
    expect(header(track("audio-0"), { meter: false }).querySelector(".ml-meter")).toBeNull();
  });
});

describe("transport meter item", () => {
  test('"meter" adds a horizontal stereo master meter', () => {
    const bar = new TransportBar({ player, items: ["play", "meter"] });
    const m = bar.el.querySelector(".ml-meter-master")!;
    expect(m.classList.contains("ml-meter-h")).toBe(true);
    expect(m.querySelectorAll(".ml-meter-ch")).toHaveLength(2);
    bar.destroy();
  });
});

/** Fill height (%) of a vertical meter's channel, from its clip-path. */
const fill = (m: LevelMeter, ch = 0) => 100 - parseFloat((m.el.querySelectorAll<HTMLElement>(".ml-meter-fill")[ch].style.clipPath.match(/inset\(([\d.]+)%/) ?? [])[1]);
const holdAt = (m: LevelMeter, ch = 0) => parseFloat(m.el.querySelectorAll<HTMLElement>(".ml-meter-hold")[ch].style.bottom);
const clipped = (m: LevelMeter) => m.el.querySelector(".ml-meter-clip")!.classList.contains("ml-on");

describe("LevelMeter ballistics", () => {
  function meter(trackId?: string) {
    const m = new LevelMeter({ player, trackId });
    document.body.append(m.el);
    return m;
  }

  test("rises at once while playing, on the scale (linear -60…+6 dB)", async () => {
    const m = meter("audio-0");
    expect(fill(m)).toBe(0);
    levels["audio-0"] = [0.5, 0.001];
    await player.play();
    await advance(0.05);
    expect(fill(m, 0)).toBeCloseTo(((20 * Math.log10(0.5) + 60) / 66) * 100, 0);
    expect(fill(m, 1)).toBe(0); // -60 dB: the floor
  });

  test("after the signal stops, the bar falls (~26 dB/s) while the hold line waits a second, then both reach the floor and the loop stops", async () => {
    const m = meter("audio-0");
    levels["audio-0"] = [1 / 2, 1 / 2];
    await player.play();
    await advance(0.05);
    const top = fill(m);
    levels["audio-0"] = [0, 0];
    await advance(0.5);
    expect(fill(m)).toBeCloseTo(top - (13 / 66) * 100, -1);
    expect(holdAt(m)).toBeCloseTo(top, 0);
    player.pause();
    await advance(4);
    expect(fill(m)).toBe(0);
    expect(m.el.querySelector<HTMLElement>(".ml-meter-hold")!.style.opacity).toBe("0");
    // nothing moving and not playing: no more reads
    let reads = 0;
    const get = player.getLevel;
    player.getLevel = (id?: string) => (reads++, get(id));
    await advance(1);
    expect(reads).toBe(0);
  });

  // Animation frames stop while the window is in the background. Coming back, the bars must not resume falling at
  // the normal speed (a 0.1 s cap on the step kept them falling for seconds after the music stopped), nor jump to the
  // floor on the first frame (the browser first shows the stale frame, so a jump flashes): they fall fast to it.
  test("frames paused for 5 s (window in the background): the bars fall fast to the floor, without a jump", async () => {
    const m = meter("audio-0");
    levels["audio-0"] = [1 / 2, 1 / 2];
    await player.play();
    await advance(0.05);
    player.pause();
    levels["audio-0"] = [0, 0];
    const queued: FrameRequestCallback[] = [];
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (cb) => (queued.push(cb), 0);
    await advance(0.05); // the pending frame runs, then the next one is held
    const before = fill(m);
    expect(before).toBeGreaterThan(0);
    await advance(5);
    globalThis.requestAnimationFrame = raf;
    queued.splice(0).forEach((cb) => cb(performance.now()));
    expect(fill(m)).toBeCloseTo(before, 5); // first frame back: no jump
    await advance(0.05);
    const mid = fill(m);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(before - 15); // falling fast
    await advance(0.15);
    expect(fill(m)).toBe(0);
    expect(m.el.querySelector<HTMLElement>(".ml-meter-hold")!.style.opacity).toBe("0");
  });

  // Root fix for the flash on coming back: the window loses focus before it is covered, while the page still draws,
  // so the last frame before frames stop already shows the meters at rest.
  test("page loses focus while paused: the meters settle at once (bars, hold line, clip mark) and the loop stops", async () => {
    const m = meter("audio-0");
    levels["audio-0"] = [1, 1]; // 0 dBFS: lights the clip mark
    await player.play();
    await advance(0.05);
    player.pause();
    levels["audio-0"] = [0, 0];
    await advance(0.05);
    expect(fill(m)).toBeGreaterThan(0);
    window.dispatchEvent(new Event("blur"));
    expect(fill(m)).toBe(0);
    expect(m.el.querySelector<HTMLElement>(".ml-meter-hold")!.style.opacity).toBe("0");
    expect(m.el.querySelector(".ml-meter-clip")!.classList.contains("ml-on")).toBe(false);
    let reads = 0;
    const get = player.getLevel;
    player.getLevel = (id?: string) => (reads++, get(id));
    await advance(0.5);
    expect(reads).toBe(0);
  });

  test("page loses focus while playing: the meters keep going", async () => {
    const m = meter("audio-0");
    levels["audio-0"] = [1 / 2, 1 / 2];
    await player.play();
    await advance(0.05);
    const top = fill(m);
    window.dispatchEvent(new Event("blur"));
    expect(fill(m)).toBe(top);
    await advance(0.05);
    expect(fill(m)).toBeCloseTo(top, 5);
  });

  test("a sample at or over 0 dBFS lights the clip mark for 2 s; clicking it clears it", async () => {
    const m = meter();
    levels[""] = [0.2, 1.05];
    await player.play();
    await advance(0.05);
    expect(clipped(m)).toBe(true);
    levels[""] = [0.2, 0.2];
    await advance(1.5);
    expect(clipped(m)).toBe(true);
    await advance(1);
    expect(clipped(m)).toBe(false);
    levels[""] = [1, 1];
    await advance(0.05);
    (m.el.querySelector(".ml-meter-clip") as HTMLElement).click();
    expect(clipped(m)).toBe(false);
  });

  test("a meter removed from the document leaves the loop (rebuilt headers don't leak)", async () => {
    const m = meter("audio-0");
    await player.play();
    await advance(0.05);
    let reads = 0;
    const get = player.getLevel;
    player.getLevel = (id?: string) => (reads++, get(id));
    m.el.remove();
    await advance(0.05);
    const after = reads;
    await advance(0.5);
    expect(reads).toBe(after);
  });
});
