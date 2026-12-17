import type { Player } from "../core/player";
import { h } from "./canvas";

/** dB → 0..1 position on a meter (e.g. the fader's scale, so meter and fader line up). */
export type MeterScale = (db: number) => number;

/** Linear dB scale from -60 to +6 dB. */
export const LINEAR_METER_SCALE: MeterScale = (db) => Math.max(0, Math.min(1, (db + 60) / 66));

export interface LevelMeterOptions {
  player: Player;
  /** Track to meter; omit for the master output. */
  trackId?: string;
  /** `"vertical"`: bars grow upward (a strip). `"horizontal"`: bars grow to the right. Default "vertical". */
  orientation?: "vertical" | "horizontal";
  /** Show one bar per channel (true) or one bar with the loudest channel (false). Default true. */
  stereo?: boolean;
  /** dB → position. Default {@link LINEAR_METER_SCALE}. */
  scale?: MeterScale;
  /** Extra class. */
  className?: string;
}

/** How fast the bar falls, dB per second (rises are instant). */
const FALL_DB_PER_S = 26;
/** Peak-hold line: stays this long, then falls at {@link FALL_DB_PER_S}. */
const HOLD_MS = 1000;
/** The clip mark stays lit this long after the last sample at or over 0 dBFS. */
const CLIP_MS = 2000;
const FLOOR_DB = -120;
/** A gap between frames longer than this means frames were paused (page in the background). */
const GAP_S = 0.25;
/** After such a gap the bars catch up this many times faster than {@link FALL_DB_PER_S}, for {@link CATCH_UP_MS}. */
const CATCH_UP_SPEED = 25;
const CATCH_UP_MS = 300;

const toDb = (lin: number) => (lin > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(lin)) : FLOOR_DB);

/**
 * A level meter (DOM): one bar per channel with a green → yellow → red gradient fixed to the scale (yellow from
 * -12 dB, red from 0 dB), a peak-hold line and a clip mark. Reads {@link Player.getLevel} every animation frame
 * while the player plays and until the bars have fallen; one shared loop per player drives all of its meters. A
 * meter leaves the loop once its element has been removed from the document.
 */
export class LevelMeter {
  readonly el: HTMLElement;
  private bars: { fill: HTMLElement; hold: HTMLElement; db: number; holdDb: number; holdAt: number }[] = [];
  private clipEl: HTMLElement;
  private clipAt = -Infinity;
  private vertical: boolean;
  private scale: MeterScale;
  /** Has been in the document (so leaving it means it was removed, not that it isn't attached yet). */
  connected = false;

  constructor(private opts: LevelMeterOptions) {
    this.vertical = opts.orientation !== "horizontal";
    this.scale = opts.scale ?? LINEAR_METER_SCALE;
    const n = opts.stereo === false ? 1 : 2;
    const yellow = this.scale(-12) * 100, red = this.scale(0) * 100;
    // the gradient is laid over the whole bar and revealed by clip-path, so a colour always sits at the same level
    const gradient = `linear-gradient(to ${this.vertical ? "top" : "right"}, var(--ml-meter-low) ${yellow}%, var(--ml-meter-mid) ${yellow}%, var(--ml-meter-mid) ${red}%, var(--ml-meter-high) ${red}%)`;
    const chans = Array.from({ length: n }, () => {
      const fill = h("div", { class: "ml-meter-fill", style: { background: gradient } });
      const hold = h("div", { class: "ml-meter-hold" });
      this.bars.push({ fill, hold, db: FLOOR_DB, holdDb: FLOOR_DB, holdAt: 0 });
      return h("div", { class: "ml-meter-ch" }, [fill, hold]);
    });
    this.clipEl = h("div", { class: "ml-meter-clip", title: "Clipped (over 0 dBFS); click to reset" });
    this.clipEl.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    this.clipEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.clipAt = -Infinity;
      this.clipEl.classList.remove("ml-on");
    });
    const label = opts.trackId === undefined ? "Output level" : "Track level";
    this.el = h("div", { class: `ml-meter ${this.vertical ? "ml-meter-v" : "ml-meter-h"} ${opts.className ?? ""}`, title: label, attrs: { "aria-hidden": "true" } }, [this.clipEl, h("div", { class: "ml-meter-chs" }, chans)]);
    this.render(true);
    meterLoop(opts.player).add(this);
  }

  /** Read the level and redraw. Returns true while something is still moving (a bar or a hold line above the floor). */
  update(now: number, dt: number): boolean {
    const lv = this.opts.player.getLevel(this.opts.trackId) ?? [0];
    const peaks = this.bars.length === 1 ? [Math.max(...lv)] : this.bars.map((_, i) => lv[Math.min(i, lv.length - 1)] ?? 0);
    let moving = false;
    this.bars.forEach((b, i) => {
      const db = toDb(peaks[i]);
      if (peaks[i] >= 1) this.clipAt = now;
      b.db = Math.max(db, b.db - FALL_DB_PER_S * dt);
      if (db >= b.holdDb) {
        b.holdDb = db;
        b.holdAt = now;
      } else if (now - b.holdAt > HOLD_MS) b.holdDb = Math.max(b.db, b.holdDb - FALL_DB_PER_S * dt);
      if (this.scale(b.holdDb) > 0) moving = true;
    });
    this.render(false, now);
    return moving || now - this.clipAt < CLIP_MS;
  }

  private render(reset: boolean, now = 0) {
    for (const b of this.bars) {
      if (reset) b.db = b.holdDb = FLOOR_DB;
      const pos = this.scale(b.db), hold = this.scale(b.holdDb);
      const cut = ((1 - pos) * 100).toFixed(2) + "%";
      b.fill.style.clipPath = this.vertical ? `inset(${cut} 0 0 0)` : `inset(0 ${cut} 0 0)`;
      b.hold.style[this.vertical ? "bottom" : "left"] = (hold * 100).toFixed(2) + "%";
      b.hold.style.opacity = hold > 0 ? "1" : "0";
    }
    this.clipEl.classList.toggle("ml-on", now - this.clipAt < CLIP_MS);
  }

  /** Drop the bars to the floor (e.g. after a seek). */
  reset(): void {
    this.render(true);
  }

  /** Put the bars, hold lines and clip mark where they come to rest (nothing playing). */
  settle(): void {
    this.clipAt = -Infinity;
    this.render(true);
  }

  /** Stop updating. Removing {@link el} from the document has the same effect. */
  destroy(): void {
    meterLoop(this.opts.player).delete(this);
  }
}

/** One requestAnimationFrame loop per player for all of its meters: runs while playing and until the bars rest. */
class MeterLoop {
  private meters = new Set<LevelMeter>();
  private raf = 0;
  private last = 0;
  private catchUpUntil = 0;
  private unsub: (() => void) | null = null;

  constructor(private player: Player) {}

  /**
   * The page lost focus (switching to another window, which may then cover this one) with nothing playing: put
   * the meters at rest now. Frames stop once the window is covered, and when it comes back the browser first shows
   * the last frame it drew; settling here, while the page still draws, makes that frame already right instead of
   * showing the bars mid-fall and dropping them.
   */
  private onBlur = () => {
    if (this.player.playing || !this.raf) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const m of this.meters) m.settle();
  };

  add(m: LevelMeter) {
    this.meters.add(m);
    if (!this.unsub) {
      const off = this.player.on("play", () => this.start());
      window.addEventListener("blur", this.onBlur);
      this.unsub = () => {
        off();
        window.removeEventListener("blur", this.onBlur);
      };
    }
    if (this.player.playing) this.start();
  }

  delete(m: LevelMeter) {
    this.meters.delete(m);
    if (this.meters.size) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unsub?.();
    this.unsub = null;
  }

  private start() {
    if (this.raf) return;
    this.last = Date.now();
    this.raf = requestAnimationFrame(() => this.tick());
  }

  private tick() {
    this.raf = 0;
    const now = Date.now(); // ms resolution is plenty for meter ballistics (and follows fake clocks in tests)
    const gap = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    // Frames stop while the page is in the background, and coming back the browser first shows the last frame it
    // drew, bars and all. Jumping from there to where they should be by now flashes, and resuming at the normal
    // speed keeps them falling for seconds after the music stopped: they fall fast for a moment instead.
    if (gap > GAP_S) this.catchUpUntil = now + CATCH_UP_MS;
    const step = gap > GAP_S ? 0 : Math.min(0.05, gap);
    const dt = now < this.catchUpUntil ? step * CATCH_UP_SPEED : step;
    let moving = false;
    for (const m of [...this.meters]) {
      if (m.el.isConnected) m.connected = true;
      else if (m.connected) {
        this.delete(m);
        continue;
      }
      if (m.update(now, dt)) moving = true;
    }
    if (this.meters.size && (moving || this.player.playing)) this.raf = requestAnimationFrame(() => this.tick());
  }
}

const loops = new WeakMap<Player, MeterLoop>();
function meterLoop(player: Player): MeterLoop {
  let l = loops.get(player);
  if (!l) loops.set(player, (l = new MeterLoop(player)));
  return l;
}
