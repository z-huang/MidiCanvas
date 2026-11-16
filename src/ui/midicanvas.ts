import { Player, type PlayerSource, type Track } from "../core/player";
import type { AudioEngine } from "../core/engine";
import type { MidiTrackData } from "../core/midi";
import type { BeatGridInput } from "../core/beatgrid";
import { ArrangementView, type ArrangementViewOptions } from "./arrangement";
import { PianoRollView, type PianoRollViewOptions } from "./pianoroll";
import { TransportBar, type TransportItem } from "./transport";
import { Viewport, type FollowMode } from "./viewport";
import { applyThemeVars, resolveTheme, type Theme, type ThemeInput, type TrackColor } from "./theme";
import { injectStyles } from "./styles";
import { h } from "./canvas";
import type { GridDetail, TimeUnit } from "./grid";
import type { BaseViewOptions, TrackColorMap } from "./view";

/**
 * Layout presets.
 * - `"tracks"`: one row per track (MIDI clips + audio waveforms). Layouts 1 & 2.
 * - `"pianoroll"`: all MIDI tracks on one piano roll, colored per track. Layout 3.
 * - `"tracks+pianoroll"`: tracks on top, piano roll of the selected track below (the reference screenshot).
 */
export type LayoutName = "tracks" | "pianoroll" | "tracks+pianoroll";

/** Options for {@link MidiCanvas} / {@link createMidiCanvas}. */
export interface MidiCanvasOptions extends PlayerSource {
  /** Layout preset. Default "tracks". */
  layout?: LayoutName;
  /** Bring your own player (otherwise one is created). */
  player?: Player;
  /** Engine for a newly created player. Default: shared engine. */
  engine?: AudioEngine;
  /** Theme preset or overrides. Default "dark". */
  theme?: ThemeInput;
  /** Transport: `false` hides it; an array customises the items. Default true. */
  transport?: boolean | (TransportItem | HTMLElement)[];
  /** Shared view options. */
  timeUnit?: TimeUnit;
  /** Playhead follow mode while playing. Default "anchor". */
  follow?: FollowMode;
  /** Playhead x for `follow: "anchor"`, as a fraction of the view width. Default 0.25. */
  followAnchor?: number;
  /** Glide time constant (seconds) when the playhead is right of the anchor; larger = slower. Default 1. */
  followCatchUp?: number;
  /** Per-track color function (highest precedence). */
  trackColor?: (track: Track, index: number, theme: Theme) => string | TrackColor | undefined;
  /** Static track colors: array by track index, or map by track id / name. */
  trackColors?: TrackColorMap;
  /** Click color strips / legend dots to pick colors (`"native"` = browser input). Default true. */
  colorPicker?: boolean | "popover" | "native";
  /** Show the time grid in lanes and piano roll. Default true. */
  showGrid?: boolean;
  /** Finest grid level: "bar" | "beat" | "sub". Default "sub". */
  gridDetail?: GridDetail;
  /** Max grid lines per beat. Default 4. */
  gridSubdivision?: number;
  /** Show rulers. Default true. */
  showRuler?: boolean;
  wheelZoom?: "modifier" | "always" | "off";
  /** Space = play/pause, Home = rewind, ←/→ = ±2 s, +/- = zoom, 0 = fit (when the widget has focus). Default true. */
  keyboardShortcuts?: boolean;
  /** Loop playback. Default false. */
  loop?: boolean;
  /** Options forwarded to the {@link ArrangementView}. */
  tracks?: Partial<ArrangementViewOptions>;
  /** Options forwarded to the {@link PianoRollView}. */
  pianoRoll?: Partial<PianoRollViewOptions>;
  /** "tracks+pianoroll": what the bottom roll shows initially. Default "selected". */
  detailMode?: "selected" | "all";
  /** Extra class on the root. */
  className?: string;
  /** Called after content loads. */
  onLoad?: (mc: MidiCanvas) => void;
  /** Called on load / playback errors. Default: console.error. */
  onError?: (error: unknown) => void;
}

/**
 * Batteries-included widget: player + transport + views in one themed box.
 *
 * ```ts
 * const mc = createMidiCanvas("#demo", { midi: "song.mid", layout: "tracks+pianoroll" });
 * ```
 */
export class MidiCanvas {
  readonly root: HTMLElement;
  readonly player: Player;
  readonly viewport: Viewport;
  readonly theme: Theme;
  transport: TransportBar | null = null;
  arrangement: ArrangementView | null = null;
  pianoRoll: PianoRollView | null = null;
  /** Resolves once the initial content is loaded. */
  readonly ready: Promise<void>;
  private ownsPlayer: boolean;
  private detailMode: "selected" | "all";
  private crumb?: HTMLElement;
  private seg?: HTMLElement;
  private unsubs: (() => void)[] = [];

  constructor(container: HTMLElement | string, readonly options: MidiCanvasOptions = {}) {
    const host = typeof container === "string" ? document.querySelector<HTMLElement>(container) : container;
    if (!host) throw new Error(`[midicanvas] container not found: ${container}`);
    injectStyles(true);
    this.theme = resolveTheme(options.theme);
    this.root = h("div", { class: "mc-root " + (options.className ?? "") });
    applyThemeVars(this.root, this.theme);
    this.root.tabIndex = 0;
    host.append(this.root);

    this.ownsPlayer = !options.player;
    this.player = options.player ?? new Player({ engine: options.engine, loop: options.loop });
    this.viewport = new Viewport({ follow: options.follow, followAnchor: options.followAnchor, followCatchUp: options.followCatchUp });
    this.detailMode = options.detailMode ?? "selected";
    const layout = options.layout ?? "tracks";

    const shared = {
      player: this.player,
      viewport: this.viewport,
      theme: this.theme,
      embedded: true,
      timeUnit: options.timeUnit,
      trackColor: options.trackColor,
      trackColors: options.trackColors,
      colorPicker: options.colorPicker,
      showGrid: options.showGrid,
      gridDetail: options.gridDetail,
      gridSubdivision: options.gridSubdivision,
      showRuler: options.showRuler,
      wheelZoom: options.wheelZoom,
    };

    const transportItems = Array.isArray(options.transport) ? options.transport : undefined;
    if (options.transport !== false) {
      this.transport = new TransportBar({
        player: this.player,
        viewport: this.viewport,
        items: transportItems ?? (layout === "pianoroll" ? undefined : ["play", "stop", "time", "spacer", "fit"]),
      });
    }

    if (layout === "pianoroll") {
      if (this.transport) this.root.append(h("div", { class: "mc-section" }, [this.transport.el]));
      const sec = h("div", { class: "mc-section" });
      this.root.append(sec);
      this.pianoRoll = new PianoRollView(sec, { ...shared, ...options.pianoRoll });
    } else {
      const top = h("div", { class: "mc-section" });
      this.root.append(top);
      const userSelect = options.tracks?.onTrackSelect;
      this.arrangement = new ArrangementView(top, {
        ...shared,
        corner: this.transport ? (el) => el.append(this.transport!.el) : undefined,
        ...options.tracks,
        onTrackSelect: (t) => {
          this.syncDetail();
          userSelect?.(t);
        },
      });
      if (this.transport) this.transport.el.style.cssText = "background:transparent;padding:0;height:100%;flex:1;min-width:0";
      if (layout === "tracks+pianoroll") {
        const bottom = h("div", { class: "mc-section" });
        this.root.append(bottom);
        this.pianoRoll = new PianoRollView(bottom, {
          ...shared,
          topBar: this.buildDetailBar(),
          height: 320,
          ...options.pianoRoll,
        });
      }
    }

    if (options.keyboardShortcuts !== false) this.bindKeys();
    const onLoaded = () => {
      if (this.arrangement && !this.arrangement.selectedTrack) {
        const first = this.player.tracks.find((t) => t.kind === "midi");
        if (first && layout === "tracks+pianoroll") this.arrangement.select(first.id, false);
      }
      this.syncDetail();
    };
    // Bring-your-own player that is already loaded: sync after the views render it.
    if (this.player.tracks.length) queueMicrotask(onLoaded);
    this.unsubs.push(
      this.player.on("load", onLoaded),
      this.player.on("error", ({ error }) => (options.onError ?? ((e) => console.error("[midicanvas]", e)))(error)),
    );

    const hasSource = options.midi !== undefined || (options.audio?.length ?? 0) > 0;
    this.ready = hasSource
      ? this.load(options).then(() => options.onLoad?.(this))
      : Promise.resolve();
    this.ready.catch(() => {});
  }

  /** Load new content (replaces current). */
  load(source: PlayerSource): Promise<void> {
    return this.player.load(source);
  }

  play() { return this.player.play(); }
  pause() { this.player.pause(); }
  toggle() { return this.player.toggle(); }
  seek(time: number) { this.player.seek(time); }

  /** Change a track's color (`undefined` resets to the palette / `trackColors`). */
  setTrackColor(trackId: string, color: string | TrackColor | undefined): void {
    this.player.setTrackColor(trackId, color);
  }

  /** Set or clear explicit beat / downbeat times for the ruler and grid. */
  setBeatGrid(grid: BeatGridInput | null): void {
    this.player.setBeatGrid(grid);
  }

  /** Show / hide the time grid in all views. */
  setShowGrid(show: boolean): void {
    this.updateViews({ showGrid: show });
  }

  /** Show / hide the time ruler (the time row above lanes / piano roll) in all views. */
  setShowRuler(show: boolean): void {
    this.updateViews({ showRuler: show });
  }

  /**
   * Update options shared by all views at runtime, e.g.
   * `mc.updateViews({ timeUnit: "seconds", gridDetail: "beat", trackColors: [...] })`.
   */
  updateViews(patch: Partial<Omit<BaseViewOptions, "player" | "viewport" | "embedded">>): void {
    this.arrangement?.update(patch);
    this.pianoRoll?.update(patch);
  }

  /** "tracks+pianoroll": switch bottom roll between the selected track and all tracks. */
  setDetailMode(mode: "selected" | "all"): void {
    this.detailMode = mode;
    this.syncDetail();
  }

  private buildDetailBar(): HTMLElement {
    this.crumb = h("div", { class: "mc-crumb" });
    this.seg = h("div", { class: "mc-seg" });
    for (const [mode, label] of [["selected", "Selected"], ["all", "All tracks"]] as const) {
      const b = h("button", { text: label, attrs: { type: "button", "data-mode": mode } });
      b.onclick = () => this.setDetailMode(mode);
      this.seg.append(b);
    }
    return h("div", { class: "mc-pr-bar" }, [this.crumb, this.seg]);
  }

  private syncDetail() {
    const pr = this.pianoRoll;
    if (!pr || !this.arrangement || !this.crumb) return;
    const sel = this.arrangement.selectedTrack;
    const all = this.detailMode === "all" || !sel || sel.kind !== "midi";
    pr.update({ tracks: all ? undefined : [sel!.id], focusTrackId: sel?.id ?? null, keyLabels: !all && (sel as MidiTrackData).isDrum ? "all" : "c" });
    this.seg?.querySelectorAll("button").forEach((b) => b.classList.toggle("mc-on", (b as HTMLElement).dataset.mode === (all ? "all" : "selected")));
    const title = this.player.title;
    const label = all ? "All tracks" : sel!.name;
    this.crumb.innerHTML = "";
    if (title) this.crumb.append(title, h("span", { text: "/" }));
    this.crumb.append(label);
  }

  private bindKeys() {
    this.root.addEventListener("keydown", (ev) => {
      if ((ev.target as HTMLElement).closest("input,textarea,select")) return;
      const p = this.player;
      switch (ev.key) {
        case " ": ev.preventDefault(); void p.toggle(); break;
        case "Home": ev.preventDefault(); p.seek(0); break;
        case "ArrowLeft": ev.preventDefault(); p.seek(p.currentTime - 2); break;
        case "ArrowRight": ev.preventDefault(); p.seek(p.currentTime + 2); break;
        case "+": case "=": this.viewport.zoom(1.5); break;
        case "-": this.viewport.zoom(1 / 1.5); break;
        case "0": this.viewport.fit(); break;
      }
    });
    // clicking anywhere focuses the widget so shortcuts work
    this.root.addEventListener("pointerdown", () => this.root.focus({ preventScroll: true }));
  }

  /** Change theme at runtime. */
  setTheme(theme: ThemeInput): void {
    const t = resolveTheme(theme);
    (this as { theme: Theme }).theme = t;
    applyThemeVars(this.root, t);
    this.arrangement?.setTheme(t);
    this.pianoRoll?.setTheme(t);
  }

  destroy(): void {
    this.unsubs.forEach((u) => u());
    this.transport?.destroy();
    this.arrangement?.destroy();
    this.pianoRoll?.destroy();
    if (this.ownsPlayer) this.player.destroy();
    this.root.remove();
  }
}

/** Create a {@link MidiCanvas}. `container` can be an element or a CSS selector. */
export function createMidiCanvas(container: HTMLElement | string, options: MidiCanvasOptions = {}): MidiCanvas {
  return new MidiCanvas(container, options);
}
