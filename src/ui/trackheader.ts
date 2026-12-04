import type { Player, Track } from "../core/player";
import { h } from "./canvas";
import type { TrackColor } from "./theme";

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
  const strip = h("div", { class: "mc-strip", style: { background: color.base } });
  if (cfg.pickColor) {
    const pick = cfg.pickColor;
    strip.classList.add("mc-pickable");
    strip.title = "Change color";
    keyButton(strip, `Change color of ${track.name}`);
    strip.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    strip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pick(strip, ev);
    });
  }
  const name = h("div", { class: "mc-h-name", text: track.name, title: track.name });
  const sub = cfg.subtitle?.(track) ?? (track.kind === "midi" ? track.instrumentName : track.subtitle);
  const subEl = h("div", { class: "mc-h-sub", text: sub, title: sub });
  const mute = h("button", { class: "mc-tog mc-mute", text: "M", title: "Mute", attrs: { type: "button", "aria-label": `Mute ${track.name}` } });
  const solo = h("button", { class: "mc-tog mc-solo", text: "S", title: "Solo (alt-click: exclusive)", attrs: { type: "button", "aria-label": `Solo ${track.name}` } });
  mute.onclick = () => p.setMuted(track.id, !p.getMixer(track.id).muted);
  solo.onclick = (ev) => {
    const on = !p.getMixer(track.id).solo;
    if (ev.altKey) p.soloOnly(on ? track.id : null);
    else p.setSolo(track.id, on);
  };
  const fader = h("div", { class: "mc-fader", title: "Volume (drag or arrow keys, double-click to reset)", attrs: slider(`Volume of ${track.name}`) });
  const fill = h("div", { class: "mc-fader-fill", style: { background: color.base } });
  const flabel = h("div", { class: "mc-fader-label" });
  fader.append(fill, flabel);
  // bipolar like a DAW pan knob: the fill grows from the center tick toward L or R
  const pan = h("div", { class: "mc-pan", attrs: slider(`Pan of ${track.name}`) });
  const panFill = h("div", { class: "mc-pan-fill", style: { background: color.base } });
  const panLabel = h("span");
  pan.append(h("div", { class: "mc-pan-center" }), panFill, panLabel);
  const showMS = cfg.showMuteSolo !== false;
  const showMixer = cfg.showMixer !== false;
  const parts: Record<TrackHeaderItem, () => HTMLElement | false> = {
    name: () => name,
    sub: () => subEl,
    mute: () => showMS && mute,
    solo: () => showMS && solo,
    fader: () => showMixer && fader,
    pan: () => showMixer && pan,
    spacer: () => h("div", { class: "mc-h-spacer" }),
  };
  const layout = cfg.layout ?? DEFAULT_HEADER_LAYOUT;
  const rows = layout.map((items, i) => h("div", { class: i ? "mc-h-row mc-h-ctrl" : "mc-h-row" }, items.map((it) => parts[it]?.() ?? false)));
  const main = h("div", { class: "mc-h-main" }, rows);
  // the narrow-header grid (styles.ts) assumes the default layout
  if (cfg.layout && JSON.stringify(cfg.layout) !== JSON.stringify(DEFAULT_HEADER_LAYOUT)) main.classList.add("mc-h-custom");
  header.append(strip, main);

  const fr = faderScale(cfg.faderRange);
  dragValue(fader, () => fr.dbToPos(p.getMixer(track.id).gainDb), (v) => p.setGainDb(track.id, fr.posToDb(v)), 120, () => p.setGainDb(track.id, 0));
  dragValue(pan, () => (p.getMixer(track.id).pan + 1) / 2, (v) => p.setPan(track.id, v * 2 - 1), 120, () => p.setPan(track.id, 0));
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
    mute.classList.toggle("mc-on", m.muted);
    solo.classList.toggle("mc-on", m.solo);
    mute.setAttribute("aria-pressed", String(m.muted));
    solo.setAttribute("aria-pressed", String(m.solo));
    const pos = fr.dbToPos(m.gainDb);
    fill.style.width = pos * 100 + "%";
    const dbText = m.gainDb <= fr.min ? "-∞" : (m.gainDb > 0 ? "+" : "") + m.gainDb.toFixed(1);
    flabel.innerHTML = `${dbText} <i>dB</i>`;
    fader.setAttribute("aria-valuenow", pos.toFixed(3));
    fader.setAttribute("aria-valuetext", `${dbText} dB`);
    const pv = Math.round(m.pan * 64);
    const panText = pv === 0 ? "center" : `${Math.abs(pv)} ${pv < 0 ? "left" : "right"}`;
    // centered: say what the control is ("Pan") rather than a cryptic "C"; off center: 32L / 32R
    panLabel.textContent = pv === 0 ? "Pan" : `${Math.abs(pv)}${pv < 0 ? "L" : "R"}`;
    pan.classList.toggle("mc-centered", pv === 0);
    panFill.style.left = Math.min(50, (m.pan + 1) * 50) + "%";
    panFill.style.width = Math.abs(m.pan) * 50 + "%";
    pan.title = `Pan: ${panText} (drag or arrow keys, double-click to center)`;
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

/** Row classes for {@link headerDensity} ("tiny" rows also carry `mc-compact`). */
export function densityClass(height: number): string {
  return { full: "", medium: " mc-medium", compact: " mc-compact", tiny: " mc-compact mc-tiny" }[headerDensity(height)];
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
  return !!(target as HTMLElement | null)?.closest?.(".mc-tog,.mc-fader,.mc-pan,.mc-pickable");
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

/** Horizontal drag on an element mapping to a 0..1 value. */
function dragValue(el: HTMLElement, get: () => number, set: (v: number) => void, pxRange: number, reset: () => void) {
  el.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    el.setPointerCapture(ev.pointerId);
    const startX = ev.clientX, startV = get();
    const move = (e: PointerEvent) => set(Math.max(0, Math.min(1, startV + (e.clientX - startX) / (e.shiftKey ? pxRange * 5 : pxRange))));
    const up = () => {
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
