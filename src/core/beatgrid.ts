/**
 * User-supplied beat / downbeat times (seconds), e.g. from a beat tracker or from model output.
 * When set on a {@link Player}, rulers, grids, bar.beat displays and clip snapping use it instead
 * of the MIDI tempo map.
 */
export interface BeatGridInput {
  /** Beat times in seconds (may include the downbeats). */
  beats?: number[];
  /** Downbeat (bar start) times in seconds. */
  downbeats?: number[];
  /**
   * If only `downbeats` is given, fill in this many evenly spaced beats per bar.
   * Ignored when `beats` is given. Default: no interpolated beats.
   */
  beatsPerBar?: number;
  /** Number of the first downbeat's bar. Default 1. */
  firstBar?: number;
}

/** One line of a beat grid. */
export interface BeatGridLine {
  time: number;
  /** 0 = downbeat, 1 = beat, 2 = subdivision. */
  level: 0 | 1 | 2;
  /** Bar number (downbeats) or beat number (beats-only grids). */
  label?: string;
}

const EPS = 1e-3;

/** Grid built from explicit beat / downbeat times. */
export class BeatGrid {
  /** Sorted downbeats (seconds). */
  readonly downbeats: number[];
  /** Sorted beats that are not downbeats. */
  readonly beats: number[];
  /** All beats incl. downbeats, sorted. */
  readonly allBeats: number[];
  readonly firstBar: number;

  constructor(input: BeatGridInput) {
    const clean = (a?: number[]) => [...new Set((a ?? []).filter((t) => Number.isFinite(t) && t >= 0))].sort((x, y) => x - y);
    this.downbeats = clean(input.downbeats);
    let beats = clean(input.beats);
    if (!beats.length && this.downbeats.length >= 2 && (input.beatsPerBar ?? 0) > 1) {
      const n = input.beatsPerBar!;
      for (let i = 0; i < this.downbeats.length - 1; i++) {
        const a = this.downbeats[i], b = this.downbeats[i + 1];
        for (let k = 1; k < n; k++) beats.push(a + ((b - a) * k) / n);
      }
    }
    // beats within EPS of a downbeat are that downbeat (keep the downbeat's exact time, no near-duplicate)
    this.beats = beats.filter((b) => !this.isDownbeat(b));
    this.allBeats = clean([...this.beats, ...this.downbeats]);
    this.firstBar = input.firstBar ?? 1;
  }

  /** True if anything was supplied. */
  get isEmpty(): boolean {
    return !this.downbeats.length && !this.allBeats.length;
  }

  get hasBars(): boolean {
    return this.downbeats.length > 0;
  }

  private isDownbeat(t: number): boolean {
    const i = upperBound(this.downbeats, t + EPS) - 1;
    return i >= 0 && Math.abs(this.downbeats[i] - t) < EPS;
  }

  /** Average spacing between consecutive downbeats (or beats) near `t`. */
  spacingAt(t: number, which: "bar" | "beat"): number {
    const arr = which === "bar" ? this.downbeats : this.allBeats;
    if (arr.length < 2) return Infinity;
    let i = Math.max(0, Math.min(arr.length - 2, upperBound(arr, t) - 1));
    return arr[i + 1] - arr[i];
  }

  /** Local tempo (BPM) at `t` from the spacing of the surrounding beats; NaN with fewer than 2 beats. */
  bpmAt(t: number): number {
    const s = this.spacingAt(t, "beat");
    return Number.isFinite(s) && s > 0 ? 60 / s : NaN;
  }

  /**
   * Lines in [t0, t1], thinned for the zoom level.
   * @param pxPerSecond zoom
   * @param subdivision lines per beat at level 2 (evenly interpolated between beats)
   */
  lines(t0: number, t1: number, pxPerSecond: number, subdivision = 4, minLabelPx = 44): BeatGridLine[] {
    const out: BeatGridLine[] = [];
    const mid = (t0 + t1) / 2;
    const db = this.downbeats;
    if (db.length) {
      const barPx = this.spacingAt(mid, "bar") * pxPerSecond;
      let barStep = 1;
      while (barPx * barStep < 14) barStep *= 2;
      let labelStep = barStep;
      while (barPx * labelStep < minLabelPx) labelStep *= 2;
      const i0 = Math.max(0, upperBound(db, t0) - 1);
      for (let i = i0; i < db.length && db[i] <= t1; i++) {
        if (i % barStep) continue;
        out.push({ time: db[i], level: 0, label: i % labelStep === 0 ? String(this.firstBar + i) : undefined });
      }
      if (barStep > 1) return out;
    }
    const all = this.allBeats;
    if (!all.length) return out;
    const beatPx = this.spacingAt(mid, "beat") * pxPerSecond;
    if (db.length && beatPx < 8) return out;
    // beats-only grid: label every n-th beat
    let beatStep = 1, labelStep = 1;
    if (!db.length) {
      while (beatPx * beatStep < 10) beatStep *= 2;
      labelStep = beatStep;
      while (beatPx * labelStep < minLabelPx) labelStep *= 2;
    }
    let sub = 1;
    for (const s of [subdivision, 4, 2]) if (s > 1 && s <= subdivision && beatPx / s >= 7) { sub = s; break; }
    const i0 = Math.max(0, upperBound(all, t0) - 1);
    for (let i = i0; i < all.length && all[i] <= t1; i++) {
      const t = all[i];
      if (!db.length) {
        if (i % beatStep === 0) out.push({ time: t, level: i % labelStep === 0 ? 0 : 1, label: i % labelStep === 0 ? String(i + 1) : undefined });
      } else if (!this.isDownbeat(t)) out.push({ time: t, level: 1 });
      if (sub > 1 && i + 1 < all.length) {
        const next = all[i + 1];
        for (let k = 1; k < sub; k++) out.push({ time: t + ((next - t) * k) / sub, level: 2 });
      }
    }
    return out;
  }

  /** Bar / beat (1-based) at time `t`. `bar` is 0 when `t` is before the first downbeat or there are no downbeats. */
  positionAt(t: number): { bar: number; beat: number } {
    const db = this.downbeats;
    const bi = upperBound(db, t + EPS) - 1;
    const all = this.allBeats;
    const ai = upperBound(all, t + EPS) - 1;
    if (bi < 0) return { bar: 0, beat: Math.max(0, ai) + 1 };
    const barStart = db[bi];
    const beatsBefore = upperBound(all, barStart - EPS);
    return { bar: this.firstBar + bi, beat: Math.max(1, ai - beatsBefore + 1) };
  }

  /** Start of the bar containing `t` (or `t` itself without downbeats). */
  barStart(t: number): number {
    const i = upperBound(this.downbeats, t + EPS) - 1;
    return i >= 0 ? this.downbeats[i] : this.downbeats.length ? 0 : t;
  }

  /** Start of the bar after the one containing `t` (falls back to extrapolating the last bar length). */
  barEnd(t: number): number {
    const db = this.downbeats;
    if (!db.length) return t;
    const i = upperBound(db, t + EPS);
    if (i < db.length) return db[i];
    const len = db.length >= 2 ? db[db.length - 1] - db[db.length - 2] : 2;
    return db[db.length - 1] + Math.ceil((t - db[db.length - 1] + EPS) / len) * len;
  }
}

/** First index with arr[i] > x. */
function upperBound(arr: number[], x: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= x) lo = m + 1;
    else hi = m;
  }
  return lo;
}
