import type { Player, Track } from "../core/player";
import type { Note } from "../core/midi";
import type { Unsubscribe } from "../core/emitter";
import { applyThemeVars, parseColor, resolveTheme, toTrackColor, type Theme, type ThemeInput, type TrackColor } from "./theme";
import { injectStyles } from "./styles";
import { Viewport, type FollowMode } from "./viewport";
import { computeGrid, type GridDetail, type GridSpec, type TimeUnit } from "./grid";
import { h } from "./canvas";
import { openColorPopover } from "./colorpicker";

/** Options shared by every view. */
export interface BaseViewOptions {
  /** The player to visualise. Required. */
  player: Player;
  /** Share zoom/scroll with other views by passing the same instance. Default: a new one. */
  viewport?: Viewport;
  /** Theme preset or overrides. Default "dark". */
  theme?: ThemeInput;
  /** Ruler/grid unit. Default "auto". */
  timeUnit?: TimeUnit;
  /** Max grid lines per beat. Default 4. */
  gridSubdivision?: number;
  /** Draw the time grid in lanes / piano roll. Default true. */
  showGrid?: boolean;
  /** Finest grid level drawn: "bar" | "beat" | "sub". Default "sub" (density still adapts to zoom). */
  gridDetail?: GridDetail;
  /** Show the ruler. Default true. */
  showRuler?: boolean;
  /** Ruler height in px. Default 34. */
  rulerHeight?: number;
  /** Click/drag on the ruler or empty lane area to seek. Default true. */
  clickToSeek?: boolean;
  /**
   * Mouse-wheel behaviour: `"modifier"` (default) = ctrl/⌘+wheel zooms, shift+wheel / trackpad
   * horizontal swipe scrolls; `"always"` = plain wheel zooms; `"off"` = no wheel handling.
   */
  wheelZoom?: "modifier" | "always" | "off";
  /** Playhead follow mode while playing. Default "anchor". Ignored if `viewport` is passed. */
  follow?: FollowMode;
  /** Playhead x for `follow: "anchor"` (fraction of width). Default 0.25. Ignored if `viewport` is passed. */
  followAnchor?: number;
  /** Show the playhead line. Default true. */
  showPlayhead?: boolean;
  /**
   * Track color: return a CSS color or a `{base, light}` pair. Default: theme palette by index
   * (or the track's own `color`).
   */
  trackColor?: (track: Track, index: number, theme: Theme) => string | TrackColor | undefined;
  /**
   * Static track colors: an array (by track index; MIDI lanes first, then audio) or a map keyed by
   * track id (`"midi-0"`, `"audio-1"`) or track name. Entries are CSS colors or `{ base, light }`.
   */
  trackColors?: TrackColorMap;
  /**
   * Click a track's color strip / legend dot to pick a color. `true` / `"popover"` opens an in-page
   * picker at the click position; `"native"` uses the browser's `<input type="color">` (on macOS
   * Chrome that opens the system panel, which can't be positioned); `false` disables. Default true.
   */
  colorPicker?: boolean | "popover" | "native";
  /**
   * Fade / pop-in duration (ms) for notes added at runtime with `player.appendNotes()` (e.g. a model
   * streaming its output). 0 = no animation. Default 450.
   */
  noteAnimation?: number;
  /**
   * Duration (ms) of the animation when a track is added at runtime (e.g. `player.appendNotes()` meeting a new
   * instrument). Arrangement: the track area grows smoothly to its new height and the new row fades in.
   * Piano roll / falling notes: the new legend chip fades in and the legend height eases if it wraps.
   * 0 = instant. Default 320.
   */
  trackAnimation?: number;
  /** Don't wrap in a themed `.mc-root` (used when embedding in a composite). */
  embedded?: boolean;
  /** Inject the default stylesheet. Default true. */
  injectCSS?: boolean;
  /** Extra class on the root element. */
  className?: string;
}

/** Static color assignment: array by track index, or map by id / name. */
export type TrackColorMap = (string | TrackColor | null | undefined)[] | Record<string, string | TrackColor>;

/**
 * Resolve a track's colors. Precedence: `trackColor()` function → `track.color`
 * (overrides / `setTrackColor`) → `trackColors` (id, then name, then index) → theme palette.
 */
export function trackColorOf(track: Track, index: number, theme: Theme, fn?: BaseViewOptions["trackColor"], colors?: TrackColorMap): TrackColor {
  let fromMap: string | TrackColor | null | undefined;
  if (Array.isArray(colors)) fromMap = colors[index];
  else if (colors) fromMap = colors[track.id] ?? colors[track.name];
  const c = fn?.(track, index, theme) ?? track.color ?? fromMap ?? theme.palette[index % theme.palette.length];
  return toTrackColor(c, theme);
}

/**
 * Base class: handles theme, viewport, player subscriptions, wheel/seek interaction,
 * resize observation and a frame-coalesced redraw loop. Subclasses implement `layout()`,
 * `draw()` and optionally `drawFrame(time)` (called every frame while playing).
 */
export abstract class BaseView {
  readonly root: HTMLElement;
  readonly player: Player;
  readonly viewport: Viewport;
  theme: Theme;
  protected opts: BaseViewOptions;
  protected subs: Unsubscribe[] = [];
  protected grid: GridSpec = { lines: [] };
  private rafId = 0;
  private dirty = false;
  private ro: ResizeObserver;
  protected destroyed = false;

  constructor(protected container: HTMLElement, opts: BaseViewOptions) {
    injectStyles(opts.injectCSS ?? true);
    this.opts = opts;
    this.player = opts.player;
    this.theme = resolveTheme(opts.theme);
    this.viewport = opts.viewport ?? new Viewport({ follow: opts.follow, followAnchor: opts.followAnchor });
    this.root = h("div", { class: (opts.embedded ? "" : "mc-root ") + (opts.className ?? "") });
    if (!opts.embedded) {
      applyThemeVars(this.root, this.theme);
      this.root.tabIndex = 0;
    }
    container.append(this.root);

    this.subs.push(
      this.viewport.on("change", () => this.invalidate()),
      this.player.on("load", () => this.onLoad()),
      this.player.on("mixer", () => this.invalidate()),
      this.player.on("trackchange", () => { this.rebuild(); this.syncDuration(); this.relayout(); }),
      this.player.on("grid", () => { this.rebuild(); this.syncDuration(); this.relayout(); }),
      this.player.on("timeupdate", ({ time }) => this.onTime(time)),
      this.player.on("tracks", ({ added }) => { this.onTrackAdded(added); this.syncDuration(); }),
      this.player.on("notes", ({ trackId, notes }) => { this.onNotes(trackId, notes); this.syncDuration(); }),
      this.player.on("audio", ({ trackId }) => { this.onAudio(trackId); this.syncDuration(); }),
    );
    this.ro = new ResizeObserver(() => this.relayout());
    queueMicrotask(() => !this.destroyed && this.ro.observe(this.root));
    // Mounted on a player that already has content: render it once subclasses finish constructing.
    if (this.player.tracks.length) queueMicrotask(() => !this.destroyed && this.onLoad());
  }

  /** Effective time unit. */
  protected get unit(): "bars" | "beats" | "seconds" {
    const p = this.player;
    const u = this.opts.timeUnit ?? "auto";
    if (u === "seconds") return u;
    // "auto" follows the player's beat source; an explicit unit falls back when its source has no data
    const want = u === "auto" ? p.resolveBeatSource() : u === "beats" ? "beats" : "midi";
    if (want === "beats" && p.beatGrid) return "beats";
    if (want === "midi" && p.hasMidiTempo) return "bars";
    if (u !== "auto") return p.beatGrid ? "beats" : p.hasMidiTempo ? "bars" : "seconds";
    return "seconds";
  }

  protected colorOf(track: Track): TrackColor {
    return trackColorOf(track, this.player.tracks.indexOf(track), this.theme, this.opts.trackColor, this.opts.trackColors);
  }

  protected onLoad(): void {
    this.rebuild();
    this.viewport.setExtent(this, this.contentEnd(), "fit");
    this.relayout();
  }

  /** How far this view's drawn content reaches (seconds). Default: the song length. */
  protected contentEnd(): number {
    return this.player.duration;
  }

  /** Keep the viewport's length in step with content that grows at runtime. */
  protected syncDuration(): void {
    // Length unknown: show 0 → end of the content (incl. e.g. bar-snapped clip boxes), easing as it grows.
    // Length known (`minDuration`): `player.duration` stays at it, so nothing changes.
    // A view the user has zoomed into keeps its zoom.
    this.viewport.setExtent(this, this.contentEnd(), "grow", 600);
  }



  /** A lane was added at runtime. Default: rebuild. */
  protected onTrackAdded(_track: Track): void {
    this.rebuild();
    this.relayout();
  }

  /** Notes were appended to a lane at runtime. Default: redraw. Override to update caches first. */
  protected onNotes(_trackId: string, _notes: Note[]): void {
    this.invalidate();
  }

  /** Audio was appended to a streaming audio track. Default: redraw. */
  protected onAudio(_trackId: string): void {
    this.invalidate();
  }

  private animating = false;
  /** Ask for another redraw next frame (call from `draw()` while a custom animation is running). */
  protected keepAnimating(): void {
    this.animating = true;
  }
  /**
   * Appear-animation progress of a note: 0 → 1 over {@link BaseViewOptions.noteAnimation} ms after it was
   * appended, 1 for loaded notes. While any drawn note is < 1, the view keeps redrawing.
   */
  protected appear(note: Note): number {
    const ms = this.opts.noteAnimation ?? 450;
    if (ms <= 0) return 1;
    const age = this.player.noteAge(note);
    if (age >= ms) return 1;
    this.animating = true;
    return Math.max(0, age / ms);
  }

  private lastTime = -1;
  protected onTime(time: number): void {
    this.lastTime = time;
    if (this.player.playing) this.viewport.followTime(time);
    this.drawFrame(time);
  }

  /** Re-measure and redraw. */
  relayout(): void {
    if (this.destroyed) return;
    this.layout();
    this.invalidate();
  }

  /** Schedule a redraw on the next frame. */
  invalidate(): void {
    if (this.dirty || this.destroyed) return;
    this.dirty = true;
    this.rafId = requestAnimationFrame(() => {
      this.dirty = false;
      this.animating = false;
      this.grid = computeGrid(this.viewport, this.player.tempoMap, this.unit, this.opts.gridSubdivision ?? 4, 44, this.player.beatGrid, this.contentWidth);
      this.draw();
      this.drawFrame(this.lastTime >= 0 ? this.lastTime : this.player.currentTime);
      if (this.animating) this.invalidate();
    });
  }

  /** Change theme at runtime. */
  setTheme(theme: ThemeInput): void {
    this.theme = resolveTheme(theme);
    if (!this.opts.embedded) applyThemeVars(this.root, this.theme);
    this.rebuild();
    this.relayout();
  }

  /** Rebuild DOM (tracks changed). */
  protected abstract rebuild(): void;
  /** Measure DOM, resize canvases, report widths. */
  /**
   * This view's own content-area width (px). It can differ from `viewport.width` when the viewport is
   * shared with a view whose header/keyboard is a different width; use it for culling and visibility.
   */
  protected get contentWidth(): number {
    return this.ownContentWidth || this.viewport.width;
  }
  protected ownContentWidth = 0;

  protected abstract layout(): void;
  /** Full static redraw. */
  protected abstract draw(): void;
  /** Per-frame overlay (playhead etc.). */
  protected drawFrame(_time: number): void {}

  /** Open a color picker for a track at the click position (used by color strips / legend dots). */
  protected pickColor(track: Track, anchor: HTMLElement, ev?: MouseEvent): void {
    const r = anchor.getBoundingClientRect();
    const x = ev && (ev.clientX || ev.clientY) ? ev.clientX : r.left;
    const y = ev && (ev.clientX || ev.clientY) ? ev.clientY : r.bottom;
    if (this.opts.colorPicker === "native") {
      const input = document.createElement("input");
      input.type = "color";
      input.value = toHex(this.colorOf(track).base);
      input.style.cssText = `position:fixed;opacity:0;pointer-events:none;width:1px;height:1px;left:${x}px;top:${y}px`;
      document.body.append(input);
      input.addEventListener("input", () => this.player.setTrackColor(track.id, input.value));
      input.addEventListener("change", () => input.remove());
      input.addEventListener("blur", () => setTimeout(() => input.remove(), 0));
      input.click();
      return;
    }
    openColorPopover({
      value: this.colorOf(track).base,
      x,
      y,
      theme: this.theme,
      onInput: (hex) => this.player.setTrackColor(track.id, hex),
    });
  }

  /**
   * Attach wheel zoom/scroll + click-to-seek to an element whose left edge is time `scrollTime`.
   * `onClickEmpty` receives the time (return true to suppress seeking).
   */
  protected bindTimeline(el: HTMLElement, options: { seek?: boolean; scrub?: boolean; onClick?: (time: number, ev: PointerEvent) => boolean | void } = {}): void {
    const mode = this.opts.wheelZoom ?? "modifier";
    if (mode !== "off") {
      el.addEventListener(
        "wheel",
        (ev) => {
          const rect = el.getBoundingClientRect();
          const x = ev.clientX - rect.left;
          const zoom = mode === "always" ? !ev.shiftKey : ev.ctrlKey || ev.metaKey;
          if (zoom) {
            ev.preventDefault();
            const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
            this.viewport.zoom(Math.exp(-dy * 0.0025), this.viewport.xToTime(x));
            return;
          }
          const dx = ev.shiftKey && !ev.deltaX ? ev.deltaY : ev.deltaX;
          if (Math.abs(dx) > Math.abs(ev.shiftKey ? 0 : ev.deltaY) * 0.5 && dx !== 0) {
            ev.preventDefault();
            this.viewport.scrollBy(dx);
          }
        },
        { passive: false },
      );
    }
    if (options.seek === false || this.opts.clickToSeek === false) {
      if (options.onClick) el.addEventListener("pointerdown", (ev) => {
        const rect = el.getBoundingClientRect();
        options.onClick!(this.viewport.xToTime(ev.clientX - rect.left), ev);
      });
      return;
    }
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const rect = el.getBoundingClientRect();
      const t = this.viewport.xToTime(ev.clientX - rect.left);
      if (options.onClick?.(t, ev) === true) return;
      this.player.seek(t);
      if (!options.scrub) return;
      el.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent) => this.player.seek(this.viewport.xToTime(e.clientX - rect.left));
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    });
  }

  /** Remove DOM and listeners. */
  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.ro.disconnect();
    this.subs.forEach((u) => u());
    this.viewport.detach(this);
    this.root.remove();
  }
}

function toHex(c: string): string {
  return "#" + parseColor(c).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}
