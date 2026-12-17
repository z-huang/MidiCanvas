import type { Player, Track } from "../core/player";
import { h } from "./canvas";
import type { TrackColor } from "./theme";
import { LevelMeter } from "./meter";

/** A part of the default track header, for {@link TrackHeaderConfig.layout}. `"spacer"` takes the free width. */
export type TrackHeaderItem = "name" | "sub" | "mute" | "solo" | "fader" | "pan" | "spacer";

/** Default header layout: name + M/S on top, instrument + fader + pan below. */
export const DEFAULT_HEADER_LAYOUT: TrackHeaderItem[][] = [
  ["name", "mute", "solo"],
  ["sub", "fader", "pan"],
];

/**
 * Volume fader range for {@link TrackHeaderConfig.faderRange}. The far left of the fader is silence (-∞ dB); `min`
 * is the lowest finite value it shows. Fader position = ((dB - min) / (max - min)) ^ curve, so a larger `curve`
 * gives more resolution near the top.
 */
export interface FaderRange {
  /** Lowest dB (shown as -∞, silent). Default -60. The player treats -120 dB and below as silence. */
  min?: number;
  /** Highest dB. Default 6. */
  max?: number;
  /** Exponent of the position curve; 1 = linear in dB. Default 2.2. */
  curve?: number;
}

/** Default fader range: -60 … +6 dB, curve 2.2. */
export const DEFAULT_FADER_RANGE: Required<FaderRange> = { min: -60, max: 6, curve: 2.2 };

/** Settings for {@link buildTrackHeader}. */
export interface TrackHeaderConfig {
  player: Player;
  color: TrackColor;
  /** Show the dB fader + pan controls. Default true. */
  showMixer?: boolean;
  /** Show M / S buttons. Default true. */
  showMuteSolo?: boolean;
  /** Subtitle. Default: GM instrument name / "Audio". */
  subtitle?: (track: Track) => string;
  /**
   * Rows of header parts, top to bottom. `"name"` / `"sub"` / `"spacer"` stretch, so items after them sit at the
   * right. Parts left out are not shown. Rows under 64 px show only the first row (see {@link headerDensity}); narrow headers hide
   * fader + pan. Default {@link DEFAULT_HEADER_LAYOUT}.
   */
  layout?: TrackHeaderItem[][];
  /** Volume fader range and curve. Default {@link DEFAULT_FADER_RANGE}. */
  faderRange?: FaderRange;
  /**
   * Show the dB value in a bubble over the knob on hover / drag / focus, on the volume fader
   * (with or without `meter: "fader"`). Default false.
   */
  faderTooltip?: boolean;
  /**
   * Without `meter: "fader"`: a quiet text-colored fill from the left end to the knob, so the
   * level reads at a glance without the dB value. Default false.
   */
  faderFill?: boolean;
  /**
   * Which shade of the track color the header uses for the color strip and the pan arc:
   * `"base"` (the darker clip-header shade) or `"light"` (the shade the notes and waveforms are drawn in, so the strip
   * matches the lane). Default `"base"`.
   */
  stripColor?: "base" | "light";
  /**
   * Level meter for tracks {@link Player.hasLevel} can measure (audio tracks, and MIDI lanes with the bundled worklet; others get an empty slot): `"strip"` a
   * vertical stereo meter at the right edge of the header, shown at every row height; `"fader"` a stereo meter
   * filling the volume fader's background, a knob for the gain (the dB value with `faderTooltip`), on the fader's scale (hidden with the fader: short rows, narrow headers,
   * `showMixer: false`); `false` none. Default false.
   */
  meter?: "strip" | "fader" | false;
  /** Called when the color strip is clicked; omit to make the strip not clickable. */
  pickColor?: (anchor: HTMLElement, ev: MouseEvent) => void;
}

/**
 * Fill `header` with the default track header: color strip, name, subtitle, M / S, volume fader and pan.
 * Used by the arrangement rows and the piano roll sidebar. Returns a function that re-syncs it with the mixer.
 */
export function buildTrackHeader(header: HTMLElement, track: Track, cfg: TrackHeaderConfig): () => void {
  const p = cfg.player;
  const { color } = cfg;
  const tint = cfg.stripColor === "light" ? color.light : color.base;
  const strip = h("div", { class: "ml-strip", style: { background: tint } });
  if (cfg.pickColor) {
    const pick = cfg.pickColor;
    strip.classList.add("ml-pickable");
    strip.title = "Change color";
    keyButton(strip, `Change color of ${track.name}`);
    strip.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    strip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pick(strip, ev);
    });
  }
  const name = h("div", { class: "ml-h-name", text: track.name, title: track.name });
  const sub = cfg.subtitle?.(track) ?? (track.kind === "midi" ? track.instrumentName : track.subtitle);
  const subEl = h("div", { class: "ml-h-sub", text: sub, title: sub });
  const mute = h("button", { class: "ml-tog ml-mute", text: "M", title: "Mute", attrs: { type: "button", "aria-label": `Mute ${track.name}` } });
  const solo = h("button", { class: "ml-tog ml-solo", text: "S", title: "Solo (alt-click: exclusive)", attrs: { type: "button", "aria-label": `Solo ${track.name}` } });
  mute.onclick = () => p.setMuted(track.id, !p.getMixer(track.id).muted);
  solo.onclick = (ev) => {
    const on = !p.getMixer(track.id).solo;
    if (ev.altKey) p.soloOnly(on ? track.id : null);
    else p.setSolo(track.id, on);
  };
  const fader = h("div", { class: "ml-fader", title: "Volume (drag or arrow keys, double-click to reset)", attrs: slider(`Volume of ${track.name}`) });
  // only shown with faderFill (neutral, up to the knob)
  const fill = h("div", { class: "ml-fader-fill" });
  const flabel = h("div", { class: "ml-fader-label" });
  fader.append(fill, flabel);
  // a pan knob: the arc grows from 12 o'clock toward L or R (±135°), the pointer shows the position
  const pan = h("div", { class: "ml-pan", attrs: slider(`Pan of ${track.name}`) });
  pan.innerHTML =
    `<svg viewBox="0 0 24 24" aria-hidden="true">` +
    `<circle class="ml-knob-face" cx="12" cy="12" r="11"/>` +
    `<path class="ml-knob-track" d="${knobArc(-135, 135)}"/>` +
    `<path class="ml-knob-value" stroke="${tint}" d=""/>` +
    `<line class="ml-knob-pointer" x1="12" y1="12" x2="12" y2="5"/>` +
    `</svg>`;
  const knobValue = pan.querySelector(".ml-knob-value")!;
  const knobPointer = pan.querySelector(".ml-knob-pointer")!;
  const showMS = cfg.showMuteSolo !== false;
  const showMixer = cfg.showMixer !== false;
  const parts: Record<TrackHeaderItem, () => HTMLElement | false> = {
    name: () => name,
    sub: () => subEl,
    mute: () => showMS && mute,
    solo: () => showMS && solo,
    fader: () => showMixer && fader,
    pan: () => showMixer && pan,
    spacer: () => h("div", { class: "ml-h-spacer" }),
  };
  const layout = cfg.layout ?? DEFAULT_HEADER_LAYOUT;
  const rows = layout.map((items, i) => h("div", { class: i ? "ml-h-row ml-h-ctrl" : "ml-h-row" }, items.map((it) => parts[it]?.() ?? false)));
  const main = h("div", { class: "ml-h-main" }, rows);
  // the narrow-header grid (styles.ts) assumes the default layout
  if (cfg.layout && JSON.stringify(cfg.layout) !== JSON.stringify(DEFAULT_HEADER_LAYOUT)) main.classList.add("ml-h-custom");
  header.append(strip, main);
  // the dB bubble of a knob fader sits over the knob; in the top row (custom layouts) under it, inside the header
  if (layout[0]?.includes("fader")) fader.classList.add("ml-fader-below");
  if (cfg.faderTooltip) fader.classList.add("ml-fader-tip");

  const fr = faderScale(cfg.faderRange);
  const meterMode = cfg.meter ?? false;
  if (meterMode && p.hasLevel(track.id) && (meterMode === "strip" || showMixer)) {
    const inFader = meterMode === "fader";
    const m = new LevelMeter({ player: p, trackId: track.id, orientation: inFader ? "horizontal" : "vertical", scale: fr.dbToPos, className: inFader ? "ml-meter-fader" : "ml-meter-strip" });
    if (inFader) {
      // GarageBand style: the meter fills the fader's background and a neutral knob marks the gain; the dB value
      // shows with faderTooltip, in a bubble over the knob (following it) on hover / drag / focus
      fader.classList.add("ml-fader-metered");
      fader.prepend(m.el);
      flabel.before(h("div", { class: "ml-fader-knob" }));
    } else header.append(m.el);
  } else if (meterMode === "strip") {
    // an empty slot of the strip's width, shown only when some row of the widget has a meter, so controls line up
    header.append(h("div", { class: "ml-meter-slot", attrs: { "aria-hidden": "true" } }));
  }
  // the fader is always a knob (the "bar" / "track" styles were removed; a faderStyle from untyped callers is ignored)
  if (!fader.classList.contains("ml-fader-metered")) {
    // looks like meter "fader" without the meter: a neutral knob marks the gain (dB bubble with faderTooltip)
    fader.classList.add("ml-fader-knobbed");
    // faderFill: the fill runs to the knob's center (CSS computes the width from --ml-fader-pos)
    if (cfg.faderFill) fader.classList.add("ml-fader-filled");
    flabel.before(h("div", { class: "ml-fader-knob" }));
  }
  // 0 dB is a detent: the fader rests there for FADER_DETENT_PX of travel (alt: no detent)
  const detent = fr.min < 0 && fr.max >= 0 ? fr.dbToPos(0) : undefined;
  dragValue(fader, () => fr.dbToPos(p.getMixer(track.id).gainDb), (v) => p.setGainDb(track.id, v === detent ? 0 : fr.posToDb(v)), 120, () => p.setGainDb(track.id, 0), { detent });
  // the center is magnetic: drags near it land exactly on it (alt: no snapping)
  dragValue(pan, () => (p.getMixer(track.id).pan + 1) / 2, (v) => p.setPan(track.id, v * 2 - 1), 120, () => p.setPan(track.id, 0), { snapTo: 0.5, knob: true });
  // keyboard: ←/↓ and →/↑ step (shift: fine), PageUp/Down coarse, Home/End the ends
  sliderKeys(fader, (key, fine) => {
    const db = p.getMixer(track.id).gainDb;
    const from = db <= fr.min ? fr.min : db;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -6, PageUp: 6 }[key];
    let next: number;
    if (key === "Home") next = -Infinity;
    else if (key === "End") next = fr.max;
    else if (step === undefined) return false;
    else next = Math.min(fr.max, Math.round((from + step * (fine ? 0.5 : 1)) * 2) / 2);
    p.setGainDb(track.id, next <= fr.min ? -Infinity : next);
    return true;
  });
  sliderKeys(pan, (key, fine) => {
    const cur = p.getMixer(track.id).pan;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 }[key];
    let next: number;
    if (key === "Home") next = -1;
    else if (key === "End") next = 1;
    else if (step === undefined) return false;
    else next = Math.round((cur + (step * (fine ? 1 : 4)) / 64) * 64) / 64;
    p.setPan(track.id, Math.max(-1, Math.min(1, next)));
    return true;
  });

  const refresh = () => {
    const m = p.getMixer(track.id);
    mute.classList.toggle("ml-on", m.muted);
    solo.classList.toggle("ml-on", m.solo);
    mute.setAttribute("aria-pressed", String(m.muted));
    solo.setAttribute("aria-pressed", String(m.solo));
    const pos = fr.dbToPos(m.gainDb);
    fill.style.width = fader.classList.contains("ml-fader-filled") ? "" : pos * 100 + "%";
    fader.style.setProperty("--ml-fader-pos", String(pos));
    const dbText = m.gainDb <= fr.min ? "-∞" : (m.gainDb > 0 ? "+" : "") + m.gainDb.toFixed(1);
    flabel.innerHTML = `${dbText} <i>dB</i>`;
    fader.setAttribute("aria-valuenow", pos.toFixed(3));
    fader.setAttribute("aria-valuetext", `${dbText} dB`);
    const pv = Math.round(m.pan * 64);
    const panText = pv === 0 ? "center" : `${Math.abs(pv)} ${pv < 0 ? "left" : "right"}`;
    // value bubble shown while dragging
    pan.dataset.value = pv === 0 ? "Center" : `${Math.abs(pv)}${pv < 0 ? "L" : "R"}`;
    pan.classList.toggle("ml-centered", pv === 0);
    const deg = m.pan * 135;
    knobValue.setAttribute("d", pv === 0 ? "" : knobArc(Math.min(0, deg), Math.max(0, deg)));
    knobPointer.setAttribute("transform", `rotate(${deg.toFixed(1)} 12 12)`);
    pan.title = `Pan: ${panText} (drag or arrow keys; snaps to center, alt: no snap; double-click to center)`;
    pan.setAttribute("aria-valuenow", ((m.pan + 1) / 2).toFixed(3));
    pan.setAttribute("aria-valuetext", panText);
    header.style.opacity = p.isAudible(track.id) ? "1" : "0.7";
  };
  refresh();
  return refresh;
}

/**
 * How much of the header a row of `height` px can show, so short rows stay tidy instead of squeezing two rows
 * of controls together:
 * - `"full"` (≥ 64 px, 72 on touch screens): name + M/S, then instrument + fader + pan.
 * - `"medium"` (≥ 40 px): name over instrument, M/S beside them; no fader / pan.
 * - `"compact"` (≥ 28 px): one line, name + M/S.
 * - `"tiny"` (< 28 px): the name only.
 */
export type HeaderDensity = "full" | "medium" | "compact" | "tiny";

export function headerDensity(height: number): HeaderDensity {
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches; // 28 px controls
  if (height >= (coarse ? 72 : 64)) return "full";
  if (height >= 40) return "medium";
  return height >= 28 ? "compact" : "tiny";
}

/** Row classes for {@link headerDensity} ("tiny" rows also carry `ml-compact`). */
export function densityClass(height: number): string {
  return { full: "", medium: " ml-medium", compact: " ml-compact", tiny: " ml-compact ml-tiny" }[headerDensity(height)];
}

/** ARIA attributes of a 0..1 slider (value / text are kept current by the header's refresh). */
function slider(label: string): Record<string, string> {
  return { role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "1", "aria-orientation": "horizontal" };
}

/**
 * Arrow-key control of a focused slider. `apply(key, fine)` returns true when it handled the key; handled keys
 * don't reach the widget shortcuts (←/→ would seek otherwise).
 */
function sliderKeys(el: HTMLElement, apply: (key: string, fine: boolean) => boolean): void {
  el.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!apply(ev.key, ev.shiftKey)) return;
    ev.preventDefault();
    ev.stopPropagation();
  });
}

/**
 * Make a clickable non-button element reachable and usable from the keyboard: focusable, announced as a button,
 * Enter clicks it (alt held passes through as altKey). Space is left to the play / pause shortcut.
 */
export function keyButton(el: HTMLElement, label?: string): void {
  el.setAttribute("role", "button");
  el.tabIndex = 0;
  if (label) el.setAttribute("aria-label", label);
  el.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || ev.target !== el) return;
    ev.preventDefault();
    ev.stopPropagation();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: ev.altKey }));
  });
}

/** True when a pointer event on a header hit one of its controls (not the header background). */
export function isHeaderControl(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(".ml-tog,.ml-fader,.ml-pan,.ml-pickable,.ml-meter-clip");
}

// --- fader helpers: map dB [min, max] to [0, 1] with more resolution near the top (curve > 1).
function faderScale(range?: FaderRange) {
  let { min, max, curve } = { ...DEFAULT_FADER_RANGE, ...range };
  if (!(max > min)) ({ min, max } = DEFAULT_FADER_RANGE);
  if (!(curve > 0)) curve = DEFAULT_FADER_RANGE.curve;
  return {
    min,
    max,
    dbToPos: (db: number) => (db <= min ? 0 : Math.min(1, Math.pow((db - min) / (max - min), curve))),
    posToDb: (p: number) => {
      if (p <= 0.001) return -Infinity;
      const db = Math.round((min + Math.pow(p, 1 / curve) * (max - min)) * 2) / 2;
      return db <= min ? -Infinity : db;
    },
  };
}

/** SVG arc on the knob ring (r 8.5 around 12,12) between two angles in degrees, clockwise from 12 o'clock. */
function knobArc(from: number, to: number): string {
  const pt = (a: number) => {
    const r = (a * Math.PI) / 180;
    return `${(12 + 8.5 * Math.sin(r)).toFixed(2)} ${(12 - 8.5 * Math.cos(r)).toFixed(2)}`;
  };
  return `M${pt(from)}A8.5 8.5 0 ${to - from > 180 ? 1 : 0} 1 ${pt(to)}`;
}

/** Pan drags snap to the center within this many px of it (alt held: no snapping). */
export const PAN_SNAP_PX = 6;
/** Fader drags rest at 0 dB for this many px of pointer travel before moving on (alt held: no detent). */
export const FADER_DETENT_PX = 8;

interface DragOptions {
  /** Pulled to this value while the pointer is within {@link PAN_SNAP_PX} of it (a magnet: the value jumps). */
  snapTo?: number;
  /**
   * A detent at this value: the drag stops there for {@link FADER_DETENT_PX} of travel, then carries on from it
   * without a jump (resistance, like a fader's center click).
   */
  detent?: number;
  /** Also vertical: up and right increase, like a DAW knob. */
  knob?: boolean;
}

/**
 * Drag on an element mapping to a 0..1 value (shift: 5× finer), horizontal unless `knob`. The element carries
 * `ml-snap` while held at `snapTo` / `detent`, and `ml-dragging` during the drag.
 */
function dragValue(el: HTMLElement, get: () => number, set: (v: number) => void, pxRange: number, reset: () => void, opts: DragOptions = {}) {
  const { snapTo, detent, knob = false } = opts;
  el.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    el.setPointerCapture(ev.pointerId);
    const startX = ev.clientX, startY = ev.clientY, startV = get();
    el.classList.add("ml-dragging");
    const move = (e: PointerEvent) => {
      const range = e.shiftKey ? pxRange * 5 : pxRange;
      const d = e.clientX - startX - (knob ? e.clientY - startY : 0);
      let v: number;
      let held = false;
      if (detent !== undefined && !e.altKey) {
        // in px along a track where the detent spans 2 × FADER_DETENT_PX; starting on it starts mid-detent
        const w = FADER_DETENT_PX, at = detent * range;
        const x = startV * range + Math.sign(startV - detent) * w + d;
        if (Math.abs(x - at) <= w) (v = detent), (held = true);
        else v = (x - Math.sign(x - at) * w) / range;
        v = Math.max(0, Math.min(1, v));
      } else {
        v = Math.max(0, Math.min(1, startV + d / range));
        held = snapTo !== undefined && !e.altKey && Math.abs(v - snapTo) * range < PAN_SNAP_PX;
        if (held) v = snapTo!;
      }
      el.classList.toggle("ml-snap", held);
      set(v);
    };
    const up = () => {
      el.classList.remove("ml-snap", "ml-dragging");
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  });
  el.addEventListener("dblclick", reset);
}
