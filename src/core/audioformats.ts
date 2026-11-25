// Container / codec parsing for progressive audio loading (see audioloader.ts).
//
// Each format maps byte ranges of the file to samples on the track timeline and decodes one byte range
// ("chunk") on its own, so chunks can be fetched in any order. A chunk owns the packets whose header starts
// inside it (Ogg: the packets that complete on pages starting inside it); it is fetched with `preBytes` before
// and `postBytes` after so the packets around it can be found and the decoder warmed up.
//
// Compressed chunks are decoded with decodeAudioData on a small synthesized file (header + packets) at the
// file's own sample rate (no resampling). Decoders drop a varying amount at the start of such a fragment
// (bit reservoir, MDCT overlap, codec delay), so the output is aligned by its END, which is known exactly.

/** Read bytes [start, end) of the file. */
export type ReadFn = (start: number, end: number) => Promise<Uint8Array>;

/** Decoded audio of one chunk, placed on the track timeline. */
export interface PlacedAudio {
  /** First sample (track-local). Provisional when `exact` is false. */
  start: number;
  /** One array per channel. */
  chans: Float32Array[];
  exact: boolean;
  /** MP3: frames owned by the chunk, to place it exactly once all earlier chunks are known. */
  units?: number;
}

export interface AudioFormat {
  readonly kind: "wav" | "mp3" | "flac" | "ogg" | "mp4";
  readonly sampleRate: number;
  readonly channels: number;
  /** Total samples (an estimate while `exactLength` is false). */
  length: number;
  exactLength: boolean;
  /** Byte range holding the audio packets. */
  readonly dataStart: number;
  readonly dataEnd: number;
  /** Extra bytes fetched before / after each chunk. */
  readonly preBytes: number;
  readonly postBytes: number;
  /** Smallest sensible chunk (keeps the pre/post overlap small). */
  readonly minChunk: number;
  /** Estimated track-local sample at byte `pos` of the data region (for scheduling). */
  sampleAt(pos: number): number;
  /** MP3: exact first sample of a chunk that starts at frame `units`. */
  unitStart?(units: number): number;
  /** Decode what chunk [a, b) owns. `data` holds file bytes from `base` (at least [a - preBytes, b + postBytes) ∩ file). */
  decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null>;
}

// ------------------------------------------------------------------ helpers

const ascii = (d: Uint8Array, at: number, n: number) => String.fromCharCode(...d.subarray(at, at + n));
const u16be = (d: Uint8Array, i: number) => (d[i] << 8) | d[i + 1];
const u24be = (d: Uint8Array, i: number) => (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
const u32be = (d: Uint8Array, i: number) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
const u64be = (d: Uint8Array, i: number) => u32be(d, i) * 2 ** 32 + u32be(d, i + 4);
const u16le = (d: Uint8Array, i: number) => d[i] | (d[i + 1] << 8);
const u32le = (d: Uint8Array, i: number) => (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const decodeCtxs = new Map<number, OfflineAudioContext>();
/** decodeAudioData at the file's own rate, so nothing is resampled. */
async function decodeAt(sampleRate: number, bytes: Uint8Array<ArrayBuffer>): Promise<Float32Array[]> {
  let ctx = decodeCtxs.get(sampleRate);
  if (!ctx) decodeCtxs.set(sampleRate, (ctx = new OfflineAudioContext(1, 1, sampleRate)));
  const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const out: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) out.push(buf.getChannelData(c));
  return out;
}

/**
 * Place decoder output so that it ends at `end`, keeping only [start, end) (zero-filled where the decoder
 * produced less). `channels` = the track's channel count.
 */
function tailAlign(out: Float32Array[], start: number, end: number, channels: number): Float32Array[] {
  const len = Math.max(0, end - start);
  const n = out[0]?.length ?? 0;
  const take = Math.min(len, n);
  const chans: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    const src = out[Math.min(c, out.length - 1)];
    const dst = new Float32Array(len);
    if (src && take) dst.set(src.subarray(n - take, n), len - take);
    chans.push(dst);
  }
  return chans;
}

/** Clip placed audio to [0, length). */
function clip(start: number, chans: Float32Array[], length: number): { start: number; chans: Float32Array[] } | null {
  const n = chans[0]?.length ?? 0;
  const s0 = Math.max(0, -start);
  const s1 = Math.min(n, length - start);
  if (s1 <= s0) return null;
  if (s0 === 0 && s1 === n) return { start, chans };
  return { start: start + s0, chans: chans.map((c) => c.subarray(s0, s1)) };
}

// ------------------------------------------------------------------ probe

/** Detect the format from the first bytes and read its header. Null = not supported progressively. */
export async function probeFormat(head: Uint8Array, total: number, read: ReadFn): Promise<AudioFormat | null> {
  if (head.length < 12) return null;
  const id4 = ascii(head, 0, 4);
  if ((id4 === "RIFF" || id4 === "RF64") && ascii(head, 8, 4) === "WAVE") return WavFormat.probe(head, total, read);
  if (id4 === "fLaC") return FlacFormat.probe(total, read);
  if (id4 === "OggS") return OggFormat.probe(total, read);
  if (ascii(head, 4, 4) === "ftyp") return Mp4Format.probe(total, read);
  if (id4.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return Mp3Format.probe(head, total, read);
  return null;
}

// ------------------------------------------------------------------ WAV

class WavFormat implements AudioFormat {
  readonly kind = "wav";
  readonly preBytes = 0;
  readonly postBytes: number;
  readonly minChunk = 64 * 1024;
  exactLength = true;
  length: number;

  constructor(
    readonly sampleRate: number,
    readonly channels: number,
    private readonly bits: number,
    private readonly float: boolean,
    readonly dataStart: number,
    readonly dataEnd: number,
  ) {
    this.postBytes = this.blockAlign;
    this.length = Math.floor((dataEnd - dataStart) / this.blockAlign);
  }

  get blockAlign() {
    return (this.bits / 8) * this.channels;
  }

  static async probe(head: Uint8Array, total: number, read: ReadFn): Promise<AudioFormat | null> {
    let pos = 12;
    let fmt: Uint8Array | null = null;
    for (let guard = 0; guard < 64 && pos + 8 <= total; guard++) {
      const h = pos + 8 <= head.length ? head.subarray(pos, pos + 8) : await read(pos, pos + 8);
      const id = ascii(h, 0, 4);
      let size = u32le(h, 4);
      if (id === "fmt ") fmt = pos + 8 + size <= head.length ? head.subarray(pos + 8, pos + 8 + size) : await read(pos + 8, pos + 8 + size);
      else if (id === "data") {
        if (!fmt || fmt.length < 16) return null;
        let tag = u16le(fmt, 0);
        const channels = u16le(fmt, 2), rate = u32le(fmt, 4), bits = u16le(fmt, 14);
        if (tag === 0xfffe && fmt.length >= 26) tag = u16le(fmt, 24); // WAVE_FORMAT_EXTENSIBLE sub-format
        const float = tag === 3;
        if (!(tag === 1 || float) || !channels || !rate) return null;
        if (float ? bits !== 32 && bits !== 64 : ![8, 16, 24, 32].includes(bits)) return null;
        if (size === 0 || size === 0xffffffff || pos + 8 + size > total) size = total - pos - 8; // streamed / RF64
        return new WavFormat(rate, channels, bits, float, pos + 8, pos + 8 + size);
      }
      pos += 8 + size + (size & 1);
    }
    return null;
  }

  sampleAt(pos: number) {
    return Math.max(0, Math.ceil((pos - this.dataStart) / this.blockAlign));
  }

  async decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null> {
    const f0 = this.sampleAt(a), f1 = Math.min(this.length, this.sampleAt(b));
    if (f1 <= f0) return null;
    const n = f1 - f0, ch = this.channels, bytes = this.bits / 8, ba = this.blockAlign;
    const off = this.dataStart + f0 * ba - base;
    const dv = new DataView(data.buffer, data.byteOffset + off, n * ba);
    const chans = Array.from({ length: ch }, () => new Float32Array(n));
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        const p = i * ba + c * bytes;
        let v: number;
        if (this.float) v = bytes === 4 ? dv.getFloat32(p, true) : dv.getFloat64(p, true);
        else if (bytes === 2) v = dv.getInt16(p, true) / 32768;
        else if (bytes === 3) v = (((dv.getUint8(p + 2) << 24) | (dv.getUint8(p + 1) << 16) | (dv.getUint8(p) << 8)) >> 8) / 8388608;
        else if (bytes === 4) v = dv.getInt32(p, true) / 2147483648;
        else v = (dv.getUint8(p) - 128) / 128;
        chans[c][i] = v;
      }
    }
    return { start: f0, chans, exact: true };
  }
}

// ------------------------------------------------------------------ MP3

const MP3_BITRATES = {
  v1: [
    [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // layer I
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], // layer II
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // layer III
  ],
  v2: [
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  ],
};
const MP3_RATES = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];

interface Mp3Header {
  version: number; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  layer: number; // 1..3
  sampleRate: number;
  spf: number;
  size: number;
  mono: boolean;
}

function mp3Header(d: Uint8Array, i: number): Mp3Header | null {
  if (i + 4 > d.length || d[i] !== 0xff || (d[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (d[i + 1] >> 3) & 3, layerBits = (d[i + 1] >> 1) & 3;
  const bri = d[i + 2] >> 4, sri = (d[i + 2] >> 2) & 3, pad = (d[i + 2] >> 1) & 1;
  if (version === 1 || layerBits === 0 || bri === 0 || bri === 15 || sri === 3) return null;
  const layer = 4 - layerBits;
  const kbps = (version === 3 ? MP3_BITRATES.v1 : MP3_BITRATES.v2)[layer - 1][bri];
  const sampleRate = MP3_RATES[version][sri];
  const spf = layer === 1 ? 384 : layer === 2 || version === 3 ? 1152 : 576;
  const size = layer === 1 ? (Math.floor((12 * kbps * 1000) / sampleRate) + pad) * 4 : Math.floor(((spf / 8) * kbps * 1000) / sampleRate) + pad;
  return { version, layer, sampleRate, spf, size, mono: d[i + 3] >> 6 === 3 };
}

const sameStream = (a: Mp3Header, b: Mp3Header) => a.version === b.version && a.layer === b.layer && a.sampleRate === b.sampleRate;

class Mp3Format implements AudioFormat {
  readonly kind = "mp3";
  readonly preBytes = 12288; // a few frames of warm-up (bit reservoir, filterbank)
  readonly postBytes = 4096; // the last owned frame runs past the chunk end
  readonly minChunk = 48 * 1024;
  length: number;
  exactLength: boolean;
  private readonly avgFrame: number;

  constructor(
    private readonly first: Mp3Header,
    readonly channels: number,
    readonly dataStart: number,
    readonly dataEnd: number,
    private readonly frames: number | null,
    private readonly toc: Uint8Array | null,
    /** Samples dropped at the start (LAME tag encoder delay + decoder delay), like a full decode does. */
    private readonly trim: number,
    padding: number,
  ) {
    this.avgFrame = frames ? (dataEnd - dataStart) / frames : first.size;
    const nFrames = frames ?? Math.round((dataEnd - dataStart) / this.avgFrame);
    // like ffmpeg (Chrome's decodeAudioData): the end padding keeps the decoder delay
    this.length = Math.max(0, nFrames * first.spf - trim - Math.max(0, padding - 529));
    this.exactLength = frames !== null;
  }

  get sampleRate() {
    return this.first.sampleRate;
  }

  static async probe(head: Uint8Array, total: number, read: ReadFn): Promise<AudioFormat | null> {
    let pos = 0;
    let d = head;
    if (ascii(d, 0, 3) === "ID3") {
      const size = ((d[6] & 0x7f) << 21) | ((d[7] & 0x7f) << 14) | ((d[8] & 0x7f) << 7) | (d[9] & 0x7f);
      pos = 10 + size + (d[5] & 0x10 ? 10 : 0);
    }
    if (pos + 8192 > d.length) {
      d = await read(pos, Math.min(total, pos + 16384));
    } else d = d.subarray(pos);
    // first frame followed by a consistent one
    let i = 0, h: Mp3Header | null = null;
    for (; i < d.length - 4; i++) {
      h = mp3Header(d, i);
      if (!h) continue;
      const n = mp3Header(d, i + h.size);
      if (n && sameStream(h, n)) break;
      h = null;
    }
    if (!h) return null;
    const frameStart = pos + i;
    // Xing / Info / VBRI tag in the first frame
    const mono = h.mono;
    const xo = i + 4 + (h.version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17);
    const tag = ascii(d, xo, 4);
    let frames: number | null = null, toc: Uint8Array | null = null, trim = 0, padding = 0, dataStart = frameStart;
    if (tag === "Xing" || tag === "Info") {
      const flags = u32be(d, xo + 4);
      let p = xo + 8;
      if (flags & 1) (frames = u32be(d, p)), (p += 4);
      if (flags & 2) p += 4;
      if (flags & 4 && tag === "Xing") toc = d.slice(p, p + 100); // "Info" = CBR: the byte position is exact
      if (flags & 4) p += 100;
      if (flags & 8) p += 4;
      const enc = ascii(d, p, 4);
      if (["LAME", "Lavf", "Lavc", "GOGO"].includes(enc)) {
        const delay = (d[p + 21] << 4) | (d[p + 22] >> 4);
        padding = ((d[p + 22] & 0xf) << 8) | d[p + 23];
        trim = delay + 529;
      }
      dataStart = frameStart + h.size; // the tag frame carries no audio
    } else if (ascii(d, i + 36, 4) === "VBRI") {
      frames = u32be(d, i + 36 + 14);
      dataStart = frameStart + h.size;
    }
    if (frames === 0) frames = null;
    return new Mp3Format(h, mono ? 1 : 2, dataStart, total, frames, toc, trim, padding);
  }

  /** Estimated frame index at byte `pos`. */
  private frameAt(pos: number): number {
    const span = this.dataEnd - this.dataStart;
    const f = Math.min(1, Math.max(0, (pos - this.dataStart) / span));
    if (this.toc && this.frames) {
      const t = f * 256;
      let k = 0;
      while (k < 99 && this.toc[k + 1] <= t) k++;
      const b0 = this.toc[k], b1 = k < 99 ? this.toc[k + 1] : 256;
      const pct = k + (b1 > b0 ? Math.min(1, (t - b0) / (b1 - b0)) : 0);
      return Math.round((pct / 100) * this.frames);
    }
    return Math.round((pos - this.dataStart) / this.avgFrame);
  }

  sampleAt(pos: number) {
    return Math.max(0, this.frameAt(pos) * this.first.spf - this.trim);
  }

  unitStart(units: number) {
    return units * this.first.spf - this.trim;
  }

  async decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null> {
    // resync: the first header followed by two consistent ones (or the data end)
    const valid = (i: number): Mp3Header | null => {
      const h = mp3Header(data, i);
      if (!h || !sameStream(h, this.first)) return null;
      let j = i + h.size;
      for (let k = 0; k < 2; k++) {
        if (base + j >= this.dataEnd || j + 4 > data.length) return h;
        const n = mp3Header(data, j);
        if (!n || !sameStream(n, this.first)) return null;
        j += n.size;
      }
      return h;
    };
    const lo = Math.max(0, this.dataStart - base);
    let i = lo;
    if (base + i !== this.dataStart) while (i < data.length - 4 && !valid(i)) i++;
    const all: { pos: number; size: number }[] = [];
    while (i + 4 <= data.length && base + i < this.dataEnd) {
      const h = mp3Header(data, i);
      if (!h || !sameStream(h, this.first) || i + h.size > data.length) break;
      all.push({ pos: base + i, size: h.size });
      i += h.size;
    }
    const own = all.filter((f) => f.pos >= a && f.pos < b);
    if (!own.length) return { start: this.sampleAt(a), chans: [], exact: false, units: 0 };
    const k = all.indexOf(own[0]);
    // warm-up: the bit reservoir can reach back over several small frames, and the filterbank needs one more.
    // At least 8 frames and 2 KB: the reservoir reaches up to 511 bytes back from each of the first owned frame and
    // the one or two before it (overlap), which is more than 8 frames when frames are small (low-bitrate VBR).
    let w = k;
    while (w > 0 && (k - w < 8 || all[k].pos - all[w].pos < 2048)) w--;
    const pre = all.slice(w, k);
    const frames = [...pre, ...own];
    const bytes = concat(frames.map((f) => data.subarray(f.pos - base, f.pos - base + f.size)));
    const out = await decodeAt(this.sampleRate, bytes);
    const exact = own[0].pos === this.dataStart;
    // (a provisional start is kept ≥ 0: below 0 the clip would drop audio that belongs to the chunk, and the chunk
    // is moved to its exact place later anyway)
    const start = exact ? this.unitStart(0) : Math.max(0, this.frameAt(own[0].pos) * this.first.spf - this.trim);
    const chans = tailAlign(out, start, start + own.length * this.first.spf, this.channels);
    // a provisional position is only cut at the start; the end is cut once the position is exact
    const c = clip(start, chans, exact ? this.length : Infinity);
    if (!c) return { start, chans: [], exact, units: own.length };
    return { start: c.start, chans: c.chans, exact, units: own.length };
  }
}

// ------------------------------------------------------------------ FLAC

let crc8Table: Uint8Array | null = null;
function crc8(d: Uint8Array, from: number, to: number): number {
  if (!crc8Table) {
    crc8Table = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
      crc8Table[i] = c;
    }
  }
  let c = 0;
  for (let i = from; i < to; i++) c = crc8Table[c ^ d[i]];
  return c;
}

interface FlacFrame {
  /** Byte offset in the buffer. */
  at: number;
  sample: number;
  blockSize: number;
  variable: boolean;
}

class FlacFormat implements AudioFormat {
  readonly kind = "flac";
  readonly preBytes = 0; // FLAC frames decode on their own
  readonly postBytes: number;
  readonly minChunk: number;
  exactLength: boolean;

  constructor(
    private readonly streamInfo: Uint8Array,
    readonly sampleRate: number,
    readonly channels: number,
    public length: number,
    private readonly fixedBlock: number,
    readonly dataStart: number,
    readonly dataEnd: number,
    maxFrame: number,
  ) {
    this.exactLength = length > 0;
    if (!length) this.length = Math.round(((dataEnd - dataStart) / (channels * 2 * 0.6)) * 1); // rough guess
    this.postBytes = Math.max(maxFrame || 0, 16384) + 64;
    this.minChunk = Math.max(32 * 1024, 2 * this.postBytes);
  }

  static async probe(total: number, read: ReadFn): Promise<AudioFormat | null> {
    let pos = 4;
    let info: Uint8Array | null = null;
    for (let guard = 0; guard < 256; guard++) {
      const h = await read(pos, pos + 4);
      const last = h[0] & 0x80, type = h[0] & 0x7f, len = u24be(h, 1);
      if (type === 0) info = await read(pos + 4, pos + 4 + len);
      pos += 4 + len;
      if (last) break;
    }
    if (!info || info.length < 34) return null;
    const minBlock = u16be(info, 0), maxBlock = u16be(info, 2), maxFrame = u24be(info, 7);
    const sampleRate = (info[10] << 12) | (info[11] << 4) | (info[12] >> 4);
    const channels = ((info[12] >> 1) & 7) + 1;
    const totalSamples = (info[13] & 0x0f) * 2 ** 32 + u32be(info, 14);
    if (!sampleRate) return null;
    return new FlacFormat(info, sampleRate, channels, totalSamples, minBlock === maxBlock ? maxBlock : 0, pos, total, maxFrame);
  }

  sampleAt(pos: number) {
    return Math.round(((pos - this.dataStart) / (this.dataEnd - this.dataStart)) * this.length);
  }

  /** Parse a frame header at `i`; null when it isn't a valid one. */
  private frameAt(d: Uint8Array, i: number): FlacFrame | null {
    if (i + 6 > d.length || d[i] !== 0xff || (d[i + 1] & 0xfe) !== 0xf8) return null;
    const variable = (d[i + 1] & 1) === 1;
    const bsCode = d[i + 2] >> 4, srCode = d[i + 2] & 0x0f;
    const chCode = d[i + 3] >> 4, ssCode = (d[i + 3] >> 1) & 7;
    if (bsCode === 0 || srCode === 15 || chCode > 10 || ssCode === 3 || d[i + 3] & 1) return null;
    // UTF-8 style coded frame / sample number
    let p = i + 4;
    const b0 = d[p++];
    let n: number, extra: number;
    if (b0 < 0x80) (n = b0), (extra = 0);
    else if ((b0 & 0xe0) === 0xc0) (n = b0 & 0x1f), (extra = 1);
    else if ((b0 & 0xf0) === 0xe0) (n = b0 & 0x0f), (extra = 2);
    else if ((b0 & 0xf8) === 0xf0) (n = b0 & 0x07), (extra = 3);
    else if ((b0 & 0xfc) === 0xf8) (n = b0 & 0x03), (extra = 4);
    else if ((b0 & 0xfe) === 0xfc) (n = b0 & 0x01), (extra = 5);
    else if (b0 === 0xfe) (n = 0), (extra = 6);
    else return null;
    if (p + extra + 4 > d.length) return null;
    for (let k = 0; k < extra; k++) {
      const c = d[p++];
      if ((c & 0xc0) !== 0x80) return null;
      n = n * 64 + (c & 0x3f);
    }
    let blockSize: number;
    if (bsCode === 1) blockSize = 192;
    else if (bsCode <= 5) blockSize = 576 << (bsCode - 2);
    else if (bsCode === 6) blockSize = d[p++] + 1;
    else if (bsCode === 7) (blockSize = u16be(d, p) + 1), (p += 2);
    else blockSize = 256 << (bsCode - 8);
    if (srCode === 12) p += 1;
    else if (srCode === 13 || srCode === 14) p += 2;
    if (p >= d.length || crc8(d, i, p) !== d[p]) return null;
    const sample = variable ? n : n * (this.fixedBlock || blockSize);
    return { at: i, sample, blockSize, variable };
  }

  async decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null> {
    const lo = Math.max(0, this.dataStart - base, a - base);
    const end = Math.min(data.length, this.dataEnd - base);
    let first: FlacFrame | null = null;
    for (let i = lo; i < Math.min(end, b - base) && !first; i++) first = this.frameAt(data, i);
    if (!first) return null;
    // walk frame to frame: the next header must carry the expected frame / sample number
    const frames: { f: FlacFrame; end: number }[] = [];
    let cur = first;
    for (;;) {
      const expect = cur.sample + cur.blockSize;
      let next: FlacFrame | null = null;
      for (let i = cur.at + 6; i < end - 1; i++) {
        if (data[i] !== 0xff) continue;
        const f = this.frameAt(data, i);
        if (f && f.variable === cur.variable && f.sample === expect) {
          next = f;
          break;
        }
      }
      const frameEnd = next ? next.at : base + end >= this.dataEnd ? end : -1;
      if (frameEnd < 0) break; // last frame not complete in the buffer
      frames.push({ f: cur, end: frameEnd });
      if (!next || base + next.at >= b) break;
      cur = next;
    }
    if (!frames.length) return null;
    const head = new Uint8Array(8 + 34);
    head.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]); // "fLaC", last STREAMINFO block
    head.set(this.streamInfo.subarray(0, 34), 8);
    head.fill(0, 8 + 13, 8 + 34); // total samples unknown, no MD5
    head[8 + 13] = this.streamInfo[13] & 0xf0;
    const bytes = concat([head, ...frames.map(({ f, end: e }) => data.subarray(f.at, e))]);
    const out = await decodeAt(this.sampleRate, bytes);
    const start = frames[0].f.sample;
    const last = frames[frames.length - 1].f;
    const chans = tailAlign(out, start, last.sample + last.blockSize, this.channels);
    const c = clip(start, chans, this.exactLength ? this.length : Infinity);
    return c && { start: c.start, chans: c.chans, exact: true };
  }
}

// ------------------------------------------------------------------ Ogg (Vorbis / Opus)

let crc32Table: Uint32Array | null = null;
function oggCrc(d: Uint8Array): number {
  if (!crc32Table) {
    crc32Table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i << 24;
      for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
      crc32Table[i] = c >>> 0;
    }
  }
  let c = 0;
  for (let i = 0; i < d.length; i++) c = ((c << 8) ^ crc32Table[((c >>> 24) ^ d[i]) & 0xff]) >>> 0;
  return c >>> 0;
}

interface OggPage {
  /** Offset in the buffer. */
  at: number;
  size: number;
  flags: number;
  granule: number; // -1 = no packet ends here
  serial: number;
  /** Segment table. */
  laces: Uint8Array;
  bodyAt: number;
}

function oggPage(d: Uint8Array, i: number): OggPage | null {
  if (i + 27 > d.length || d[i] !== 0x4f || d[i + 1] !== 0x67 || d[i + 2] !== 0x67 || d[i + 3] !== 0x53 || d[i + 4] !== 0) return null;
  const nseg = d[i + 26];
  if (i + 27 + nseg > d.length) return null;
  const laces = d.subarray(i + 27, i + 27 + nseg);
  let body = 0;
  for (const l of laces) body += l;
  const size = 27 + nseg + body;
  if (i + size > d.length) return null;
  const page = d.slice(i, i + size);
  const crc = u32le(page, 22);
  page.fill(0, 22, 26);
  if (oggCrc(page) !== crc) return null;
  const lo = u32le(d, i + 6), hi = u32le(d, i + 10);
  const granule = hi === 0xffffffff && lo === 0xffffffff ? -1 : hi * 2 ** 32 + lo;
  return { at: i, size, flags: d[i + 5], granule, serial: u32le(d, i + 14), laces, bodyAt: i + 27 + nseg };
}

/**
 * Declared size of the page starting at `i` from its header alone (the page may be cut off at the end of `d`):
 * null = no page starts there, -1 = a page starts there but its header is cut off too.
 */
function oggPageSize(d: Uint8Array, i: number): number | null {
  const sig = [0x4f, 0x67, 0x67, 0x53];
  for (let k = 0; k < 4; k++) if (i + k < d.length && d[i + k] !== sig[k]) return null;
  if (i >= d.length) return null;
  if (i + 27 > d.length) return -1;
  const nseg = d[i + 26];
  if (i + 27 + nseg > d.length) return -1;
  let body = 0;
  for (let k = 0; k < nseg; k++) body += d[i + 27 + k];
  return 27 + nseg + body;
}

interface OggPacket {
  data: Uint8Array;
  /** Index (in the page list) of the page it completes on. */
  page: number;
}

/** Complete packets of consecutive pages (a packet continued from before the first page is dropped). */
function oggPackets(d: Uint8Array, pages: OggPage[]): OggPacket[] {
  const out: OggPacket[] = [];
  let parts: Uint8Array[] = [];
  let dropping = true;
  pages.forEach((pg, pi) => {
    if (!(pg.flags & 1)) {
      parts = [];
      dropping = false;
    }
    let p = pg.bodyAt;
    for (const l of pg.laces) {
      parts.push(d.subarray(p, p + l));
      p += l;
      if (l < 255) {
        if (!dropping) out.push({ data: concat(parts), page: pi });
        parts = [];
        dropping = false;
      }
    }
  });
  return out;
}

/** Samples (48 kHz) in an Opus packet, from its TOC byte. */
function opusSamples(p: Uint8Array): number {
  if (!p.length) return 0;
  const cfg = p[0] >> 3;
  const frame = cfg < 12 ? [480, 960, 1920, 2880][cfg & 3] : cfg < 16 ? [480, 960][cfg & 1] : [120, 240, 480, 960][cfg & 3];
  const c = p[0] & 3;
  const count = c === 0 ? 1 : c < 3 ? 2 : (p[1] ?? 0) & 0x3f;
  return frame * count;
}

/** Vorbis mode block flags, read backwards from the end of the setup header (as ffmpeg / liboggz do). */
function vorbisModes(setup: Uint8Array): boolean[] | null {
  const n = setup.length * 8;
  let pos = 0; // bit position counted from the end
  const bit = (k: number) => (setup[setup.length - 1 - (k >> 3)] >> (7 - (k & 7))) & 1;
  const bits = (count: number) => {
    let v = 0;
    for (let k = 0; k < count; k++) v = (v << 1) | bit(pos++);
    return v;
  };
  while (pos < n - 97 && !bit(pos)) pos++;
  pos++; // framing bit
  const framing = pos;
  let count = 0, last = 0;
  while (n - pos >= 97) {
    if (bits(8) > 63 || bits(16) || bits(16)) break;
    pos++;
    count++;
    if (count > 64) break;
    const save = pos;
    if (n - pos >= 6 && bits(6) === count - 1) last = count;
    pos = save;
  }
  if (!last) return null;
  pos = framing;
  const flags: boolean[] = new Array(last);
  for (let m = last - 1; m >= 0; m--) {
    pos += 40;
    flags[m] = bit(pos++) === 1;
  }
  return flags;
}

class OggFormat implements AudioFormat {
  readonly kind = "ogg";
  postBytes = 0;
  preBytes = 0;
  readonly minChunk: number;
  private maxPage = 0;
  exactLength = true;
  private readonly modeBits: number;

  constructor(
    private readonly opus: boolean,
    private readonly headers: Uint8Array,
    private readonly serial: number,
    readonly sampleRate: number,
    readonly channels: number,
    public length: number,
    /** Opus pre-skip (granule units before the first sample). */
    private readonly preskip: number,
    private readonly blocks: [number, number],
    private readonly modes: boolean[],
    readonly dataStart: number,
    readonly dataEnd: number,
    maxPage: number,
  ) {
    this.sawPage(maxPage);
    this.minChunk = Math.max(32 * 1024, 3 * (this.preBytes + this.postBytes));
    this.modeBits = Math.ceil(Math.log2(Math.max(1, modes.length)));
  }

  static async probe(total: number, read: ReadFn): Promise<AudioFormat | null> {
    // header pages: grow the window until all header packets are complete
    let win = 16384, d = await read(0, Math.min(total, win));
    for (;;) {
      const pages: OggPage[] = [];
      let i = 0;
      for (let pg = oggPage(d, i); pg; pg = oggPage(d, i)) {
        pages.push(pg);
        i += pg.size;
      }
      if (!pages.length) return null;
      const serial = pages[0].serial;
      const own = pages.filter((p) => p.serial === serial);
      if (own.length !== pages.length) return null; // multiplexed streams
      const packets = oggPackets(d, own);
      const id = packets[0]?.data;
      if (!id) return null;
      const opus = ascii(id, 0, 8) === "OpusHead";
      const vorbis = id[0] === 1 && ascii(id, 1, 6) === "vorbis";
      if (!opus && !vorbis) return null;
      const need = opus ? 2 : 3;
      if (packets.length >= need) {
        const hp = packets[need - 1].page;
        const headerEnd = own[hp].at + own[hp].size;
        // data pages seen so far give the typical page size; so does the header of one cut off at the end of the
        // window (ffmpeg writes ~1 s pages: at higher bitrates the first one does not fit in it)
        let maxPage = 4096;
        for (const p of own.slice(hp + 1)) maxPage = Math.max(maxPage, p.size);
        maxPage = Math.max(maxPage, oggPageSize(d, i) ?? 0);
        // length: granule of the last page (read a small tail first, more if the last page is big)
        let lastGranule = -1;
        for (let span = 16384; lastGranule < 0; span *= 8) {
          const tail = await read(Math.max(headerEnd, total - span), total);
          for (let k = tail.length - 27; k >= 0; k--) {
            if (tail[k] !== 0x4f) continue;
            const pg = oggPage(tail, k);
            if (pg && pg.serial === serial && pg.granule >= 0) {
              lastGranule = pg.granule;
              break;
            }
          }
          if (total - span <= headerEnd || span > 4 * 1024 * 1024) break;
        }
        if (lastGranule < 0) return null;
        const headers = d.slice(0, headerEnd);
        if (opus) {
          const channels = id[9], preskip = u16le(id, 10);
          return new OggFormat(true, headers, serial, 48000, channels, lastGranule - preskip, preskip, [0, 0], [], headerEnd, total, maxPage);
        }
        const channels = id[11], rate = u32le(id, 12);
        const blocks: [number, number] = [1 << (id[28] & 0x0f), 1 << (id[28] >> 4)];
        const modes = vorbisModes(packets[2].data);
        if (!modes) return null;
        return new OggFormat(false, headers, serial, rate, channels, lastGranule, 0, blocks, modes, headerEnd, total, maxPage);
      }
      if (d.length >= total || win > 16 * 1024 * 1024) return null;
      win *= 4;
      d = await read(0, Math.min(total, win));
    }
  }

  sampleAt(pos: number) {
    return Math.round(((pos - this.dataStart) / (this.dataEnd - this.dataStart)) * this.length);
  }

  /** Fetch enough around each chunk for the largest page seen: the page before it (warm-up) and the last one. */
  private sawPage(size: number) {
    if (size <= this.maxPage) return;
    this.maxPage = size;
    this.preBytes = Math.max(this.preBytes, Math.min(256 * 1024, Math.max(6144, Math.round(size * 2.5))));
    this.postBytes = Math.max(this.postBytes, Math.min(256 * 1024, Math.max(4096, Math.round(size * 1.5))));
  }

  private blockOf(p: Uint8Array): number {
    if (!p.length || p[0] & 1) return 0; // not an audio packet
    const mode = (p[0] >> 1) & ((1 << this.modeBits) - 1);
    return this.modes[mode] ? this.blocks[1] : this.blocks[0];
  }

  async decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null> {
    const lo = Math.max(0, this.dataStart - base);
    const pages: OggPage[] = [];
    let i = lo;
    while (i < data.length - 27) {
      const pg = data[i] === 0x4f ? oggPage(data, i) : null;
      if (!pg || pg.serial !== this.serial) {
        if (pages.length) break; // stop at the first gap after pages were found
        i++;
        continue;
      }
      pages.push(pg);
      i += pg.size;
    }
    for (const p of pages) this.sawPage(p.size);
    // a page of ours cut off at the end of the buffer (bigger than the pages seen so far): fetch more after the
    // chunk and retry, rather than drop it (its audio would be missing: no other chunk decodes a page we own)
    if (pages.length && base + i < b && base + data.length < this.dataEnd) {
      const size = oggPageSize(data, i);
      if (size !== null) {
        const post = this.postBytes;
        if (size > 0) this.sawPage(size);
        if (this.postBytes === post) this.postBytes = Math.min(512 * 1024, this.postBytes * 2);
        throw new Error("[midicanvas] Ogg: chunk needs more data after it");
      }
    }
    const firstOwn = pages.findIndex((p) => base + p.at >= a && base + p.at < b);
    if (firstOwn < 0) return null;
    let lastOwn = firstOwn;
    while (lastOwn + 1 < pages.length && base + pages[lastOwn + 1].at < b) lastOwn++;
    // the last owned page must carry a granule (a page in the middle of one huge packet has none)
    while (lastOwn >= firstOwn && pages[lastOwn].granule < 0) lastOwn--;
    if (lastOwn < firstOwn) return null;
    const used = pages.slice(0, lastOwn + 1);
    const packets = oggPackets(data, used);
    // exact end of every packet: walk back from the granule of the page it completes on
    const dur = (k: number) => {
      const p = packets[k].data;
      if (this.opus) return opusSamples(p);
      const prev = k > 0 ? this.blockOf(packets[k - 1].data) : 0;
      return prev ? prev / 4 + this.blockOf(p) / 4 : NaN;
    };
    const ends = new Array<number>(packets.length).fill(NaN);
    for (let k = packets.length - 1; k >= 0; k--) {
      const pg = used[packets[k].page];
      const lastOnPage = k === packets.length - 1 || packets[k + 1].page !== packets[k].page;
      if (lastOnPage && pg.granule >= 0) ends[k] = pg.granule;
      else ends[k] = ends[k + 1] - dur(k + 1);
    }
    const own = packets.map((_, k) => k).filter((k) => packets[k].page >= firstOwn);
    if (!own.length) return null;
    const k0 = own[0], k1 = own[own.length - 1];
    const off = this.opus ? this.preskip : 0;
    let start: number;
    if (k0 > 0 && Number.isFinite(ends[k0 - 1])) start = ends[k0 - 1] - off;
    else if (base + pages[firstOwn].at === this.dataStart) start = 0;
    else {
      // no packet before ours in the buffer (pages larger than expected): fetch more before it and retry
      this.preBytes = Math.min(512 * 1024, this.preBytes * 2);
      throw new Error("[midicanvas] Ogg: chunk needs more data before it");
    }
    // At the end of the stream the granule may cut the last packet short. Decode it untrimmed (EOS cleared,
    // nominal granule) so the output end is known, then cut.
    const trueEnd = ends[k1] - off;
    let nominalEnd = trueEnd;
    const pageBytes = used.map((p) => data.subarray(p.at, p.at + p.size));
    let kFirst = k1; // first packet completing on the last page
    while (kFirst > 0 && packets[kFirst - 1].page === lastOwn) kFirst--;
    if (pages[lastOwn].flags & 4 && kFirst > 0 && Number.isFinite(ends[kFirst - 1]) && used[packets[kFirst - 1].page].granule >= 0) {
      // ends[kFirst - 1] comes from the previous page's granule, so it is not affected by the trim
      let e = ends[kFirst - 1];
      for (let k = kFirst; k <= k1; k++) e += dur(k);
      if (Number.isFinite(e) && e > ends[k1]) {
        nominalEnd = e - off;
        const pg = data.slice(pages[lastOwn].at, pages[lastOwn].at + pages[lastOwn].size);
        const dv = new DataView(pg.buffer);
        pg[5] &= ~4;
        dv.setUint32(6, e % 2 ** 32, true);
        dv.setUint32(10, Math.floor(e / 2 ** 32), true);
        pg.fill(0, 22, 26);
        dv.setUint32(22, oggCrc(pg), true);
        pageBytes[pageBytes.length - 1] = pg;
      }
    }
    // decode from the first page that still helps: the page holding the first complete packet, a few packets
    // before ours for warm-up
    const warm = Math.max(0, k0 - (this.opus ? 6 : 2));
    const fromPage = packets[warm].page;
    const bytes = concat([this.headers, ...pageBytes.slice(fromPage)]);
    const out = await decodeAt(this.sampleRate, bytes);
    const chans = tailAlign(out, start, nominalEnd, this.channels);
    const keep = Math.max(0, Math.min(chans[0].length, trueEnd - start));
    const c = clip(start, chans.map((ch) => ch.subarray(0, keep)), this.length);
    return c && { start: c.start, chans: c.chans, exact: true };
  }
}

// ------------------------------------------------------------------ MP4 / M4A (AAC)

interface Box {
  type: string;
  at: number; // payload start
  end: number;
}

function boxes(d: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = u32be(d, p);
    const type = ascii(d, p + 4, 4);
    let hdr = 8;
    if (size === 1) (size = u64be(d, p + 8)), (hdr = 16);
    else if (size === 0) size = to - p;
    if (size < hdr || p + size > to) break;
    out.push({ type, at: p + hdr, end: p + size });
    p += size;
  }
  return out;
}
const child = (d: Uint8Array, b: Box | undefined, type: string, skip = 0) => (b ? boxes(d, b.at + skip, b.end).find((c) => c.type === type) : undefined);

/** ADTS sampling-frequency indexes. */
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

class Mp4Format implements AudioFormat {
  readonly kind = "mp4";
  readonly preBytes: number;
  readonly postBytes: number;
  readonly minChunk = 32 * 1024;
  exactLength = true;
  private readonly preroll: number;

  constructor(
    readonly sampleRate: number,
    readonly channels: number,
    public length: number,
    /** Per packet: byte offset, size, start (output samples, after the edit list). */
    private readonly offs: Float64Array,
    private readonly sizes: Uint32Array,
    private readonly starts: Float64Array,
    private readonly ends: Float64Array,
    private readonly adts: { profile: number; sfi: number; ch: number },
    readonly dataStart: number,
    readonly dataEnd: number,
    sbr: boolean,
  ) {
    let max = 0;
    for (const s of sizes) max = Math.max(max, s);
    this.preroll = sbr ? 4 : 2;
    this.preBytes = max * (this.preroll + 1);
    this.postBytes = max;
  }

  static async probe(total: number, read: ReadFn): Promise<AudioFormat | null> {
    // walk the top-level boxes for moov (it may sit after mdat)
    let pos = 0, moov: Uint8Array | null = null;
    for (let guard = 0; guard < 64 && pos + 8 <= total && !moov; guard++) {
      const h = await read(pos, Math.min(total, pos + 16));
      let size = u32be(h, 0), hdr = 8;
      const type = ascii(h, 4, 4);
      if (size === 1) (size = u64be(h, 8)), (hdr = 16);
      else if (size === 0) size = total - pos;
      if (size < hdr) return null;
      if (type === "moov") moov = await read(pos, pos + size);
      if (type === "moof") return null; // fragmented
      pos += size;
    }
    if (!moov) return null;
    const m = moov;
    const root = boxes(m, 0, m.length)[0];
    const traks = boxes(m, root.at, root.end).filter((b) => b.type === "trak");
    const handler = (t: Box) => {
      const hd = child(m, child(m, t, "mdia"), "hdlr");
      return hd ? ascii(m, hd.at + 8, 4) : "";
    };
    if (traks.some((t) => handler(t) === "vide")) return null; // keep it simple: audio-only files
    const trak = traks.find((t) => handler(t) === "soun");
    if (!trak) return null;
    const mdia = child(m, trak, "mdia");
    const mdhd = child(m, mdia, "mdhd");
    const stbl = child(m, child(m, mdia, "minf"), "stbl");
    if (!mdhd || !stbl) return null;
    const timescale = m[mdhd.at] === 1 ? u32be(m, mdhd.at + 20) : u32be(m, mdhd.at + 12);
    const stsd = child(m, stbl, "stsd");
    const mp4a = stsd && boxes(m, stsd.at + 8, stsd.end)[0];
    if (!mp4a || mp4a.type !== "mp4a") return null;
    const entryRate = u32be(m, mp4a.at + 24) >>> 16;
    const esds = child(m, mp4a, "esds", 28);
    if (!esds) return null;
    // ES descriptor → decoder config → decoder specific info (AudioSpecificConfig)
    let p = esds.at + 4;
    const desc = (): { tag: number; len: number } => {
      const tag = m[p++];
      let len = 0;
      for (let k = 0; k < 4; k++) {
        const c = m[p++];
        len = (len << 7) | (c & 0x7f);
        if (!(c & 0x80)) break;
      }
      return { tag, len };
    };
    if (desc().tag !== 3) return null;
    p += 2;
    const fl = m[p++];
    if (fl & 0x80) p += 2;
    if (fl & 0x40) p += 1 + m[p];
    if (fl & 0x20) p += 2;
    if (desc().tag !== 4) return null;
    const oti = m[p];
    p += 13;
    if (oti !== 0x40 && oti !== 0x66 && oti !== 0x67) return null; // AAC only
    if (desc().tag !== 5) return null;
    // AudioSpecificConfig
    let bitPos = p * 8;
    const bits = (n: number) => {
      let v = 0;
      for (let k = 0; k < n; k++, bitPos++) v = (v << 1) | ((m[bitPos >> 3] >> (7 - (bitPos & 7))) & 1);
      return v;
    };
    const aot = () => {
      const t = bits(5);
      return t === 31 ? 32 + bits(6) : t;
    };
    const rate = () => {
      const i = bits(4);
      return i === 15 ? bits(24) : AAC_RATES[i] ?? 0;
    };
    let type = aot();
    const coreRate = rate();
    const ch = bits(4);
    let outRate = coreRate, sbr = false;
    if (type === 5 || type === 29) {
      sbr = true;
      outRate = rate();
      type = aot();
    }
    if (type < 1 || type > 4 || !ch || ch > 7) return null;
    if (!sbr && entryRate === coreRate * 2) (sbr = true), (outRate = entryRate); // implicit SBR
    const sfi = AAC_RATES.indexOf(coreRate);
    if (sfi < 0) return null;
    // sample table
    const stts = child(m, stbl, "stts"), stsz = child(m, stbl, "stsz"), stsc = child(m, stbl, "stsc");
    const stco = child(m, stbl, "stco"), co64 = child(m, stbl, "co64");
    if (!stts || !stsz || !stsc || !(stco || co64)) return null;
    const fixed = u32be(m, stsz.at + 4), n = u32be(m, stsz.at + 8);
    const sizes = new Uint32Array(n);
    for (let k = 0; k < n; k++) sizes[k] = fixed || u32be(m, stsz.at + 12 + k * 4);
    const chunkOffs: number[] = [];
    const cb = (stco ?? co64)!;
    const nc = u32be(m, cb.at + 4);
    for (let k = 0; k < nc; k++) chunkOffs.push(co64 ? u64be(m, cb.at + 8 + k * 8) : u32be(m, cb.at + 8 + k * 4));
    const offs = new Float64Array(n);
    const nsc = u32be(m, stsc.at + 4);
    let s = 0;
    for (let e = 0; e < nsc; e++) {
      const firstChunk = u32be(m, stsc.at + 8 + e * 12) - 1;
      const perChunk = u32be(m, stsc.at + 12 + e * 12);
      const nextFirst = e + 1 < nsc ? u32be(m, stsc.at + 8 + (e + 1) * 12) - 1 : nc;
      for (let c = firstChunk; c < nextFirst && s < n; c++) {
        let o = chunkOffs[c];
        for (let k = 0; k < perChunk && s < n; k++) {
          offs[s] = o;
          o += sizes[s++];
        }
      }
    }
    // edit list: priming samples to drop
    let mediaTime = 0;
    const elst = child(m, child(m, trak, "edts"), "elst");
    if (elst) {
      const v1 = m[elst.at] === 1, cnt = u32be(m, elst.at + 4);
      for (let e = 0, q = elst.at + 8; e < cnt; e++, q += v1 ? 20 : 12) {
        const mt = v1 ? u64be(m, q + 8) : u32be(m, q + 4);
        if (mt !== 0xffffffff && !(v1 && mt === 2 ** 64 - 1)) {
          mediaTime = mt;
          break;
        }
      }
    }
    const scale = outRate / timescale;
    const starts = new Float64Array(n), ends = new Float64Array(n);
    let t = 0, k = 0;
    const ne = u32be(m, stts.at + 4);
    for (let e = 0; e < ne; e++) {
      const count = u32be(m, stts.at + 8 + e * 8), delta = u32be(m, stts.at + 12 + e * 8);
      for (let c = 0; c < count && k < n; c++, k++) {
        starts[k] = Math.round((t - mediaTime) * scale);
        t += delta;
        ends[k] = Math.round((t - mediaTime) * scale);
      }
    }
    let lo = Infinity, hi = 0;
    for (let q = 0; q < n; q++) (lo = Math.min(lo, offs[q])), (hi = Math.max(hi, offs[q] + sizes[q]));
    if (!n || !Number.isFinite(lo)) return null;
    const length = Math.max(0, ends[n - 1]);
    return new Mp4Format(outRate, ch === 7 ? 8 : ch, length, offs, sizes, starts, ends, { profile: type - 1, sfi, ch }, lo, hi, sbr);
  }

  /** First packet at or after byte `pos`. */
  private packetAt(pos: number): number {
    let lo = 0, hi = this.offs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.offs[mid] < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  sampleAt(pos: number) {
    const k = this.packetAt(pos);
    return Math.max(0, k < this.starts.length ? this.starts[k] : this.length);
  }

  async decode(data: Uint8Array, base: number, a: number, b: number): Promise<PlacedAudio | null> {
    const k0 = this.packetAt(a);
    let k1 = k0;
    while (k1 < this.offs.length && this.offs[k1] < b) k1++;
    if (k1 <= k0) return null;
    let w = k0;
    while (w > 0 && k0 - w < this.preroll && this.offs[w - 1] >= base) w--;
    const parts: Uint8Array[] = [];
    const { profile, sfi, ch } = this.adts;
    for (let k = w; k < k1; k++) {
      const o = this.offs[k] - base, size = this.sizes[k];
      if (o < 0 || o + size > data.length) return null;
      const len = size + 7;
      parts.push(
        new Uint8Array([0xff, 0xf1, (profile << 6) | (sfi << 2) | (ch >> 2), ((ch & 3) << 6) | (len >> 11), (len >> 3) & 0xff, ((len & 7) << 5) | 0x1f, 0xfc]),
        data.subarray(o, o + size),
      );
    }
    const out = await decodeAt(this.sampleRate, concat(parts));
    // the last packet of the file may be cut short by the sample table, but decodes to a full frame
    const start = this.starts[k0], end = this.ends[k1 - 1];
    const full = this.starts[k1 - 1] + (k0 < k1 - 1 ? this.starts[k1 - 1] - this.starts[k1 - 2] : this.ends[k0] - this.starts[k0]);
    const chans = tailAlign(out, start, Math.max(end, full), this.channels).map((ch) => ch.subarray(0, end - start));
    const c = clip(start, chans, this.length);
    return c && { start: c.start, chans: c.chans, exact: true };
  }
}
