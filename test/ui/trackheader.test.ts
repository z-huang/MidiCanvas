// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildTrackHeader, DEFAULT_FADER_RANGE, DEFAULT_HEADER_LAYOUT, headerDensity, isHeaderControl, FADER_DETENT_PX, PAN_SNAP_PX, type TrackHeaderConfig } from "../../src/ui/trackheader";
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
    expect(fill(q)).toBeCloseTo(Math.pow(60 / 66, 2.2) * 100);  // 0 dB
    expect(label(q)).toBe("0.0 dB");
  });

  test("the fader is always a knob (meter-fader look); the removed faderStyle values are ignored", () => {
    const knob = build().q(".mc-fader")!;
    expect(knob.classList.contains("mc-fader-knobbed")).toBe(true);
    expect(knob.querySelectorAll(".mc-fader-knob").length).toBe(1);
    expect(knob.querySelector<HTMLElement>(".mc-fader-fill")!.style.background).toBe("");
    // the dB value is a bubble beside the fader, and the knob is never faded while adjusting
    expect(STYLESHEET).toMatch(/\.mc-fader-knobbed \.mc-fader-label\{position:absolute;[^}]*left:calc\(3px \+ var\(--mc-fader-pos[^}]*bottom:calc\(100% \+ 4px\)/);
    expect(STYLESHEET).not.toMatch(/\.mc-fader-knob\{[^}]*opacity:\.35/);
    expect(STYLESHEET).not.toMatch(/(hover|active|focus-visible) \.mc-fader-knob[^{]*\{opacity/);
    expect(knob.classList.contains("mc-fader-below")).toBe(false);
    // the knob is an upright rounded rect inset 3px on every side, also at either end of its travel; its corners use
    // the theme's small radius like the fader and M / S, and the fader keeps the theme's corner radius like M / S
    expect(STYLESHEET).toMatch(/\.mc-fader-knob\{[^}]*top:3px;bottom:3px;left:calc\(3px \+ var\(--mc-fader-pos,0\) \* \(100% - 6px - var\(--mc-fader-knob\)\)\);width:var\(--mc-fader-knob\);border-radius:var\(--mc-radius-sm\);/);
    expect(STYLESHEET).not.toMatch(/\.mc-fader-(metered|knobbed)[^{]*\{[^}]*border-radius:999px/);
    // faderTooltip: off by default, so hover shows no dB bubble
    expect(knob.classList.contains("mc-fader-tip")).toBe(false);
    expect(build({ faderTooltip: true }).q(".mc-fader")!.classList.contains("mc-fader-tip")).toBe(true);
    expect(STYLESHEET).not.toMatch(/\.mc-fader-(metered|knobbed):hover \.mc-fader-label/);
    expect(STYLESHEET).toMatch(/\.mc-fader-tip:hover \.mc-fader-label[^{]*\{opacity:1/);
    // in the top row the bubble goes under the knob, so the header does not clip it
    expect(build({ layout: [["name", "fader"], ["sub", "pan"]] }).q(".mc-fader")!.classList.contains("mc-fader-below")).toBe(true);
    expect(STYLESHEET).not.toMatch(/\.mc-fader-knob\{[^}]*opacity:\.35/);
    expect(STYLESHEET).not.toMatch(/(hover|active|focus-visible) \.mc-fader-knob[^{]*\{opacity/);
    // faderStyle ("bar" / "track") was removed: untyped callers still passing it get the knob, never a track-colored bar
    for (const legacy of ["bar", "track"]) {
      const f = build({ faderStyle: legacy } as Partial<TrackHeaderConfig>).q(".mc-fader")!;
      expect(f.classList.contains("mc-fader-knobbed")).toBe(true);
      expect(f.querySelectorAll(".mc-fader-knob").length).toBe(1);
      expect(f.classList.contains("mc-fader-track")).toBe(false);
      expect(f.querySelector<HTMLElement>(".mc-fader-fill")!.style.background).toBe("");
    }
  });

  test("faderFill: knob fader gets a neutral fill up to the knob center, sized by CSS; off by default", () => {
    const plain = build().q(".mc-fader")!;
    expect(plain.classList.contains("mc-fader-filled")).toBe(false);
    const { q, refresh } = build({ faderFill: true });
    const f = q(".mc-fader")!;
    expect(f.classList.contains("mc-fader-filled")).toBe(true);
    player.setGainDb(track.id, -6);
    refresh();
    // no inline width: the CSS width follows --mc-fader-pos and ends at the knob's center
    expect(q<HTMLElement>(".mc-fader-fill")!.style.width).toBe("");
    expect(STYLESHEET).toMatch(/\.mc-fader-knobbed\.mc-fader-filled \.mc-fader-fill\{display:block;width:calc\(3px \+ var\(--mc-fader-pos,0\) \* \(100% - 6px - var\(--mc-fader-knob\)\) \+ var\(--mc-fader-knob\) \/ 2\)/);
    // neutral, not the track color
    expect(q<HTMLElement>(".mc-fader-fill")!.style.background).toBe("");
  });

  test("stripColor: \"base\" by default; \"light\" tints the strip and pan arc with the note shade", () => {
    const rgb = (s: string) => s.replace(/\s/g, "");
    const def = build();
    expect(rgb(def.q(".mc-strip")!.style.background)).toMatch(/#123456|rgb\(18,52,86\)/);
    expect(def.q(".mc-knob-value")!.getAttribute("stroke")).toBe("#123456");
    const light = build({ stripColor: "light" });
    expect(rgb(light.q(".mc-strip")!.style.background)).toMatch(/#abcdef|rgb\(171,205,239\)/);
    expect(light.q(".mc-knob-value")!.getAttribute("stroke")).toBe("#abcdef");
    expect(light.q<HTMLElement>(".mc-fader-fill")!.style.background).toBe(""); // the fader stays neutral
  });

  test("label formatting: + sign, one decimal, -∞ at / below min", () => {
    const { q, refresh } = build();
    player.setGainDb(track.id, 3.25);
    refresh();
    expect(label(q)).toBe("+3.3 dB");
    expect(fill(q)).toBeCloseTo(Math.pow(63.25 / 66, 2.2) * 100);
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
    expect(fill(q)).toBeCloseTo(20);
    expect(label(q)).toBe("-80.0 dB"); // was "-∞" with the old fixed -60 floor
  });

  test("an invalid range (max ≤ min, curve ≤ 0) falls back to the defaults", () => {
    const { q } = build({ faderRange: { min: 10, max: 0, curve: -1 } });
    expect(fill(q)).toBeCloseTo(Math.pow(60 / 66, 2.2) * 100);
  });

  test("dragging maps position → dB through the curve, in 0.5 dB steps", () => {
    const { q } = build({ faderRange: { min: -100, max: 0, curve: 1 } });
    const fader = q(".mc-fader")!;
    // 0 dB is the far right (position 1); 120 px of drag = the full range; alt: past the 0 dB detent
    pointer(fader, "pointerdown", { clientX: 500 });
    pointer(fader, "pointermove", { clientX: 500 - 30, altKey: true }); // -0.25 → -25 dB
    expect(player.getMixer(track.id).gainDb).toBe(-25);
    pointer(fader, "pointermove", { clientX: 500 - 31, altKey: true }); // -25.83 → rounded to the half dB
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
    pointer(fader, "pointermove", { clientX: 500 - 60, shiftKey: true, altKey: true }); // -60 / 600 → -10 dB (alt: no detent)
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

describe("headerDensity", () => {
  test("thresholds: 64 / 40 / 28 px; touch screens need 72 px for the full header (28 px controls)", () => {
    expect([80, 64, 63, 40, 39, 28, 27].map(headerDensity)).toEqual(["full", "full", "medium", "medium", "compact", "compact", "tiny"]);
    const mm = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    expect([72, 71].map(headerDensity)).toEqual(["full", "medium"]);
    mm.mockRestore();
  });

  test("the stylesheet lays out each density (medium: no fader / pan; tiny: no M/S)", () => {
    expect(STYLESHEET).toContain(".mc-medium .mc-fader,.mc-medium .mc-pan{display:none}");
    expect(STYLESHEET).toContain(".mc-tiny .mc-tog{display:none}");
  });
});

describe("pan knob", () => {
  // A knob instead of a labelled box: the value arc grows from 12 o'clock (±135°), the pointer shows the position,
  // and the value appears in a bubble while dragging.
  test("arc and pointer follow the pan; value text for the bubble; drag (x or y) and double-click", () => {
    const { q, refresh } = build();
    const pan = q(".mc-pan")!;
    const arc = pan.querySelector(".mc-knob-value")!;
    const pointerLine = pan.querySelector(".mc-knob-pointer")!;
    expect(pan.dataset.value).toBe("Center");
    expect(pan.classList.contains("mc-centered")).toBe(true);
    expect(arc.getAttribute("d")).toBe(""); // no arc at center
    expect(pan.title).toContain("Pan: center");
    player.setPan(track.id, -1);
    refresh();
    expect(pan.dataset.value).toBe("64L");
    expect(pointerLine.getAttribute("transform")).toBe("rotate(-135.0 12 12)");
    expect(arc.getAttribute("d")).toMatch(/^M\S+ \S+A8\.5 8\.5 0 0 1 12\.00 3\.50$/); // ends at 12 o'clock
    player.setPan(track.id, 0.5);
    refresh();
    expect(pan.dataset.value).toBe("32R");
    expect(pointerLine.getAttribute("transform")).toBe("rotate(67.5 12 12)");
    expect(arc.getAttribute("d")).toMatch(/^M12\.00 3\.50A/); // starts at 12 o'clock
    expect(pan.getAttribute("aria-valuetext")).toBe("32 right");
    pan.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(player.getMixer(track.id).pan).toBe(0);
    pointer(pan, "pointerdown", { clientX: 0, clientY: 0 });
    expect(pan.classList.contains("mc-dragging")).toBe(true);
    pointer(pan, "pointermove", { clientX: 60, clientY: 0 }); // right: +0.5 of the 0..1 range → pan +1
    expect(player.getMixer(track.id).pan).toBe(1);
    pointer(pan, "pointermove", { clientX: 0, clientY: 60 }); // down turns it left, like a DAW knob
    expect(player.getMixer(track.id).pan).toBe(-1);
    pointer(pan, "pointerup", {});
    expect(pan.classList.contains("mc-dragging")).toBe(false);
  });
});

describe("pan snaps to center", () => {
  // Landing exactly on center by dragging was fiddly; the center now pulls the value in, like slide-editor guides.
  const drag = (pan: HTMLElement, dx: number, init: PointerEventInit = {}) => {
    pointer(pan, "pointerdown", { clientX: 100 });
    pointer(pan, "pointermove", { clientX: 100 + dx, ...init });
  };

  test("within PAN_SNAP_PX of center the drag lands exactly on 0 and shows the snap guide; release clears it", () => {
    const { q } = build();
    const pan = q(".mc-pan")!;
    player.setPan(track.id, 0.1); // 0.55 of the 0..1 range: 6 px right of center at 120 px
    drag(pan, -4); // 2 px from center
    expect(player.getMixer(track.id).pan).toBe(0);
    expect(pan.classList.contains("mc-snap")).toBe(true);
    pointer(pan, "pointermove", { clientX: 100 - 4 - PAN_SNAP_PX - 4 }); // well past the snap zone
    expect(player.getMixer(track.id).pan).toBeLessThan(0);
    expect(pan.classList.contains("mc-snap")).toBe(false);
    pointer(pan, "pointerup", {});
    expect(pan.classList.contains("mc-snap")).toBe(false);
  });

  test("alt drags past the center freely", () => {
    const { q } = build();
    const pan = q(".mc-pan")!;
    player.setPan(track.id, 0.1);
    drag(pan, -4, { altKey: true });
    expect(player.getMixer(track.id).pan).toBeCloseTo(0.1 - (4 / 120) * 2);
  });

  test("the volume fader doesn't snap: a drag near 0 dB moves it (it has a detent instead)", () => {
    const { q } = build();
    const fader = q(".mc-fader")!;
    player.setGainDb(track.id, -12);
    drag(fader, 1);
    expect(fader.classList.contains("mc-snap")).toBe(false);
    expect(player.getMixer(track.id).gainDb).toBeGreaterThan(-12);
  });
});

describe("volume fader detent at 0 dB", () => {
  // Getting back to exactly 0.0 dB by dragging was fiddly; 0 dB now holds the fader for a stretch of travel.
  const R = 120; // px for the full fader range
  const pos0 = Math.pow(60 / 66, 2.2); // 0 dB on the default -60…+6 dB, curve 2.2 scale
  const posOf = (db: number) => Math.pow((db + 60) / 66, 2.2);
  const dbOf = (pos: number) => Math.round((Math.pow(pos, 1 / 2.2) * 66 - 60) * 2) / 2; // the mixer keeps half dB
  const gain = () => player.getMixer(track.id).gainDb;
  const at = (fader: HTMLElement, x: number, init: PointerEventInit = {}) => pointer(fader, "pointermove", { clientX: x, ...init });

  test("dragging up from -12 dB: smooth until 0 dB, held there for 2 × FADER_DETENT_PX, then on from 0 dB without a jump", () => {
    const { q } = build();
    const fader = q(".mc-fader")!;
    player.setGainDb(track.id, -12);
    pointer(fader, "pointerdown", { clientX: 0 });
    const toDetent = (pos0 - posOf(-12)) * R; // px from -12 dB to 0 dB
    at(fader, toDetent - 3);
    expect(gain()).toBe(dbOf(pos0 - 3 / R)); // before the detent: the plain mapping
    expect(fader.classList.contains("mc-snap")).toBe(false);
    for (const x of [0, 1, FADER_DETENT_PX, 2 * FADER_DETENT_PX]) {
      at(fader, toDetent + x);
      expect(gain()).toBe(0); // exactly 0, not 1e-15
      expect(fader.classList.contains("mc-snap")).toBe(true);
    }
    at(fader, toDetent + 2 * FADER_DETENT_PX + 2);
    expect(gain()).toBe(dbOf(pos0 + 2 / R)); // 2 px past the detent = 2 px above 0 dB: no jump
    expect(fader.classList.contains("mc-snap")).toBe(false);
    pointer(fader, "pointerup", {});
    expect(fader.classList.contains("mc-snap")).toBe(false);
  });

  test("starting at 0 dB it takes FADER_DETENT_PX of travel either way before the value changes", () => {
    const { q } = build();
    const fader = q(".mc-fader")!;
    player.setGainDb(track.id, 0);
    pointer(fader, "pointerdown", { clientX: 100 });
    at(fader, 100 + FADER_DETENT_PX);
    expect(gain()).toBe(0);
    at(fader, 100 - FADER_DETENT_PX);
    expect(gain()).toBe(0);
    at(fader, 100 + FADER_DETENT_PX + 3);
    expect(gain()).toBe(dbOf(pos0 + 3 / R));
    at(fader, 100 - FADER_DETENT_PX - 3);
    expect(gain()).toBe(dbOf(pos0 - 3 / R));
  });

  test("dragging down from +3 dB holds at 0 dB too; alt drags through freely; shift (fine) keeps the detent's px width", () => {
    const { q } = build();
    const fader = q(".mc-fader")!;
    player.setGainDb(track.id, 3);
    pointer(fader, "pointerdown", { clientX: 0 });
    const toDetent = (posOf(3) - pos0) * R;
    at(fader, -toDetent - FADER_DETENT_PX);
    expect(gain()).toBe(0);
    at(fader, -toDetent - FADER_DETENT_PX, { altKey: true }); // no detent: the plain mapping, below 0 dB
    expect(gain()).toBe(dbOf(pos0 - FADER_DETENT_PX / R));
    pointer(fader, "pointerup", {});
    player.setGainDb(track.id, 0);
    pointer(fader, "pointerdown", { clientX: 0 });
    at(fader, FADER_DETENT_PX, { shiftKey: true });
    expect(gain()).toBe(0);
    at(fader, FADER_DETENT_PX + 5, { shiftKey: true });
    expect(gain()).toBe(dbOf(pos0 + 5 / (R * 5)));
  });
});

describe("keyboard (controls used to be mouse-only)", () => {
  const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(ev);
    return ev;
  };

  test("fader and pan are focusable sliders; arrows step, Home / End jump; handled keys don't bubble (no seek)", () => {
    const { header, q, refresh } = build();
    const fader = q(".mc-fader")!, pan = q(".mc-pan")!;
    for (const el of [fader, pan]) {
      expect(el.getAttribute("role")).toBe("slider");
      expect(el.tabIndex).toBe(0);
    }
    const outer = vi.fn();
    header.addEventListener("keydown", outer);
    expect(key(fader, "ArrowRight").defaultPrevented).toBe(true);
    expect(player.getMixer(track.id).gainDb).toBe(1);
    key(fader, "ArrowDown", { shiftKey: true });
    expect(player.getMixer(track.id).gainDb).toBe(0.5);
    key(fader, "Home");
    expect(player.getMixer(track.id).gainDb).toBe(-Infinity);
    key(fader, "ArrowUp"); // from silence: the lowest finite step
    expect(player.getMixer(track.id).gainDb).toBe(DEFAULT_FADER_RANGE.min + 1);
    key(fader, "End");
    expect(player.getMixer(track.id).gainDb).toBe(DEFAULT_FADER_RANGE.max);
    refresh();
    expect(fader.getAttribute("aria-valuetext")).toBe("+6.0 dB");
    key(pan, "ArrowLeft");
    expect(player.getMixer(track.id).pan).toBeCloseTo(-4 / 64);
    key(pan, "ArrowRight", { shiftKey: true });
    expect(player.getMixer(track.id).pan).toBeCloseTo(-3 / 64);
    key(pan, "End");
    expect(player.getMixer(track.id).pan).toBe(1);
    expect(outer).not.toHaveBeenCalled();
    expect(key(pan, "a").defaultPrevented).toBe(false); // other keys pass through to the shortcuts
    expect(outer).toHaveBeenCalledTimes(1);
  });

  test("M / S report their state; the color strip is a button that Enter opens", () => {
    const pick = vi.fn();
    const { q, refresh } = build({ pickColor: pick });
    const mute = q(".mc-mute")!;
    expect(mute.getAttribute("aria-pressed")).toBe("false");
    player.setMuted(track.id, true);
    refresh();
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    const strip = q(".mc-strip")!;
    expect([strip.getAttribute("role"), strip.tabIndex]).toEqual(["button", 0]);
    key(strip, "Enter");
    expect(pick).toHaveBeenCalledTimes(1);
  });

  test("the stylesheet gives every control a keyboard focus ring", () => {
    expect(STYLESHEET).toMatch(/\.mc-root :focus-visible[^{]*\{outline:2px solid var\(--mc-accent\)/);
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
  expect(isHeaderControl(q(".mc-pan .mc-knob-pointer"))).toBe(true); // an SVG part of the knob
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
