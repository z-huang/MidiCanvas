// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_TRANSPORT_ITEMS, TransportBar, type TransportOptions } from "../../src/ui/transport";
import { Viewport } from "../../src/ui/viewport";
import { Player } from "../../src/core/player";
import { loadedPlayer, twoLaneSong } from "./dom";

let player: Player;
let bars: TransportBar[] = [];
beforeEach(async () => {
  player = await loadedPlayer(twoLaneSong(), { bpm: 120, title: "Song" });
});
afterEach(() => {
  bars.forEach((b) => b.destroy());
  bars = [];
  vi.restoreAllMocks();
});

function bar(opts: Partial<TransportOptions> = {}): TransportBar {
  const b = new TransportBar({ player, ...opts });
  document.body.append(b.el);
  bars.push(b);
  return b;
}
const fittedViewport = () => {
  const vp = new Viewport({ zoomAnimationMs: 0 });
  vp.reportWidth({}, 1000);
  vp.setDuration(99);
  return vp;
};
const button = (b: TransportBar, title: RegExp) => [...b.el.querySelectorAll("button")].find((x) => title.test(x.title))!;
const emit = (p: Player, ev: string, payload: unknown) => (p as unknown as { emit: (e: string, x: unknown) => void }).emit(ev, payload);

describe("items", () => {
  test("default items: play, stop, time, position, title, status, follow, fit, zoomComfort", () => {
    expect(DEFAULT_TRANSPORT_ITEMS).toEqual(["play", "stop", "time", "position", "title", "status", "follow", "fit", "zoomComfort"]);
    const b = bar({ viewport: fittedViewport() });
    expect([...b.el.querySelectorAll<HTMLButtonElement>("button:not(.mc-more)")].map((x) => x.title)).toEqual([
      "Play / pause (space)",
      "Stop",
      "Follow playhead",
      "Zoom to fit (0)",
      "Zoom to a readable scale (1)",
    ]);
    expect(b.el.querySelectorAll(".mc-time")).toHaveLength(2);
    expect(b.el.querySelector(".mc-title")!.textContent).toBe("Song");
    expect(b.el.querySelector(".mc-status")).not.toBeNull();
  });

  test("viewport items are left out without a viewport", () => {
    const b = bar({ items: ["play", "follow", "zoomIn", "zoomOut", "fit", "zoomComfort"] });
    expect(b.el.querySelectorAll("button:not(.mc-more)")).toHaveLength(1);
  });

  test("custom order, spacer and user elements", () => {
    const mine = document.createElement("em");
    const b = bar({ items: ["time", "spacer", mine, "rewind"], className: "x" });
    expect([...b.el.children].map((c) => c.tagName + "." + c.className)).toEqual(["SPAN.mc-time", "DIV.mc-spacer", "EM.", "BUTTON.mc-btn ", "BUTTON.mc-btn mc-more"]);
    expect(b.el.classList.contains("x")).toBe(true);
  });

  test("sidebar item needs the sidebar option", () => {
    expect(bar({ items: ["sidebar"] }).el.querySelector("button:not(.mc-more)")).toBeNull();
    let visible = true;
    const toggle = vi.fn(() => (visible = !visible));
    const b = bar({ items: ["sidebar"], sidebar: { visible: () => visible, toggle } });
    const btn = b.el.querySelector("button")!;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("mc-on")).toBe(false);
  });

  test("buttons are type=button with an aria-label", () => {
    for (const btn of bar({ viewport: fittedViewport() }).el.querySelectorAll("button")) {
      expect(btn.type).toBe("button");
      expect(btn.getAttribute("aria-label")).toBe(btn.title);
    }
  });
});

// The corner transport used to cut its last buttons off (scrolling sideways, no scrollbar): a half-visible icon
// that keyboard focus still landed on. Buttons that don't fit now move into a "⋯" menu, rightmost first.
describe("overflow menu", () => {
  /** Fake layout: every visible child is 40 px wide; the bar is `width` px. */
  const sized = (b: TransportBar, width: number) => {
    Object.defineProperty(b.el, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(b.el, "scrollWidth", { configurable: true, get: () => [...b.el.children].filter((c) => (c as HTMLElement).style.display !== "none").length * 40 });
    b.fit();
  };
  const visibleTitles = (b: TransportBar) => [...b.el.querySelectorAll<HTMLButtonElement>("button")].filter((x) => x.style.display !== "none").map((x) => x.title);

  test("everything fits: no ⋯ button", () => {
    const b = bar({ viewport: fittedViewport(), items: ["play", "stop", "fit", "zoomComfort"] });
    sized(b, 400);
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "Zoom to fit (0)", "Zoom to a readable scale (1)"]);
    expect(b.overflowed).toEqual([]);
  });

  test("too narrow: the rightmost buttons move into ⋯; play and stop stay; widening brings them back", () => {
    const b = bar({ viewport: fittedViewport(), items: ["play", "stop", "follow", "fit", "zoomComfort"] });
    sized(b, 160); // 4 slots: play, stop, follow, ⋯
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "Follow playhead", "More"]);
    expect(b.overflowed.map((x) => x.title)).toEqual(["Zoom to fit (0)", "Zoom to a readable scale (1)"]);
    sized(b, 80); // play and stop are never collapsed
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "More"]);
    sized(b, 400);
    expect(b.overflowed).toEqual([]);
    expect(visibleTitles(b)).not.toContain("More");
  });

  test("the ⋯ menu runs the hidden buttons, shows toggle state, and lists download formats", () => {
    const vp = fittedViewport();
    const b = bar({ viewport: vp, items: ["play", "stop", "follow", "fit", "download"] });
    sized(b, 120);
    const fit = vi.spyOn(vp, "fit");
    button(b, /^More$/).click();
    const menu = document.querySelector(".mc-menu")!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button")];
    expect(items.map((x) => x.textContent)).toEqual(["Follow playhead✓", "Zoom to fit (0)", "Download WAV", "Download MP3", "Download Opus", "Download MIDI"]);
    expect(items[0].getAttribute("role")).toBe("menuitemcheckbox");
    items[1].click();
    expect(fit).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".mc-menu")).toBeNull();
  });
});

describe("buttons call the player / viewport", () => {
  test("play toggles, stop stops, rewind seeks to 0", () => {
    const toggle = vi.spyOn(player, "toggle").mockImplementation(() => undefined);
    const stop = vi.spyOn(player, "stop").mockImplementation(() => {});
    const seek = vi.spyOn(player, "seek").mockImplementation(() => {});
    const b = bar({ items: ["play", "stop", "rewind"] });
    button(b, /^Play/).click();
    button(b, /^Stop/).click();
    button(b, /^Back to start/).click();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(0);
  });

  test("button clicks don't bubble (the widget's own click handlers stay out of it)", () => {
    vi.spyOn(player, "stop").mockImplementation(() => {});
    const b = bar({ items: ["stop"] });
    const outer = vi.fn();
    b.el.addEventListener("click", outer);
    button(b, /^Stop/).click();
    expect(outer).not.toHaveBeenCalled();
  });

  test("zoom in / out by 1.5×, fit, readable zoom around the playhead", () => {
    const vp = fittedViewport();
    const b = bar({ viewport: vp, items: ["zoomIn", "zoomOut", "fit", "zoomComfort"] });
    button(b, /^Zoom in/).click();
    expect(vp.pxPerSecond).toBeCloseTo(15, 9);
    button(b, /^Zoom out/).click();
    expect(vp.pxPerSecond).toBeCloseTo(10, 9);
    button(b, /^Zoom in/).click();
    button(b, /^Zoom to fit/).click();
    expect(vp.pxPerSecond).toBeCloseTo(10, 9);
    expect(vp.scrollTime).toBe(0);
    player.seek(3);
    button(b, /readable/).click();
    expect(vp.pxPerSecond).toBe(80);
    expect(vp.timeToX(3)).toBeCloseTo(30, 6); // the playhead stays where it was on screen
  });

  test("follow toggles off and back to the previous mode", () => {
    const vp = fittedViewport();
    vp.follow = "center";
    const b = bar({ viewport: vp, items: ["follow"] });
    const btn = button(b, /Follow/);
    expect(btn.classList.contains("mc-on")).toBe(true);
    btn.click();
    expect(vp.follow).toBe("off");
    expect(btn.classList.contains("mc-on")).toBe(false);
    btn.click();
    expect(vp.follow).toBe("center");
  });

  test("loop and metronome toggle and show their state", () => {
    const b = bar({ items: ["loop", "metronome"] });
    const loop = button(b, /^Loop/), metro = button(b, /^Metronome/);
    loop.click();
    expect(player.loop).toBe(true);
    expect(loop.classList.contains("mc-on")).toBe(true);
    metro.click();
    expect(player.metronome.enabled).toBe(true);
    expect(metro.getAttribute("aria-pressed")).toBe("true");
    expect(metro.style.opacity).toBe(""); // the song has a tempo: there are clicks
  });

  test("the play icon follows play / pause events", () => {
    const b = bar({ items: ["play"] });
    const btn = button(b, /^Play/);
    const paused = btn.innerHTML;
    vi.spyOn(player, "playing", "get").mockReturnValue(true);
    emit(player, "play", undefined);
    expect(btn.innerHTML).not.toBe(paused);
  });
});

describe("time, position, tempo (2d68a6d)", () => {
  test("time shows current / total; position bar.beat follows timeupdate", () => {
    const b = bar({ items: ["time", "position"] });
    const [time, pos] = b.el.querySelectorAll<HTMLElement>(".mc-time");
    expect(time.textContent).toBe("0:00.0 / 0:04.0");
    expect(pos.textContent).toBe("1.1");
    emit(player, "timeupdate", { time: 2.6 });
    expect(time.textContent).toBe("0:02.6 / 0:04.0");
    expect(pos.textContent).toBe("2.2");
  });

  test("tempo shows the rounded BPM and hides without tempo data", async () => {
    const b = bar({ items: ["tempo"] });
    const tempo = b.el.querySelector<HTMLElement>(".mc-tempo")!;
    expect(tempo.textContent).toBe("120 BPM");
    expect(tempo.style.display).toBe("");
    const noTempo = await loadedPlayer(twoLaneSong()); // no bpm: no MIDI tempo
    const b2 = new TransportBar({ player: noTempo, items: ["tempo", "position"] });
    bars.push(b2);
    expect(b2.el.querySelector<HTMLElement>(".mc-tempo")!.style.display).toBe("none");
    expect(b2.el.querySelector<HTMLElement>(".mc-time:not(.mc-tempo)")!.style.display).toBe("none");
  });

  test("tempoSource 'beats' reads the beat grid; setting undefined follows the player again", async () => {
    await player.load({ notes: twoLaneSong(), bpm: 120, beatGrid: { beats: [0, 0.6, 1.2, 1.8, 2.4] } });
    const b = bar({ items: ["tempo"], tempoSource: "beats" });
    const tempo = b.el.querySelector<HTMLElement>(".mc-tempo")!;
    expect(tempo.textContent).toBe("100 BPM");
    b.tempoSource = "midi";
    expect(tempo.textContent).toBe("120 BPM");
    b.tempoSource = undefined;
    expect(b.tempoSource).toBe(player.beatSource);
  });

  test("title option overrides the player title", () => {
    expect(bar({ items: ["title"], title: "Mine" }).el.querySelector(".mc-title")!.textContent).toBe("Mine");
  });
});

describe("status", () => {
  test("errors show in the status item with mc-error; engine loading messages too", () => {
    const b = bar({ items: ["status"] });
    const status = b.el.querySelector(".mc-status")!;
    emit(player, "error", { error: new Error("boom") });
    expect(status.textContent).toBe("boom");
    expect(status.classList.contains("mc-error")).toBe(true);
    emit(player, "status", { status: "loading", message: "Loading synth…" });
    expect(status.textContent).toBe("Loading synth…");
    expect(status.classList.contains("mc-error")).toBe(false);
    emit(player, "status", { status: "ready" });
    expect(status.textContent).toBe("");
  });

  test("an engine error status shows as an error, without the [midicanvas] prefix", () => {
    const b = bar({ items: ["status"] });
    const status = b.el.querySelector(".mc-status")!;
    emit(player, "status", { status: "error", message: "[midicanvas] MIDI playback needs HTTPS or localhost" });
    expect(status.textContent).toBe("MIDI playback needs HTTPS or localhost");
    expect(status.classList.contains("mc-error")).toBe(true);
    emit(player, "error", { error: new Error("[midicanvas] MIDI playback needs HTTPS or localhost") });
    expect(status.textContent).toBe("MIDI playback needs HTTPS or localhost");
  });
});

describe("download item (d1fccf1)", () => {
  test("one format: a direct button that hands the file to onExport", async () => {
    const onExport = vi.fn();
    const b = bar({ items: ["download"], download: { formats: ["midi"], fileName: "take.wav", onExport } });
    const btn = button(b, /^Download MIDI$/);
    expect(btn.hasAttribute("aria-haspopup")).toBe(false);
    btn.click();
    await vi.waitFor(() => expect(onExport).toHaveBeenCalled());
    const [blob, name, format] = onExport.mock.calls[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(name).toBe("take.mid");
    expect(format).toBe("midi");
    expect(btn.title).toBe("Download MIDI"); // progress text restored
  });

  test("several formats: a menu, with MIDI disabled when there is no song", async () => {
    const empty = new Player({ mediaSession: false });
    const b = new TransportBar({ player: empty, items: ["download"] });
    document.body.append(b.el);
    bars.push(b);
    const btn = button(b, /^Download…$/);
    expect(btn.getAttribute("aria-haspopup")).toBe("menu");
    btn.click();
    const menu = document.querySelector(".mc-menu")!;
    expect([...menu.querySelectorAll("button")].map((x) => [x.textContent, x.disabled])).toEqual([
      ["WAV", true],
      ["MP3", true],
      ["Opus", true],
      ["MIDI", true],
    ]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".mc-menu")).toBeNull();
  });

  test("the menu closes on a second click and on destroy", () => {
    const b = bar({ items: ["download"] });
    const btn = button(b, /^Download…$/);
    btn.click();
    expect(document.querySelectorAll(".mc-menu")).toHaveLength(1);
    expect(btn.classList.contains("mc-on")).toBe(true);
    btn.click();
    expect(document.querySelector(".mc-menu")).toBeNull();
    btn.click();
    b.destroy();
    expect(document.querySelector(".mc-menu")).toBeNull();
  });

  test("a function fileName gets the format", async () => {
    const onExport = vi.fn();
    const b = bar({ items: ["download"], download: { formats: ["midi"], fileName: (f) => `x-${f}`, onExport } });
    await b.download("midi");
    expect(onExport.mock.calls[0][1]).toBe("x-midi.mid");
    b.downloadFileName = "renamed";
    await b.download("midi");
    expect(onExport.mock.calls[1][1]).toBe("renamed.mid");
  });

  test("export errors show in the status item (without the [midicanvas] prefix)", async () => {
    const b = bar({ items: ["status", "download"], download: { formats: ["midi"], onExport: () => { throw new Error("[midicanvas] disk full"); } } });
    await b.download("midi");
    const status = b.el.querySelector(".mc-status")!;
    expect(status.textContent).toBe("disk full");
    expect(status.classList.contains("mc-error")).toBe(true);
    expect(b.el.querySelector(".mc-busy")).toBeNull();
  });
});

describe("destroy", () => {
  test("removes the element and stops listening to the player", () => {
    const b = bar({ items: ["time", "status"] });
    const time = b.el.querySelector(".mc-time")!;
    b.destroy();
    expect(b.el.isConnected).toBe(false);
    emit(player, "timeupdate", { time: 3 });
    emit(player, "error", { error: "x" });
    expect(time.textContent).toBe("0:00.0 / 0:04.0");
    expect(b.el.querySelector(".mc-status")!.textContent).toBe("");
  });
});
