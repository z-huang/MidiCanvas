// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildTrackHeader, DEFAULT_FADER_RANGE, DEFAULT_HEADER_LAYOUT, isHeaderControl, type TrackHeaderConfig } from "../../src/ui/trackheader";
import type { Player, Track } from "../../src/core/player";
import { STYLESHEET } from "../../src/ui/styles";
import { loadedPlayer, pointer, twoLaneSong } from "./dom";

let player: Player;
let track: Track;
beforeEach(async () => {
  player = await loadedPlayer(twoLaneSong());
  track = player.tracks[0];
  // happy-dom may lack pointer capture; the header only needs the call not to throw
  HTMLElement.prototype.setPointerCapture ??= () => {};
});

function build(cfg: Partial<TrackHeaderConfig> = {}, t: Track = track) {
  const header = document.createElement("div");
  const refresh = buildTrackHeader(header, t, { player, color: { base: "#123456", light: "#abcdef" }, ...cfg });
  const q = <E extends Element = HTMLElement>(sel: string) => header.querySelector<E & HTMLElement>(sel);
  return { header, refresh, q };
}

/** Class names of the parts in each header row, in order. */
const rowParts = (header: HTMLElement) =>
  [...header.querySelectorAll(".mc-h-row")].map((r) => [...r.children].map((c) => c.className.split(" ").find((k) => /^mc-(h-name|h-sub|mute|solo|fader|pan|h-spacer)$/.test(k))));

describe("structure and headerLayout (6a0d7ef)", () => {
  test("default layout: strip, then name + M/S, then instrument + fader + pan", () => {
    const { header, q } = build();
    expect(header.firstElementChild!.className).toBe("mc-strip");
    expect(rowParts(header)).toEqual([
      ["mc-h-name", "mc-mute", "mc-solo"],
      ["mc-h-sub", "mc-fader", "mc-pan"],
    ]);
    expect(q(".mc-h-name")!.textContent).toBe("Piano");
    expect(q(".mc-h-sub")!.textContent).toBe("Acoustic Grand Piano");
    expect(q(".mc-h-main")!.classList.contains("mc-h-custom")).toBe(false);
    expect(q(".mc-strip")!.style.background).toBeTruthy();
  });

  test("the second row is marked mc-h-ctrl (hidden by compact rows)", () => {
    const rows = build().header.querySelectorAll(".mc-h-row");
    expect(rows[0].classList.contains("mc-h-ctrl")).toBe(false);
    expect(rows[1].classList.contains("mc-h-ctrl")).toBe(true);
  });

  test("a custom layout reorders parts, drops the ones left out and opts out of the narrow grid", () => {
    const { header, q } = build({ layout: [["name", "fader", "mute", "solo"], ["spacer", "pan"]] });
    expect(rowParts(header)).toEqual([
      ["mc-h-name", "mc-fader", "mc-mute", "mc-solo"],
      ["mc-h-spacer", "mc-pan"],
    ]);
    expect(q(".mc-h-sub")).toBeNull();
    expect(q(".mc-h-main")!.classList.contains("mc-h-custom")).toBe(true);
  });

  test("passing the default layout explicitly is not 'custom'", () => {
    const { q } = build({ layout: DEFAULT_HEADER_LAYOUT.map((r) => [...r]) });
    expect(q(".mc-h-main")!.classList.contains("mc-h-custom")).toBe(false);
  });

  test("unknown items are ignored", () => {
    const { header } = build({ layout: [["name", "bogus" as never]] });
    expect(rowParts(header)).toEqual([["mc-h-name"]]);
  });

  test("showMixer / showMuteSolo false remove those parts", () => {
    const a = build({ showMixer: false });
    expect(a.q(".mc-fader")).toBeNull();
    expect(a.q(".mc-pan")).toBeNull();
    expect(a.q(".mc-mute")).not.toBeNull();
    const b = build({ showMuteSolo: false });
    expect(b.q(".mc-mute")).toBeNull();
    expect(b.q(".mc-solo")).toBeNull();
    expect(b.q(".mc-fader")).not.toBeNull();
  });

  test("subtitle option; drums show their kit name", () => {
    expect(build({ subtitle: (t) => `#${t.id}` }).q(".mc-h-sub")!.textContent).toBe("#midi-0");
    expect(build({}, player.tracks[1]).q(".mc-h-sub")!.textContent).toBeTruthy();
  });
});

describe("mute / solo", () => {
  test("M and S toggle the player's mixer and reflect it after refresh", () => {
    const { q, refresh } = build();
    q(".mc-mute")!.click();
    expect(player.getMixer(track.id).muted).toBe(true);
    refresh();
    expect(q(".mc-mute")!.classList.contains("mc-on")).toBe(true);
    q(".mc-mute")!.click();
    expect(player.getMixer(track.id).muted).toBe(false);
    q(".mc-solo")!.click();
    expect(player.getMixer(track.id).solo).toBe(true);
    refresh();
    expect(q(".mc-solo")!.classList.contains("mc-on")).toBe(true);
  });

  test("alt-click on S solos exclusively; alt-click again clears all solos", () => {
    player.setSolo("midi-1", true);
    const { q } = build();
    q(".mc-solo")!.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
    expect(player.getMixer("midi-0").solo).toBe(true);
    expect(player.getMixer("midi-1").solo).toBe(false);
    q(".mc-solo")!.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
    expect(player.getMixer("midi-0").solo).toBe(false);
    expect(player.getMixer("midi-1").solo).toBe(false);
  });

  test("an inaudible track's header is dimmed", () => {
    const { header, refresh } = build();
    expect(header.style.opacity).toBe("1");
    player.setSolo("midi-1", true);
    refresh();
    expect(header.style.opacity).toBe("0.7");
  });
});

describe("volume fader and faderRange (315a0f3)", () => {
  const fill = (q: ReturnType<typeof build>["q"]) => parseFloat(q(".mc-fader-fill")!.style.width);
  const label = (q: ReturnType<typeof build>["q"]) => q(".mc-fader-label")!.textContent!.trim();

  test("defaults: -60 … +6 dB, curve 2.2", () => {
    expect(DEFAULT_FADER_RANGE).toEqual({ min: -60, max: 6, curve: 2.2 });
    const { q } = build();
    expect(fill(q)).toBeCloseTo(Math.pow(60 / 66, 2.2) * 100, 6); // 0 dB
    expect(label(q)).toBe("0.0 dB");
  });

  test("label formatting: + sign, one decimal, -∞ at / below min", () => {
    const { q, refresh } = build();
    player.setGainDb(track.id, 3.25);
    refresh();
    expect(label(q)).toBe("+3.3 dB");
    expect(fill(q)).toBeCloseTo(Math.pow(63.25 / 66, 2.2) * 100, 6);
    player.setGainDb(track.id, -60);
    refresh();
    expect(label(q)).toBe("-∞ dB");
    expect(fill(q)).toBe(0);
    player.setGainDb(track.id, 50);
    refresh();
    expect(fill(q)).toBe(100); // clamped
  });

  test("a custom range with curve 1 is linear in dB, and shows values below -60", () => {
    const { q, refresh } = build({ faderRange: { min: -100, max: 0, curve: 1 } });
    player.setGainDb(track.id, -80);
    refresh();
    expect(fill(q)).toBeCloseTo(20, 6);
    expect(label(q)).toBe("-80.0 dB"); // was "-∞" with the old fixed -60 floor
  });

  test("an invalid range (max ≤ min, curve ≤ 0) falls back to the defaults", () => {
    const { q } = build({ faderRange: { min: 10, max: 0, curve: -1 } });
    expect(fill(q)).toBeCloseTo(Math.pow(60 / 66, 2.2) * 100, 6);
  });

  test("dragging maps position → dB through the curve, in 0.5 dB steps", () => {
    const { q } = build({ faderRange: { min: -100, max: 0, curve: 1 } });
    const fader = q(".mc-fader")!;
    // 0 dB is the far right (position 1); 120 px of drag = the full range
    pointer(fader, "pointerdown", { clientX: 500 });
    pointer(fader, "pointermove", { clientX: 500 - 30 }); // -0.25 → -25 dB
    expect(player.getMixer(track.id).gainDb).toBe(-25);
    pointer(fader, "pointermove", { clientX: 500 - 31 }); // -25.83 → rounded to the half dB
    expect(player.getMixer(track.id).gainDb).toBe(-26);
    pointer(fader, "pointerup", { clientX: 469 });
    pointer(fader, "pointermove", { clientX: 0 }); // released: no effect
    expect(player.getMixer(track.id).gainDb).toBe(-26);
  });

  test("dragging to the far left is silence (-Infinity dB), below any finite threshold", () => {
    const { q, refresh } = build();
    const fader = q(".mc-fader")!;
    pointer(fader, "pointerdown", { clientX: 200 });
    pointer(fader, "pointermove", { clientX: -1000 });
    pointer(fader, "pointerup", { clientX: -1000 });
    expect(player.getMixer(track.id).gainDb).toBe(-Infinity);
    refresh();
    expect(label(q)).toBe("-∞ dB");
  });

  test("shift-drag is 5× finer; double-click resets to 0 dB", () => {
    const { q } = build({ faderRange: { min: -100, max: 0, curve: 1 } });
    const fader = q(".mc-fader")!;
    pointer(fader, "pointerdown", { clientX: 500 });
    pointer(fader, "pointermove", { clientX: 500 - 60, shiftKey: true }); // -60 / 600 → -10 dB
    pointer(fader, "pointerup", {});
    expect(player.getMixer(track.id).gainDb).toBe(-10);
    fader.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(player.getMixer(track.id).gainDb).toBe(0);
  });

  test("trimDb is hidden: the fader shows 0 dB, and double-click resets the fader but keeps the trim", () => {
    player.setTrimDb(track.id, -14);
    const { q, refresh } = build();
    expect(label(q)).toBe("0.0 dB");
    player.setGainDb(track.id, -6);
    refresh();
    expect(label(q)).toBe("-6.0 dB");
    q(".mc-fader")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(player.getMixer(track.id)).toMatchObject({ gainDb: 0, trimDb: -14 });
  });

  test("right-button presses don't drag", () => {
    const { q } = build();
    const fader = q(".mc-fader")!;
    pointer(fader, "pointerdown", { clientX: 500, button: 2 });
    pointer(fader, "pointermove", { clientX: 0 });
    expect(player.getMixer(track.id).gainDb).toBe(0);
  });
});

describe("pan", () => {
  test("label: C at center, 64L / 64R at the ends; drag and double-click", () => {
    const { q, refresh } = build();
    const span = q(".mc-pan span")!;
    expect(span.textContent).toBe("C");
    expect(q(".mc-pan-mark")!.style.display).toBe("none");
    player.setPan(track.id, -1);
    refresh();
    expect(span.textContent).toBe("64L");
    player.setPan(track.id, 0.5);
    refresh();
    expect(span.textContent).toBe("32R");
    const pan = q(".mc-pan")!;
    pan.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(player.getMixer(track.id).pan).toBe(0);
    pointer(pan, "pointerdown", { clientX: 0 });
    pointer(pan, "pointermove", { clientX: 60 }); // +0.5 of the 0..1 range → pan +1
    expect(player.getMixer(track.id).pan).toBe(1);
  });
});

describe("color strip", () => {
  test("clickable only with pickColor; the click doesn't bubble", () => {
    const plain = build();
    expect(plain.q(".mc-strip")!.classList.contains("mc-pickable")).toBe(false);
    const pick = vi.fn();
    const { header, q } = build({ pickColor: pick });
    const outer = vi.fn();
    header.addEventListener("click", outer);
    q(".mc-strip")!.click();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(pick.mock.calls[0][0]).toBe(q(".mc-strip"));
    expect(outer).not.toHaveBeenCalled();
  });
});

test("isHeaderControl tells controls from the header background", () => {
  const { header, q } = build({ pickColor: () => {} });
  expect(isHeaderControl(q(".mc-mute"))).toBe(true);
  expect(isHeaderControl(q(".mc-fader-fill"))).toBe(true);
  expect(isHeaderControl(q(".mc-pan span"))).toBe(true);
  expect(isHeaderControl(q(".mc-strip"))).toBe(true);
  expect(isHeaderControl(q(".mc-h-name"))).toBe(false);
  expect(isHeaderControl(header)).toBe(false);
  expect(isHeaderControl(null)).toBe(false);
});

describe("narrow headers (f87b47c)", () => {
  // Narrow headers hide only the volume fader and pan; the instrument name stays.
  test("the stylesheet hides fader + pan in mc-h-narrow, not the instrument row", () => {
    expect(STYLESHEET).toContain(".mc-h-narrow .mc-fader,.mc-h-narrow .mc-pan{display:none}");
    expect(STYLESHEET).not.toMatch(/\.mc-h-narrow \.mc-h-row\.mc-h-ctrl\{display:none\}/);
    expect(STYLESHEET).not.toMatch(/\.mc-h-narrow [^{]*\.mc-h-sub\{[^}]*display:none/);
  });
});
