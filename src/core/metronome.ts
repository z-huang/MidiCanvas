import type { TempoMap } from "./tempo";
import type { BeatGrid } from "./beatgrid";

/**
 * Where the metronome takes its beats from:
 * - `"midi"`: the MIDI tempo map / time signatures (bar starts are accented).
 * - `"beats"`: the beat grid ({@link BeatGridInput}) (downbeats are accented).
 * - `"auto"`: `"beats"` if a beat grid is set, else `"midi"`.
 */
export type MetronomeSource = "auto" | "midi" | "beats";

/** {@link MetronomeOptions} with every field filled in (`source` resolved to the one in effect). */
export type MetronomeState = Required<MetronomeOptions>;

/** Metronome settings. See {@link Player.setMetronome}. */
export interface MetronomeOptions {
  /** Click while playing. Default false. */
  enabled?: boolean;
  /**
   * Beat source. Default: the player's {@link Player.beatSource} (shared with the ruler, bar.beat display and tempo),
   * so leave it out unless the clicks should follow different beats than everything else.
   */
  source?: MetronomeSource;
  /** Click volume in dB (0 = unity). Default -6. */
  gainDb?: number;
  /** Higher, louder click on downbeats / bar starts. Default true. */
  accent?: boolean;
  /** Clicks per beat (2 = eighths in x/4). Extra clicks are quieter. Default 1. */
  subdivision?: number;
  /** Pitch (Hz) of the normal click. Default 1000. */
  frequency?: number;
  /** Pitch (Hz) of the accented click. Default 1600. */
  accentFrequency?: number;
}

/** One metronome click. */
export interface MetronomeClick {
  /** Seconds. */
  time: number;
  /** 0 = downbeat (accent), 1 = beat, 2 = subdivision. */
  level: 0 | 1 | 2;
}

export const METRONOME_DEFAULTS: Omit<MetronomeState, "source"> = {
  enabled: false,
  gainDb: -6,
  accent: true,
  subdivision: 1,
  frequency: 1000,
  accentFrequency: 1600,
};

/**
 * Click times in [t0, t1) from the tempo map or a beat grid. Returns `[]` when the chosen source has no data
 * (`"midi"` with a song without tempo, `"beats"` without a beat grid).
 */
export function metronomeClicks(
  t0: number,
  t1: number,
  src: { tempoMap: TempoMap | null; beatGrid: BeatGrid | null },
  source: MetronomeSource = "auto",
  subdivision = 1,
): MetronomeClick[] {
  const out: MetronomeClick[] = [];
  if (!(t1 > t0)) return out;
  const sub = Math.max(1, Math.floor(subdivision));
  const useBeats = source === "beats" || (source === "auto" && !!src.beatGrid);
  if (useBeats) {
    const g = src.beatGrid;
    if (!g) return out;
    const all = g.allBeats;
    const db = new Set(g.downbeats);
    // without beats, downbeats alone click (allBeats already contains them)
    for (let i = lowerBound(all, t0 - spanOf(all, t0)); i < all.length; i++) {
      const t = all[i];
      if (t >= t1) break;
      if (t >= t0) out.push({ time: t, level: db.has(t) ? 0 : 1 });
      if (sub > 1 && i + 1 < all.length) {
        const next = all[i + 1];
        for (let k = 1; k < sub; k++) {
          const st = t + ((next - t) * k) / sub;
          if (st >= t0 && st < t1) out.push({ time: st, level: 2 });
        }
      }
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }
  const tm = src.tempoMap;
  if (!tm) return out;
  for (const l of tm.gridLines(Math.max(0, t0 - 0.001), t1, sub)) {
    if (l.time >= t0 && l.time < t1) out.push({ time: l.time, level: l.level });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/** Spacing to the previous beat (so subdivisions of the beat before t0 are included). */
function spanOf(arr: number[], t: number): number {
  const i = lowerBound(arr, t);
  return i > 0 && i < arr.length ? arr[i] - arr[i - 1] : i > 0 && arr.length >= 2 ? arr[arr.length - 1] - arr[arr.length - 2] : 0;
}

function lowerBound(arr: number[], x: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** A short decaying sine "click" as an AudioBuffer. */
export function makeClickBuffer(ctx: BaseAudioContext, frequency: number, length = 0.05): AudioBuffer {
  const d = clickSamples(ctx.sampleRate, frequency, length);
  const buf = ctx.createBuffer(1, d.length, ctx.sampleRate);
  buf.copyToChannel(d, 0);
  return buf;
}

/** A short decaying sine "click" as raw samples. */
export function clickSamples(sr: number, frequency: number, length = 0.05): Float32Array<ArrayBuffer> {
  const n = Math.ceil(length * sr);
  const d = new Float32Array(n);
  const attack = Math.max(1, Math.round(0.001 * sr));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = (i < attack ? i / attack : 1) * Math.exp(-t * 90);
    d[i] = Math.sin(2 * Math.PI * frequency * t) * env;
  }
  return d;
}

/** Linear gain per click level. */
export function clickGain(level: 0 | 1 | 2, accent: boolean): number {
  return level === 0 ? (accent ? 1 : 0.7) : level === 1 ? 0.7 : 0.4;
}
