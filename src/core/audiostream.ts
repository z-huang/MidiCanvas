/**
 * PCM that arrives in pieces (e.g. a model streaming generated audio). Accepted by `Player.appendAudio`:
 * - one array: mono (copied to every channel of a stereo track);
 * - an array of arrays: one per channel (`[left, right]`);
 * - an `AudioBuffer` (its sample rate must match the track's).
 * `Int16Array` samples are 16-bit PCM (scaled by 1/32768); `Float32Array` samples are -1 … 1.
 */
export type AudioChunk = Float32Array | Int16Array | (Float32Array | Int16Array)[] | AudioBuffer;

const toFloat = (a: Float32Array | Int16Array): Float32Array => {
  if (a instanceof Float32Array) return a;
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] / 32768;
  return out;
};

/** Growable multi-channel PCM store behind a streaming audio track. */
export class AudioStream {
  readonly sampleRate: number;
  /** Channel count; 0 until the first chunk when not given up front. */
  channels: number;
  length = 0;
  private data: Float32Array[] = [];
  private cached: AudioBuffer | null = null;

  constructor(sampleRate: number, channels = 0) {
    this.sampleRate = sampleRate;
    this.channels = channels;
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  /** Append a chunk; returns it as one Float32Array per track channel. */
  append(chunk: AudioChunk): Float32Array[] {
    let chans: Float32Array[];
    if (typeof AudioBuffer !== "undefined" && chunk instanceof AudioBuffer) {
      if (Math.abs(chunk.sampleRate - this.sampleRate) > 0.5) {
        throw new Error(`[midicanvas] appendAudio: chunk sample rate ${chunk.sampleRate} ≠ track sample rate ${this.sampleRate}`);
      }
      chans = [];
      for (let c = 0; c < chunk.numberOfChannels; c++) chans.push(chunk.getChannelData(c).slice());
    } else if (Array.isArray(chunk)) chans = chunk.map(toFloat);
    else chans = [toFloat(chunk as Float32Array | Int16Array)];
    if (!chans.length || !chans[0].length) return [];
    if (!this.channels) this.channels = Math.min(2, chans.length);
    // fit to the track's channel count: duplicate mono, average to mono, else keep the first channels (L, R)
    if (chans.length !== this.channels) {
      if (chans.length === 1) chans = Array.from({ length: this.channels }, () => chans[0]);
      else if (this.channels === 1) {
        const n = chans[0].length, m = new Float32Array(n);
        for (const c of chans) for (let i = 0; i < n; i++) m[i] += c[i] / chans.length;
        chans = [m];
      } else chans = chans.slice(0, this.channels);
    }
    const add = chans[0].length;
    const n = this.length + add;
    for (let c = 0; c < this.channels; c++) {
      let d = this.data[c];
      if (!d || d.length < n) {
        const grown = new Float32Array(Math.max(n, Math.ceil((d?.length ?? 0) * 1.5), 4096));
        if (d) grown.set(d.subarray(0, this.length));
        this.data[c] = d = grown;
      }
      d.set(chans[c].subarray(0, add), this.length);
    }
    this.length = n;
    this.cached = null;
    return chans;
  }

  /** Everything so far as an AudioBuffer (cached until the next append). Never empty (1 silent frame). */
  toBuffer(): AudioBuffer {
    if (this.cached) return this.cached;
    const ch = Math.max(1, this.channels);
    const buf = new AudioBuffer({ length: Math.max(1, this.length), numberOfChannels: ch, sampleRate: this.sampleRate });
    for (let c = 0; c < ch && this.data[c]; c++) buf.copyToChannel(this.data[c].subarray(0, this.length) as Float32Array<ArrayBuffer>, c);
    return (this.cached = buf);
  }

  /** One chunk as an AudioBuffer (for scheduling it while playing). */
  chunkBuffer(chans: Float32Array[]): AudioBuffer {
    const buf = new AudioBuffer({ length: chans[0].length, numberOfChannels: chans.length, sampleRate: this.sampleRate });
    chans.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    return buf;
  }
}
