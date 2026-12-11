// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createMidiCanvas, MidiCanvas, type MidiCanvasOptions } from "../../src/ui/midicanvas";
import { Viewport } from "../../src/ui/viewport";
import { lightTheme } from "../../src/ui/theme";
import { frame, installFakeLayout, key, loadedPlayer, pointer, setSize, twoLaneSong } from "./dom";

let restore: () => void;
beforeAll(() => {
  restore = installFakeLayout();
  HTMLElement.prototype.setPointerCapture ??= () => {};
});
afterAll(() => restore());

let widgets: MidiCanvas[] = [];
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error");
});
afterEach(() => {
  widgets.forEach((w) => w.destroy());
  widgets = [];
  document.body.replaceChildren();
  expect(errors).not.toHaveBeenCalled(); // listener errors are only logged by the emitter
  vi.restoreAllMocks();
});

/** Create a widget with the two-lane song, sized 1000 px wide, and wait for it to render. */
async function widget(opts: MidiCanvasOptions = {}): Promise<MidiCanvas> {
  const host = document.createElement("div");
  document.body.append(host);
  const mc = createMidiCanvas(host, { notes: twoLaneSong(), bpm: 120, title: "Song", mediaSession: false, zoomAnimationMs: 0, ...opts });
  widgets.push(mc);
  await mc.ready;
  await frame();
  for (const v of [mc.arrangement, mc.pianoRoll, mc.falling]) {
    if (!v) continue;
    setSize(v.root, 1000);
    v.relayout();
  }
  await frame();
  return mc;
}
const buttons = (mc: MidiCanvas) => [...(mc.transport?.el.querySelectorAll<HTMLButtonElement>("button:not(.mc-more)") ?? [])].map((b) => b.title);

// In a plain "tracks" layout a click only highlighted the row, which looked like it should do something.
describe("track selection default", () => {
  const clickHeader = (mc: MidiCanvas, id: string) =>
    mc.arrangement!.rowElement(id)!.querySelector(".mc-header")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

  test("'tracks': clicking a header doesn't select (nothing uses the selection)", async () => {
    const mc = await widget({ layout: "tracks" });
    clickHeader(mc, "midi-0");
    expect(mc.arrangement!.selectedTrack).toBeNull();
    expect(mc.arrangement!.rowElement("midi-0")!.classList.contains("mc-selected")).toBe(false);
  });

  test("'tracks' with onTrackSelect or selectable: true selects; 'tracks+pianoroll' always does", async () => {
    const seen: (string | undefined)[] = [];
    const a = await widget({ layout: "tracks", tracks: { onTrackSelect: (t) => seen.push(t?.id) } });
    clickHeader(a, "midi-1");
    expect(seen).toEqual(["midi-1"]);
    const b = await widget({ layout: "tracks", tracks: { selectable: true } });
    clickHeader(b, "midi-1");
    expect(b.arrangement!.selectedTrack?.id).toBe("midi-1");
    const c = await widget({ layout: "tracks+pianoroll" });
    clickHeader(c, "midi-1");
    expect(c.arrangement!.selectedTrack?.id).toBe("midi-1");
  });
});

describe("layouts", () => {
  test("tracks (default): arrangement only, transport in the corner", async () => {
    const mc = await widget();
    expect(mc).toBeInstanceOf(MidiCanvas);
    expect(mc.arrangement).not.toBeNull();
    expect(mc.pianoRoll).toBeNull();
    expect(mc.falling).toBeNull();
    expect(mc.root.querySelector(".mc-corner .mc-transport")).toBe(mc.transport!.el);
    expect(buttons(mc)).toEqual(["Play / pause (space)", "Stop", "Zoom to fit (0)", "Zoom to a readable scale (1)"]);
    expect(mc.root.querySelector(".mc-arr .mc-row")).not.toBeNull();
  });

  test("pianoroll: piano roll only, DEFAULT_TRANSPORT_ITEMS in a row of its own, no sidebar by default", async () => {
    const mc = await widget({ layout: "pianoroll" });
    expect(mc.arrangement).toBeNull();
    expect(mc.pianoRoll).not.toBeNull();
    expect(buttons(mc)).toEqual(["Play / pause (space)", "Stop", "Follow playhead", "Zoom to fit (0)", "Zoom to a readable scale (1)"]);
    expect(mc.transport!.el.parentElement!.classList.contains("mc-section")).toBe(true);
    expect(mc.sidebarVisible).toBe(false);
    expect(mc.root.querySelector<HTMLElement>(".mc-pr-body")!.style.height).toBe("380px");
  });

  test("tracks+pianoroll: both views, detail bar, roll height 320, first MIDI track selected", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    expect(mc.arrangement).not.toBeNull();
    expect(mc.pianoRoll).not.toBeNull();
    expect(mc.root.querySelector(".mc-pr-bar")).not.toBeNull();
    expect(mc.root.querySelector<HTMLElement>(".mc-pr-body")!.style.height).toBe("320px");
    expect(mc.arrangement!.selectedTrack?.id).toBe("midi-0");
    expect(mc.pianoRoll!.focusTrackId).toBe("midi-0");
    expect(mc.viewport).toBe(mc.arrangement!.viewport);
    expect(mc.viewport).toBe(mc.pianoRoll!.viewport);
  });

  // 60262fa: detailBar: false hides the Selected / All tracks bar; the roll still follows the selection.
  test("tracks+pianoroll with detailBar: false", async () => {
    const mc = await widget({ layout: "tracks+pianoroll", detailBar: false });
    expect(mc.root.querySelector(".mc-pr-bar")).toBeNull();
    mc.arrangement!.select("midi-1");
    expect(mc.pianoRoll!.focusTrackId).toBe("midi-1");
  });

  test("falling: falling-notes view only; viewport items are dropped even when listed", async () => {
    const mc = await widget({ layout: "falling", transport: ["play", "fit", "zoomIn", "follow", "sidebar", "loop"] });
    expect(mc.falling).not.toBeNull();
    expect(mc.arrangement).toBeNull();
    expect(mc.pianoRoll).toBeNull();
    expect(buttons(mc)).toEqual(["Play / pause (space)", "Loop"]);
    const def = await widget({ layout: "falling" });
    expect(def.transport!.el.querySelectorAll(".mc-time")).toHaveLength(2); // time + position
    expect(def.transport!.el.querySelector(".mc-title")).not.toBeNull();
  });

  test("transport: false / custom items / position top", async () => {
    expect((await widget({ transport: false })).transport).toBeNull();
    const top = await widget({ transport: { items: ["play", "tempo"], position: "top" } });
    expect(top.root.querySelector(".mc-corner .mc-transport")).toBeNull();
    expect(top.transport!.el.querySelector(".mc-tempo")!.textContent).toBe("120 BPM");
    // the corner shows the song title when the transport isn't there
    expect(top.root.querySelector(".mc-corner .mc-title")!.textContent).toBe("Song");
  });

  test("the transport leaves the corner when the ruler row is hidden", async () => {
    const mc = await widget({ showRuler: false });
    expect(mc.root.querySelector(".mc-corner .mc-transport")).toBeNull();
    expect(mc.transport!.el.isConnected).toBe(true);
    mc.setShowRuler(true);
    expect(mc.root.querySelector(".mc-corner .mc-transport")).toBe(mc.transport!.el);
  });

  test("tracks.corner is shown when the transport is not in the corner", async () => {
    const corner = document.createElement("b");
    corner.textContent = "mine";
    const mc = await widget({ transport: false, tracks: { corner } });
    expect(mc.root.querySelector(".mc-corner b")).toBe(corner);
  });
});

describe("detail roll (tracks+pianoroll)", () => {
  test("follows the selection; Selected / All tracks switch and crumb", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    const crumb = mc.root.querySelector(".mc-crumb")!;
    const seg = [...mc.root.querySelectorAll<HTMLButtonElement>(".mc-seg button")];
    expect(crumb.textContent).toBe("Song/Piano");
    expect(seg.map((b) => b.classList.contains("mc-on"))).toEqual([true, false]);
    mc.arrangement!.select("midi-1");
    expect(crumb.textContent).toBe("Song/Drums");
    // a selected drum lane gets every key labelled with drum names
    expect(mc.root.querySelector(".mc-pr .mc-legend")).not.toBeNull();
    seg[1].click();
    expect(crumb.textContent).toBe("Song/All tracks");
    expect(seg.map((b) => b.classList.contains("mc-on"))).toEqual([false, true]);
    const legend = mc.root.querySelector<HTMLElement>(".mc-pr .mc-legend")!;
    expect(legend.style.display).toBe(""); // all tracks: legend with both
    mc.setDetailMode("selected");
    expect(legend.style.display).toBe("none");
  });

  test("detailMode 'all' initially", async () => {
    const mc = await widget({ layout: "tracks+pianoroll", detailMode: "all" });
    expect(mc.root.querySelector(".mc-crumb")!.textContent).toBe("Song/All tracks");
  });
});

describe("keyboard shortcuts", () => {
  test("M / S mute / solo the selected arrangement track; alt+S solos exclusively (2c5700f)", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    const p = mc.player;
    mc.arrangement!.select("midi-1");
    expect(key(mc.root, { code: "KeyM", key: "m" }).defaultPrevented).toBe(true);
    expect(p.getMixer("midi-1").muted).toBe(true);
    key(mc.root, { code: "KeyM", key: "m" });
    expect(p.getMixer("midi-1").muted).toBe(false);
    p.setSolo("midi-0", true);
    key(mc.root, { code: "KeyS", key: "ß", altKey: true }); // alt+S types ß on macOS: matched by code
    expect([p.getMixer("midi-0").solo, p.getMixer("midi-1").solo]).toEqual([false, true]);
    key(mc.root, { code: "KeyS", key: "ß", altKey: true });
    expect([p.getMixer("midi-0").solo, p.getMixer("midi-1").solo]).toEqual([false, false]);
    key(mc.root, { code: "KeyS", key: "s" });
    expect(p.getMixer("midi-1").solo).toBe(true);
  });

  test("M / S without a selection, or with ctrl / ⌘, do nothing", async () => {
    const mc = await widget();
    const ev = key(mc.root, { code: "KeyM", key: "m" });
    expect(ev.defaultPrevented).toBe(false);
    mc.arrangement!.select("midi-0");
    key(mc.root, { code: "KeyM", key: "m", metaKey: true });
    key(mc.root, { code: "KeyS", key: "s", ctrlKey: true });
    expect(mc.player.getMixer("midi-0")).toMatchObject({ muted: false, solo: false });
  });

  test("in the pianoroll layout, M / S act on the sidebar's focused track", async () => {
    const mc = await widget({ layout: "pianoroll", sidebar: true });
    key(mc.root, { code: "KeyM", key: "m" });
    expect(mc.player.getMixer("midi-0").muted).toBe(false);
    mc.pianoRoll!.update({ focusTrackId: "midi-0" });
    key(mc.root, { code: "KeyM", key: "m" });
    expect(mc.player.getMixer("midi-0").muted).toBe(true);
  });

  test("space, Home, ← / →", async () => {
    const mc = await widget();
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    expect(key(mc.root, { key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    key(mc.root, { key: "ArrowRight" });
    expect(mc.player.currentTime).toBe(2);
    key(mc.root, { key: "ArrowRight" });
    key(mc.root, { key: "ArrowRight" });
    expect(mc.player.currentTime).toBe(4); // clamped to the song
    key(mc.root, { key: "ArrowLeft" });
    expect(mc.player.currentTime).toBe(2);
    key(mc.root, { key: "Home" });
    expect(mc.player.currentTime).toBe(0);
  });

  test("Enter rewinds to 0, but not on a focused button (Enter clicks it)", async () => {
    const mc = await widget();
    mc.player.seek(2);
    expect(key(mc.root, { key: "Enter" }).defaultPrevented).toBe(true);
    expect(mc.player.currentTime).toBe(0);
    mc.player.seek(2);
    const btn = mc.root.querySelector("button")!;
    expect(key(btn, { key: "Enter" }).defaultPrevented).toBe(false);
    expect(mc.player.currentTime).toBe(2);
  });

  test("+ / = / − zoom by 1.5, 0 fits, 1 zooms to a readable scale (387cac2)", async () => {
    const mc = await widget({ minDuration: 60 }); // fit ≈ 12 px/s, so the readable zoom (80) is closer
    const vp = mc.viewport;
    const fit = vp.pxPerSecond;
    key(mc.root, { key: "+" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 1.5, 9);
    key(mc.root, { key: "=" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 2.25, 9);
    key(mc.root, { key: "-" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 1.5, 9);
    key(mc.root, { key: "0" });
    expect(vp.pxPerSecond).toBeCloseTo(fit, 9);
    key(mc.root, { key: "1" });
    expect(vp.pxPerSecond).toBe(80);
  });

  test("shortcuts are ignored while typing in an input", async () => {
    const mc = await widget();
    mc.arrangement!.select("midi-0");
    const input = document.createElement("input");
    mc.root.append(input);
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    key(input, { key: " ", code: "Space" });
    key(input, { code: "KeyM", key: "m" });
    expect(toggle).not.toHaveBeenCalled();
    expect(mc.player.getMixer("midi-0").muted).toBe(false);
  });

  test("keyboardShortcuts: false", async () => {
    const mc = await widget({ keyboardShortcuts: false });
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    key(mc.root, { key: " ", code: "Space" });
    expect(toggle).not.toHaveBeenCalled();
  });

  test('keyboardShortcuts: "document": keys anywhere on the page, not only on the widget', async () => {
    const mc = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    expect(key(document.body, { key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    key(document.body, { key: "ArrowRight" });
    expect(mc.player.currentTime).toBe(2);
    key(mc.root, { key: " ", code: "Space" }); // on the widget itself: once, not twice
    expect(toggle).toHaveBeenCalledTimes(2);
    key(document.body, { key: " ", code: "Space", ctrlKey: true });
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  test('keyboardShortcuts: "document": Space on a focused button plays / pauses instead of clicking it', async () => {
    const mc = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    const button = document.createElement("button");
    document.body.append(button);
    key(button, { key: " ", code: "Space" });
    const up = new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
    button.dispatchEvent(up);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(up.defaultPrevented).toBe(true); // the keyup is what clicks a button
    const other = new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
    button.dispatchEvent(other); // a keyup without our keydown (e.g. typed into a field) is left alone
    expect(other.defaultPrevented).toBe(false);
  });

  test('keyboardShortcuts: "document": left alone while typing; a slider keeps its arrows but Space plays', async () => {
    const mc = await widget({ keyboardShortcuts: "document" });
    mc.arrangement!.select("midi-0");
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    const text = document.createElement("input"), area = document.createElement("textarea"), edit = document.createElement("div");
    edit.contentEditable = "true";
    const range = document.createElement("input");
    range.type = "range";
    document.body.append(text, area, edit, range);
    for (const el of [text, area, edit]) {
      key(el, { key: " ", code: "Space" });
      key(el, { code: "KeyM", key: "m" });
    }
    expect(toggle).not.toHaveBeenCalled();
    expect(mc.player.getMixer("midi-0").muted).toBe(false);
    key(range, { key: "ArrowRight" });
    expect(mc.player.currentTime).toBe(0);
    key(range, { key: " ", code: "Space" });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  test('keyboardShortcuts: "document": destroy() removes the page listeners', async () => {
    const mc = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(mc.player, "toggle").mockImplementation(() => undefined);
    mc.destroy();
    widgets = widgets.filter((w) => w !== mc);
    key(document.body, { key: " ", code: "Space" });
    expect(toggle).not.toHaveBeenCalled();
  });

  test("falling: + / − change the fall speed; 0, 1 and M / S do nothing", async () => {
    const mc = await widget({ layout: "falling", falling: { lookahead: 3 } });
    const zoom = vi.spyOn(mc.falling!, "zoom");
    key(mc.root, { key: "+" });
    key(mc.root, { key: "-" });
    expect(zoom.mock.calls.map((c) => c[0])).toEqual([1.5, 1 / 1.5]);
    const vpBefore = [mc.viewport.pxPerSecond, mc.viewport.scrollTime];
    key(mc.root, { key: "0" });
    key(mc.root, { key: "1" });
    expect([mc.viewport.pxPerSecond, mc.viewport.scrollTime]).toEqual(vpBefore);
    key(mc.root, { code: "KeyM", key: "m" });
    expect(mc.player.tracks.every((t) => !mc.player.getMixer(t.id).muted)).toBe(true);
  });
});

describe("sidebar (c6c36b3)", () => {
  test("setSidebar / toggleSidebar hide and show the header column and sync the transport button", async () => {
    const onSidebarToggle = vi.fn();
    const mc = await widget({ transport: ["play", "sidebar"], onSidebarToggle });
    const btn = mc.transport!.el.querySelector<HTMLButtonElement>('button[title^="Show / hide"]')!;
    expect(mc.sidebarVisible).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(mc.sidebarVisible).toBe(false);
    expect(mc.arrangement!.headerWidth).toBe(0);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(onSidebarToggle).toHaveBeenLastCalledWith(false);
    mc.setSidebar(false); // unchanged: no callback
    expect(onSidebarToggle).toHaveBeenCalledTimes(1);
    mc.toggleSidebar();
    expect(mc.arrangement!.headerWidth).toBe(260);
    expect(onSidebarToggle).toHaveBeenLastCalledWith(true);
  });

  test("dragging the header edge closed updates the widget state", async () => {
    const onSidebarToggle = vi.fn();
    const mc = await widget({ onSidebarToggle });
    const edge = mc.root.querySelector<HTMLElement>(".mc-hresize")!;
    pointer(edge, "pointerdown", { clientX: 260 });
    pointer(edge, "pointermove", { clientX: 5 });
    pointer(edge, "pointerup", { clientX: 5 });
    expect(mc.sidebarVisible).toBe(false);
    expect(onSidebarToggle).toHaveBeenCalledWith(false);
  });

  test("tracks+pianoroll: the detail roll has no edge handle to drag a track list out", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    const prEdge = mc.pianoRoll!.root.querySelector<HTMLElement>(".mc-hresize")!;
    expect(prEdge.style.display).toBe("none");
    const opt = await widget({ layout: "tracks+pianoroll", pianoRoll: { sidebarEdgeHandle: true } });
    expect(opt.pianoRoll!.root.querySelector<HTMLElement>(".mc-hresize")!.style.display).toBe("");
  });

  test("pianoroll: the sidebar is the track list; falling: no sidebar", async () => {
    const pr = await widget({ layout: "pianoroll" });
    pr.setSidebar(true);
    expect(pr.pianoRoll!.sidebarWidth).toBeGreaterThan(0);
    expect(pr.root.querySelectorAll(".mc-pr-sidebar .mc-row")).toHaveLength(2);
    const fall = await widget({ layout: "falling", sidebar: true });
    expect(fall.sidebarVisible).toBe(false);
    fall.setSidebar(true);
    expect(fall.sidebarVisible).toBe(false);
  });

  test("sidebar: false starts hidden", async () => {
    const mc = await widget({ sidebar: false });
    expect(mc.arrangement!.headerWidth).toBe(0);
  });
});

describe("runtime options", () => {
  test("setTheme switches the widget and every view", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    mc.setTheme("light");
    expect(mc.theme).toBe(lightTheme);
    expect(mc.arrangement!.theme).toEqual(lightTheme);
    expect(mc.pianoRoll!.theme).toEqual(lightTheme);
    expect(mc.root.style.getPropertyValue("--mc-background")).toBe(lightTheme.background);
  });

  test("updateViews forwards to every view of the layout", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    const a = vi.spyOn(mc.arrangement!, "update");
    const b = vi.spyOn(mc.pianoRoll!, "update");
    mc.updateViews({ gridDetail: "bar" });
    expect(a).toHaveBeenCalledWith({ gridDetail: "bar" });
    expect(b).toHaveBeenCalledWith({ gridDetail: "bar" });
  });

  test("a shared viewport is used as is (follow options ignored)", async () => {
    const vp = new Viewport({ follow: "page" });
    const mc = await widget({ viewport: vp, follow: "center" });
    expect(mc.viewport).toBe(vp);
    expect(vp.follow).toBe("page");
  });

  test("load errors go to onError", async () => {
    const onError = vi.fn();
    const host = document.createElement("div");
    const mc = new MidiCanvas(host, { midi: new Uint8Array([1, 2, 3]), onError, mediaSession: false });
    widgets.push(mc);
    await mc.ready.catch(() => {});
    expect(onError).toHaveBeenCalled();
  });

  test("a missing container throws", () => {
    expect(() => createMidiCanvas("#nope")).toThrow(/container not found/);
  });
});

describe("destroy", () => {
  test("removes the DOM, stops shortcuts and destroys an owned player", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    const destroyPlayer = vi.spyOn(mc.player, "destroy");
    const root = mc.root;
    mc.destroy();
    widgets = widgets.filter((w) => w !== mc);
    expect(root.isConnected).toBe(false);
    expect(document.querySelector(".mc-tooltip")).toBeNull();
    expect(destroyPlayer).toHaveBeenCalled();
  });

  test("a player brought by the user is not destroyed and can be reused", async () => {
    const player = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const destroyPlayer = vi.spyOn(player, "destroy");
    const mc = await widget({ player, notes: undefined });
    expect(mc.arrangement!.visibleTracks).toHaveLength(2);
    mc.destroy();
    widgets = [];
    expect(destroyPlayer).not.toHaveBeenCalled();
    const again = await widget({ player, notes: undefined });
    player.setMuted("midi-0", true); // events reach only the live widget
    expect(again.arrangement!.rowElement("midi-0")).toBeDefined();
  });
});

describe("removeTrack", () => {
  test("tracks+pianoroll: removing the selected track selects the first remaining one and the roll follows", async () => {
    const mc = await widget({ layout: "tracks+pianoroll" });
    expect(mc.arrangement!.selectedTrack?.id).toBe("midi-0");
    mc.player.removeTrack("midi-0");
    expect(mc.arrangement!.selectedTrack?.id).toBe("midi-1");
    expect(mc.pianoRoll!.focusTrackId).toBe("midi-1");
  });
});
