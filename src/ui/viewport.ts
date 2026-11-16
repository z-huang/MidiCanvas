import { Emitter } from "../core/emitter";

/** How the view follows the playhead. */
export type FollowMode = "page" | "center" | "off";

export interface ViewportOptions {
  /** Max zoom in px per second. Default 1500. */
  maxPxPerSecond?: number;
  /** Extra time after the end that can be scrolled to (seconds). Default 1. */
  tailPadding?: number;
  /** Follow behaviour while playing. Default "page". */
  follow?: FollowMode;
}

/**
 * Horizontal time window shared by views. Pass the same instance to several views to
 * keep their zoom & scroll in sync.
 */
export class Viewport extends Emitter<{ change: void }> {
  /** Zoom level. */
  pxPerSecond = 100;
  /** Time at the left edge of the content area. */
  scrollTime = 0;
  /** Width of the primary view's content area (px). */
  width = 0;
  /** Timeline length in seconds. */
  duration = 0;
  follow: FollowMode;
  readonly maxPxPerSecond: number;
  readonly tailPadding: number;
  private fitted = false;
  private owner: object | null = null;

  constructor(options: ViewportOptions = {}) {
    super();
    this.maxPxPerSecond = options.maxPxPerSecond ?? 1500;
    this.tailPadding = options.tailPadding ?? 1;
    this.follow = options.follow ?? "page";
  }

  /** Views report their content width; the first reporter is the primary (clamping uses it). */
  reportWidth(view: object, width: number): void {
    this.owner ??= view;
    if (this.owner !== view || width === this.width || width <= 0) return;
    const wasFit = this.fitted;
    this.width = width;
    if (wasFit || this.pxPerSecond < this.minPxPerSecond) this.fit(false);
    else this.clamp();
    this.emit("change", undefined);
  }

  /** Forget the primary view (e.g. on destroy). */
  detach(view: object): void {
    if (this.owner === view) this.owner = null;
  }

  get minPxPerSecond(): number {
    if (!this.width || !this.duration) return 1;
    return Math.min(this.maxPxPerSecond, this.width / (this.duration + this.tailPadding));
  }

  /** Visible end time. */
  get endTime(): number {
    return this.scrollTime + this.width / this.pxPerSecond;
  }

  timeToX(t: number): number {
    return (t - this.scrollTime) * this.pxPerSecond;
  }

  xToTime(x: number): number {
    return this.scrollTime + x / this.pxPerSecond;
  }

  setDuration(d: number): void {
    this.duration = d;
    this.fit(false);
    this.emit("change", undefined);
  }

  /** Zoom so the whole timeline fits. */
  fit(emit = true): void {
    this.pxPerSecond = this.minPxPerSecond;
    this.scrollTime = 0;
    this.fitted = true;
    if (emit) this.emit("change", undefined);
  }

  /** Zoom by `factor` keeping `anchorTime` under the same x. */
  zoom(factor: number, anchorTime = this.scrollTime + this.width / this.pxPerSecond / 2): void {
    const x = this.timeToX(anchorTime);
    const next = Math.max(this.minPxPerSecond, Math.min(this.maxPxPerSecond, this.pxPerSecond * factor));
    if (next === this.pxPerSecond) return;
    this.pxPerSecond = next;
    this.scrollTime = anchorTime - x / next;
    this.fitted = next <= this.minPxPerSecond + 1e-9;
    this.clamp();
    this.emit("change", undefined);
  }

  /** Set zoom & scroll explicitly. */
  setView(scrollTime: number, pxPerSecond = this.pxPerSecond): void {
    this.pxPerSecond = Math.max(this.minPxPerSecond, Math.min(this.maxPxPerSecond, pxPerSecond));
    this.scrollTime = scrollTime;
    this.fitted = false;
    this.clamp();
    this.emit("change", undefined);
  }

  /** Show the range [t0, t1]. */
  showRange(t0: number, t1: number): void {
    if (!this.width) return;
    this.setView(t0, this.width / Math.max(0.01, t1 - t0));
  }

  scrollBy(dx: number): void {
    const prev = this.scrollTime;
    this.scrollTime += dx / this.pxPerSecond;
    this.clamp();
    if (prev !== this.scrollTime) {
      this.fitted = false;
      this.emit("change", undefined);
    }
  }

  private clamp(): void {
    const visible = this.width / this.pxPerSecond;
    const max = Math.max(0, this.duration + this.tailPadding - visible);
    this.scrollTime = Math.max(0, Math.min(max, this.scrollTime));
  }

  /** Keep `time` visible according to {@link follow}. Returns true if the view moved. */
  followTime(time: number): boolean {
    if (this.follow === "off" || !this.width) return false;
    const visible = this.width / this.pxPerSecond;
    if (visible >= this.duration + this.tailPadding - 1e-6) return false;
    const prev = this.scrollTime;
    if (this.follow === "center") {
      this.scrollTime = time - visible / 2;
    } else if (time < this.scrollTime || time > this.scrollTime + visible * 0.95) {
      this.scrollTime = time - visible * 0.05;
    }
    this.clamp();
    if (prev !== this.scrollTime) {
      this.emit("change", undefined);
      return true;
    }
    return false;
  }
}
