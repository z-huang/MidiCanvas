/// <reference types="node" /> // @types/node comes with happy-dom; tsconfig limits "types" to vite/client
// Shared helpers for the audio tests: fixtures, a fake Web Audio surface (AudioBuffer / OfflineAudioContext with a
// pluggable decoder), a byte-range HTTP server behind a mocked `fetch`, and an ffmpeg-backed decoder that stands in
// for the browser's decodeAudioData (Chrome decodes with ffmpeg too).

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

const FIXTURES = fileURLToPath(new URL("../fixtures/audio/", import.meta.url));

/** Bytes of a fixture in test/fixtures/audio (see generate.sh). */
export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(FIXTURES + name));
}

/** A ReadFn over in-memory bytes that records every read. */
export function reader(bytes: Uint8Array) {
  const reads: [number, number][] = [];
  const read = async (a: number, b: number) => {
    reads.push([a, b]);
    return bytes.subarray(a, Math.min(b, bytes.length));
  };
  return { read, reads };
}

// ------------------------------------------------------------------ fake Web Audio

/** Minimal AudioBuffer (the parts the library uses). */
export class FakeAudioBuffer {
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  private readonly data: Float32Array[];
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) {
    if (!(o.length > 0)) throw new RangeError(`AudioBuffer length must be > 0 (got ${o.length})`);
    this.length = o.length;
    this.numberOfChannels = o.numberOfChannels;
    this.sampleRate = o.sampleRate;
    this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(c: number): Float32Array {
    return this.data[c];
  }
  copyToChannel(src: Float32Array, c: number, start = 0) {
    this.data[c].set(src.subarray(0, Math.max(0, this.length - start)), start);
  }
  copyFromChannel(dst: Float32Array, c: number, start = 0) {
    dst.set(this.data[c].subarray(start, start + dst.length));
  }
}

/** Decoder used by the fake OfflineAudioContext: bytes → one array per channel. */
export type FakeDecoder = (bytes: Uint8Array, sampleRate: number) => Float32Array[] | Promise<Float32Array[]>;

export function bufferOf(chans: Float32Array[], sampleRate: number): AudioBuffer {
  const b = new FakeAudioBuffer({ length: chans[0].length, numberOfChannels: chans.length, sampleRate });
  chans.forEach((c, i) => b.copyToChannel(c, i));
  return b as unknown as AudioBuffer;
}

/**
 * Install AudioBuffer + OfflineAudioContext globals. `decode` backs decodeAudioData; `decoded` records the sample
 * rate and size of every call. Undo with `vi.unstubAllGlobals()`.
 */
export function installFakeAudio(decode: FakeDecoder = () => [new Float32Array(1)]) {
  // audioformats.ts caches one context per sample rate across tests: route every instance to the current decoder
  current = { decode, decoded: [] };
  vi.stubGlobal("AudioBuffer", FakeAudioBuffer);
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
  return { decoded: current.decoded };
}

let current: { decode: FakeDecoder; decoded: { sampleRate: number; bytes: number }[] } = { decode: () => [new Float32Array(1)], decoded: [] };

class FakeOfflineAudioContext {
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {}
  async decodeAudioData(ab: ArrayBuffer): Promise<AudioBuffer> {
    const { decode, decoded } = current;
    decoded.push({ sampleRate: this.sampleRate, bytes: ab.byteLength });
    const chans = await decode(new Uint8Array(ab), this.sampleRate);
    return bufferOf(chans, this.sampleRate);
  }
}

// ------------------------------------------------------------------ ffmpeg as decodeAudioData

const FFMPEG = [process.env.FFMPEG, "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"].find((p) => p && existsSync(p));
/** Whether ffmpeg is installed (the sample-exact decode tests need it; FFMPEG=/path overrides). */
export const hasFfmpeg = !!FFMPEG;
export const FFMPEG_BIN = FFMPEG ?? "ffmpeg";

/** Decode with ffmpeg at `sampleRate` (no resampling when it is the file's rate), like decodeAudioData. */
export const ffmpegDecode: FakeDecoder = (bytes, sampleRate) => {
  // from a file, not a pipe: MP4 with the moov box at the end needs a seekable input
  const dir = mkdtempSync(join(tmpdir(), "mc-decode-"));
  try {
    const input = join(dir, "in");
    writeFileSync(input, bytes);
    const args = ["-hide_banner", "-loglevel", "error", "-i", input, "-ar", String(sampleRate), "-c:a", "pcm_f32le", "-f", "wav", "pipe:1"];
    const r = spawnSync(FFMPEG!, args, { maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
    return wavChannels(new Uint8Array(r.stdout));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Interleaved float32 WAV (as ffmpeg writes it) → per-channel arrays. */
function wavChannels(d: Uint8Array): Float32Array[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let p = 12, ch = 1;
  while (p + 8 <= d.length) {
    const id = String.fromCharCode(d[p], d[p + 1], d[p + 2], d[p + 3]);
    let size = v.getUint32(p + 4, true);
    if (id === "fmt ") ch = v.getUint16(p + 10, true);
    if (id === "data") {
      if (size === 0xffffffff || p + 8 + size > d.length) size = d.length - p - 8;
      const n = Math.floor(size / 4 / ch);
      const out = Array.from({ length: ch }, () => new Float32Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out[c][i] = v.getFloat32(p + 8 + (i * ch + c) * 4, true);
      return out;
    }
    p += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}

// ------------------------------------------------------------------ byte-range server

export interface ServedRequest {
  url: string;
  method: string;
  /** Requested byte range [a, b) (null = plain GET). */
  range: [number, number] | null;
}

export interface RangeServerOptions {
  /** Answer range requests with 200 + the whole body (no range support). Default false. */
  noRanges?: boolean;
  /** Hide Content-Range (CORS without Access-Control-Expose-Headers): the size then comes from HEAD. */
  hideContentRange?: boolean;
  /** Per request: an HTTP status to fail with instead (e.g. 404, 503), or undefined to serve it. */
  fail?: (req: ServedRequest, index: number) => number | undefined;
  /** Hold responses until `release()` is called (to control the order of completion). */
  manual?: boolean;
}

/** A mocked `fetch` serving in-memory files with HTTP range semantics. Install with vi.stubGlobal("fetch", s.fetch). */
export function rangeServer(files: Record<string, Uint8Array>, opts: RangeServerOptions = {}) {
  const requests: ServedRequest[] = [];
  const held: { req: ServedRequest; go: () => void }[] = [];
  const aborted: ServedRequest[] = [];
  const fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? "GET";
    const h = new Headers(init.headers);
    const m = /bytes=(\d+)-(\d*)/.exec(h.get("range") ?? "");
    const range: [number, number] | null = m ? [Number(m[1]), m[2] ? Number(m[2]) + 1 : Infinity] : null;
    const req: ServedRequest = { url, method, range };
    const index = requests.push(req) - 1;
    if (opts.manual) {
      await new Promise<void>((go, fail) => {
        const entry = { req, go };
        held.push(entry);
        init.signal?.addEventListener("abort", () => {
          held.splice(held.indexOf(entry), 1);
          aborted.push(req);
          fail(new DOMException("Aborted", "AbortError"));
        });
      });
    }
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const body = files[url];
    const status = opts.fail?.(req, index);
    if (status) return new Response("error", { status, statusText: "Error" });
    if (!body) return new Response("not found", { status: 404, statusText: "Not Found" });
    const total = body.length;
    if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": String(total) } });
    if (!range || opts.noRanges) {
      return new Response(body.slice(), { status: 200, headers: { "content-length": String(total) } });
    }
    const a = range[0], b = Math.min(total, range[1]);
    if (a >= total) return new Response("", { status: 416, statusText: "Range Not Satisfiable" });
    const headers: Record<string, string> = { "content-length": String(b - a) };
    if (!opts.hideContentRange) headers["content-range"] = `bytes ${a}-${b - 1}/${total}`;
    return new Response(body.slice(a, b), { status: 206, headers });
  };
  /** Let held requests (manual mode) through: all, or those matching `which`. Returns how many. */
  const release = (which: (r: ServedRequest) => boolean = () => true) => {
    let n = 0;
    for (let i = 0; i < held.length; i++) {
      if (!which(held[i].req)) continue;
      held[i].go();
      held.splice(i--, 1);
      n++;
    }
    return n;
  };
  return { fetch: vi.fn(fetch), requests, held, aborted, release };
}

/** Wait for pending promise callbacks / timers queued by the code under test. */
export async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

// ------------------------------------------------------------------ WAV builder

/**
 * PCM WAV bytes. `sample(i, c)` gives the integer sample value (or float for float formats). `extra` chunks are
 * written between "fmt " and "data" (odd sizes get the RIFF pad byte).
 */
export function makeWav(o: {
  sampleRate: number;
  channels: number;
  bits: 8 | 16 | 24 | 32 | 64;
  float?: boolean;
  frames: number;
  sample: (i: number, c: number) => number;
  extra?: { id: string; size: number }[];
  /** Value written as the data chunk size (default: the real size). */
  dataSize?: number;
}): Uint8Array {
  const { sampleRate, channels, bits, frames } = o;
  const bps = bits / 8, ba = bps * channels;
  const extra = (o.extra ?? []).reduce((s, e) => s + 8 + e.size + (e.size & 1), 0);
  const dataBytes = frames * ba;
  const total = 12 + 24 + extra + 8 + dataBytes;
  const d = new Uint8Array(total);
  const v = new DataView(d.buffer);
  const str = (at: number, s: string) => [...s].forEach((ch, k) => (d[at + k] = ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, total - 8, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, o.float ? 3 : 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ba, true);
  v.setUint16(32, ba, true);
  v.setUint16(34, bits, true);
  let p = 36;
  for (const e of o.extra ?? []) {
    str(p, e.id);
    v.setUint32(p + 4, e.size, true);
    d.fill(0x41, p + 8, p + 8 + e.size);
    p += 8 + e.size + (e.size & 1);
  }
  str(p, "data");
  v.setUint32(p + 4, o.dataSize ?? dataBytes, true);
  p += 8;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++, p += bps) {
      const s = o.sample(i, c);
      if (o.float) bits === 32 ? v.setFloat32(p, s, true) : v.setFloat64(p, s, true);
      else if (bits === 8) v.setUint8(p, s + 128);
      else if (bits === 16) v.setInt16(p, s, true);
      else if (bits === 24) {
        v.setUint8(p, s & 0xff);
        v.setUint8(p + 1, (s >> 8) & 0xff);
        v.setUint8(p + 2, (s >> 16) & 0xff);
      } else v.setInt32(p, s, true);
    }
  }
  return d;
}
