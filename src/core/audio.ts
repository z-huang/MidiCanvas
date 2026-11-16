/** Anything that can be turned into bytes: URL string, ArrayBuffer, typed array, Blob/File. */
export type BinarySource = string | URL | ArrayBuffer | ArrayBufferView | Blob;

/** Load a {@link BinarySource} into an ArrayBuffer. */
export async function loadBinary(src: BinarySource): Promise<ArrayBuffer> {
  if (typeof src === "string" || src instanceof URL) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`[midicanvas] Failed to fetch ${src}: ${res.status} ${res.statusText}`);
    return res.arrayBuffer();
  }
  if (src instanceof ArrayBuffer) return src;
  if (ArrayBuffer.isView(src)) return src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer;
  if (src instanceof Blob) return src.arrayBuffer();
  throw new Error("[midicanvas] Unsupported binary source");
}

/** Best-effort display name for a source (file name / URL basename). */
export function sourceName(src: unknown): string {
  if (typeof src === "string" || src instanceof URL) {
    const s = String(src).split(/[?#]/)[0];
    return decodeURIComponent(s.substring(s.lastIndexOf("/") + 1)).replace(/\.[^.]+$/, "");
  }
  if (typeof File !== "undefined" && src instanceof File) return src.name.replace(/\.[^.]+$/, "");
  return "";
}

let decodeCtx: OfflineAudioContext | null = null;
/** Decode compressed audio (wav/mp3/ogg/flac…) without needing a running AudioContext. */
export async function decodeAudio(bytes: ArrayBuffer, ctx?: BaseAudioContext): Promise<AudioBuffer> {
  const c = ctx ?? (decodeCtx ??= new OfflineAudioContext(1, 1, 44100));
  return c.decodeAudioData(bytes.slice(0));
}

/**
 * Multi-resolution min/max peak cache for waveform drawing.
 * Building is O(samples) once; queries are O(pixels).
 */
export class Peaks {
  readonly duration: number;
  readonly sampleRate: number;
  /** Mono mixdown. */
  private readonly data: Float32Array;
  private readonly binSize = 256;
  private readonly mins: Float32Array;
  private readonly maxs: Float32Array;
  /** Absolute peak of the whole buffer (for normalisation). */
  readonly absMax: number;

  constructor(buffer: AudioBuffer) {
    this.duration = buffer.duration;
    this.sampleRate = buffer.sampleRate;
    const n = buffer.length;
    const mono = new Float32Array(n);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = buffer.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += ch[i] / buffer.numberOfChannels;
    }
    this.data = mono;
    const bins = Math.ceil(n / this.binSize);
    this.mins = new Float32Array(bins);
    this.maxs = new Float32Array(bins);
    let absMax = 0;
    for (let b = 0; b < bins; b++) {
      let mn = 1, mx = -1;
      const end = Math.min(n, (b + 1) * this.binSize);
      for (let i = b * this.binSize; i < end; i++) {
        const v = mono[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      this.mins[b] = mn;
      this.maxs[b] = mx;
      absMax = Math.max(absMax, Math.abs(mn), Math.abs(mx));
    }
    this.absMax = absMax || 1;
  }

  /**
   * Min/max per output column for the time range [t0, t1).
   * Columns outside the audio are NaN.
   */
  range(t0: number, t1: number, columns: number): { min: Float32Array; max: Float32Array } {
    const min = new Float32Array(columns).fill(NaN);
    const max = new Float32Array(columns).fill(NaN);
    const spc = ((t1 - t0) * this.sampleRate) / columns; // samples per column
    const n = this.data.length;
    for (let x = 0; x < columns; x++) {
      const s0 = Math.floor((t0 * this.sampleRate) + x * spc);
      const s1 = Math.max(s0 + 1, Math.floor(t0 * this.sampleRate + (x + 1) * spc));
      if (s1 <= 0 || s0 >= n) continue;
      const a = Math.max(0, s0), b = Math.min(n, s1);
      let mn = 1, mx = -1;
      if (b - a > this.binSize * 2) {
        const b0 = Math.ceil(a / this.binSize), b1 = Math.floor(b / this.binSize);
        for (let i = a; i < b0 * this.binSize; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        for (let k = b0; k < b1; k++) { if (this.mins[k] < mn) mn = this.mins[k]; if (this.maxs[k] > mx) mx = this.maxs[k]; }
        for (let i = b1 * this.binSize; i < b; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      } else {
        for (let i = a; i < b; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      }
      min[x] = mn;
      max[x] = mx;
    }
    return { min, max };
  }
}
