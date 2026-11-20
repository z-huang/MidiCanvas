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
   * right. Parts left out are not shown. Compact rows (under 48 px) show only the first row; narrow headers hide
   * fader + pan. Default {@link DEFAULT_HEADER_LAYOUT}.
   */
  layout?: TrackHeaderItem[][];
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
    strip.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    strip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pick(strip, ev);
    });
  }
  const name = h("div", { class: "mc-h-name", text: track.name, title: track.name });
  const sub = cfg.subtitle?.(track) ?? (track.kind === "midi" ? track.instrumentName : track.subtitle);
  const subEl = h("div", { class: "mc-h-sub", text: sub, title: sub });
  const mute = h("button", { class: "mc-tog mc-mute", text: "M", title: "Mute" });
  const solo = h("button", { class: "mc-tog mc-solo", text: "S", title: "Solo (alt-click: exclusive)" });
  mute.onclick = () => p.setMuted(track.id, !p.getMixer(track.id).muted);
  solo.onclick = (ev) => {
    const on = !p.getMixer(track.id).solo;
    if (ev.altKey) p.soloOnly(on ? track.id : null);
    else p.setSolo(track.id, on);
  };
  const fader = h("div", { class: "mc-fader", title: "Volume (drag, double-click to reset)" });
  const fill = h("div", { class: "mc-fader-fill", style: { background: color.base } });
  const flabel = h("div", { class: "mc-fader-label" });
  fader.append(fill, flabel);
  const pan = h("div", { class: "mc-pan", title: "Pan (drag, double-click to center)" });
  const panMark = h("div", { class: "mc-pan-mark" });
  const panLabel = h("span");
  pan.append(panMark, panLabel);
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

  dragValue(fader, () => dbToPos(p.getMixer(track.id).gainDb), (v) => p.setGainDb(track.id, posToDb(v)), 120, () => p.setGainDb(track.id, 0));
  dragValue(pan, () => (p.getMixer(track.id).pan + 1) / 2, (v) => p.setPan(track.id, v * 2 - 1), 120, () => p.setPan(track.id, 0));

  const refresh = () => {
    const m = p.getMixer(track.id);
    mute.classList.toggle("mc-on", m.muted);
    solo.classList.toggle("mc-on", m.solo);
    fill.style.width = dbToPos(m.gainDb) * 100 + "%";
    flabel.innerHTML = `${m.gainDb <= -60 ? "-∞" : (m.gainDb > 0 ? "+" : "") + m.gainDb.toFixed(1)} <i>dB</i>`;
    const pv = Math.round(m.pan * 64);
    panLabel.textContent = pv === 0 ? "C" : `${Math.abs(pv)}${pv < 0 ? "L" : "R"}`;
    panMark.style.left = `calc(${(m.pan + 1) * 50}% - 1px)`;
    panMark.style.display = pv === 0 ? "none" : "";
    header.style.opacity = p.isAudible(track.id) ? "1" : "0.7";
  };
  refresh();
  return refresh;
}

/** True when a pointer event on a header hit one of its controls (not the header background). */
export function isHeaderControl(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(".mc-tog,.mc-fader,.mc-pan,.mc-pickable");
}

// --- fader helpers: map dB [-60, +6] to [0, 1] with more resolution near 0 dB.
const DB_MIN = -60, DB_MAX = 6;
function dbToPos(db: number): number {
  if (db <= DB_MIN) return 0;
  return Math.pow((db - DB_MIN) / (DB_MAX - DB_MIN), 2.2);
}
function posToDb(p: number): number {
  if (p <= 0.001) return -Infinity;
  const db = DB_MIN + Math.pow(p, 1 / 2.2) * (DB_MAX - DB_MIN);
  return Math.round(db * 2) / 2;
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
