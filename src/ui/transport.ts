import type { Player, TempoSource } from "../core/player";
import type { Unsubscribe } from "../core/emitter";
import type { FollowMode, Viewport } from "./viewport";
import { formatTime, h, icons } from "./canvas";

/** Built-in transport items. */
export type TransportItem =
  | "play"
  | "stop"
  | "rewind"
  | "time"
  | "position"
  | "tempo"
  | "title"
  | "status"
  | "spacer"
  | "loop"
  | "follow"
  | "zoomIn"
  | "zoomOut"
  | "fit";

export interface TransportOptions {
  player: Player;
  /** Needed for zoom/fit/follow buttons. */
  viewport?: Viewport;
  /**
   * Items in order. Strings are built-ins; elements are inserted as-is.
   * Default: `["play", "stop", "time", "position", "title", "status", "follow", "fit"]`.
   */
  items?: (TransportItem | HTMLElement)[];
  /** Extra class. */
  className?: string;
  /** Title text (default: player title). */
  title?: string;
  /**
   * Where the `"tempo"` item reads the BPM: `"midi"` (tempo map), `"beats"` (spacing of the beat grid)
   * or `"auto"` (beat grid if set, else MIDI). Hidden when the source has no data. Default "auto".
   */
  tempoSource?: TempoSource;
}

/** Default transport layout. */
export const DEFAULT_TRANSPORT_ITEMS: TransportItem[] = ["play", "stop", "time", "position", "title", "status", "follow", "fit"];

/** Play/stop/time toolbar. Can be placed anywhere (`.el`). */
export class TransportBar {
  readonly el: HTMLElement;
  private subs: Unsubscribe[] = [];
  private timeEl?: HTMLElement;
  private posEl?: HTMLElement;
  private tempoEl?: HTMLElement;
  private titleEl?: HTMLElement;
  private playBtn?: HTMLButtonElement;
  private statusEl?: HTMLElement;
  private followBtn?: HTMLButtonElement;
  private lastFollow: FollowMode = "anchor";
  private loopBtn?: HTMLButtonElement;

  constructor(private opts: TransportOptions) {
    const p = opts.player;
    this.el = h("div", { class: "mc-transport " + (opts.className ?? "") });
    const vp = opts.viewport;
    for (const item of opts.items ?? DEFAULT_TRANSPORT_ITEMS) {
      if (item instanceof HTMLElement) { this.el.append(item); continue; }
      switch (item) {
        case "play":
          this.playBtn = btn(icons.play, "Play / pause (space)", () => void p.toggle(), "mc-btn-play");
          this.el.append(this.playBtn);
          break;
        case "stop":
          this.el.append(btn(icons.stop, "Stop", () => p.stop()));
          break;
        case "rewind":
          this.el.append(btn(icons.rewind, "Back to start", () => p.seek(0)));
          break;
        case "time":
          this.el.append((this.timeEl = h("span", { class: "mc-time" })));
          break;
        case "position":
          this.el.append((this.posEl = h("span", { class: "mc-time" })));
          break;
        case "tempo":
          this.el.append((this.tempoEl = h("span", { class: "mc-time mc-tempo" })));
          break;
        case "title":
          this.el.append((this.titleEl = h("div", { class: "mc-title" })));
          break;
        case "status":
          this.el.append((this.statusEl = h("div", { class: "mc-status" })));
          break;
        case "spacer":
          this.el.append(h("div", { class: "mc-spacer" }));
          break;
        case "loop":
          this.loopBtn = btn(icons.loop, "Loop", () => { p.loop = !p.loop; this.refresh(); });
          this.el.append(this.loopBtn);
          break;
        case "follow":
          if (!vp) break;
          this.followBtn = btn(icons.follow, "Follow playhead", () => { if (vp.follow !== "off") this.lastFollow = vp.follow; vp.follow = vp.follow === "off" ? this.lastFollow : "off"; this.refresh(); });
          this.el.append(this.followBtn);
          break;
        case "zoomIn":
          if (vp) this.el.append(btn(icons.zoomIn, "Zoom in (⌘/ctrl + wheel)", () => vp.zoom(1.5)));
          break;
        case "zoomOut":
          if (vp) this.el.append(btn(icons.zoomOut, "Zoom out", () => vp.zoom(1 / 1.5)));
          break;
        case "fit":
          if (vp) this.el.append(btn(icons.fit, "Zoom to fit", () => vp.fit()));
          break;
      }
    }
    this.subs.push(
      p.on("timeupdate", ({ time }) => this.updateTime(time)),
      p.on("play", () => this.refresh()),
      p.on("pause", () => this.refresh()),
      p.on("load", () => this.refresh()),
      p.on("grid", () => this.refresh()),
      p.on("status", ({ status, message }) => this.setStatus(status === "loading" ? message ?? "Loading…" : "", false)),
      p.on("error", ({ error }) => this.setStatus(String((error as Error)?.message ?? error), true)),
    );
    this.refresh();
  }

  private setStatus(text: string, isError: boolean) {
    if (!this.statusEl) return;
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle("mc-error", isError);
  }

  private updateTime(time: number) {
    const p = this.opts.player;
    if (this.timeEl) this.timeEl.innerHTML = `<b>${formatTime(time)}</b> / ${formatTime(p.duration)}`;
    if (this.posEl) {
      const pos = p.positionAt(time);
      if (p.hasBars && pos.bar > 0) {
        this.posEl.textContent = `${pos.bar}.${pos.beat}`;
        this.posEl.style.display = "";
      } else this.posEl.style.display = "none";
    }
    if (this.tempoEl) {
      const bpm = p.bpmAt(time, this.tempoSource);
      this.tempoEl.style.display = bpm === null ? "none" : "";
      if (bpm !== null) this.tempoEl.textContent = `${Math.round(bpm)} BPM`;
    }
  }

  /** Current tempo source of the `"tempo"` item (see {@link TransportOptions.tempoSource}). */
  get tempoSource(): TempoSource {
    return this.opts.tempoSource ?? "auto";
  }
  set tempoSource(source: TempoSource) {
    this.opts.tempoSource = source;
    this.refresh();
  }

  /** Re-sync button states. */
  refresh(): void {
    const p = this.opts.player;
    if (this.playBtn) this.playBtn.innerHTML = p.playing ? icons.pause : icons.play;
    if (this.titleEl) {
      const t = this.opts.title ?? p.title;
      this.titleEl.textContent = t;
      this.titleEl.title = t;
    }
    this.followBtn?.classList.toggle("mc-on", this.opts.viewport?.follow !== "off");
    this.loopBtn?.classList.toggle("mc-on", p.loop);
    this.updateTime(p.currentTime);
  }

  destroy(): void {
    this.subs.forEach((u) => u());
    this.el.remove();
  }
}

function btn(icon: string, title: string, onClick: () => void, extra = ""): HTMLButtonElement {
  const b = h("button", { class: "mc-btn " + extra, title, attrs: { type: "button", "aria-label": title } });
  b.innerHTML = icon;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}
