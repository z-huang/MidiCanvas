/// <reference types="node" /> // @types/node comes with happy-dom; tsconfig limits "types" to vite/client
// src/core/audioloader.ts: ProgressiveAudio (one file in byte-range chunks) and AudioLoader (scheduling across
// tracks), against a mocked fetch serving byte ranges. Most tests use synthesized 16-bit WAV, which decodes in JS,
// so the loaded audio can be checked sample by sample.
//
// Layout of the default test file: 8 kHz mono 16-bit = 16000 bytes/s, 44-byte header. With the WAV minimum chunk of
// 64 KiB a 40 s file splits into 10 chunks of 64000 bytes = 4 s each: chunk k = bytes [44 + 64000k, 44 + 64000(k+1)).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AudioLoader, ProgressiveAudio, type ProgressiveListener } from "../../src/core/audioloader";
import { FFMPEG_BIN, ffmpegDecode, hasFfmpeg, installFakeAudio, makeWav, rangeServer, settle, type ServedRequest } from "./helpers";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const RATE = 8000;
const BPS = 2 * RATE; // bytes per second
const HEAD = 44;
const CHUNK = 64000; // bytes per chunk of a 40 s file = 4 s

/** Sample value at index i: distinct enough to catch misplaced audio. */
const value = (i: number) => ((i * 7919) % 60000) - 30000;
const wav = (seconds: number, rate = RATE) => makeWav({ sampleRate: rate, channels: 1, bits: 16, frames: Math.round(seconds * rate), sample: value });
/** Chunk index (default layout) of a request. */
const chunkOf = (r: ServedRequest) => (r.range ? Math.round((r.range[0] - HEAD) / CHUNK) : -1);

const State = { Idle: 0, Loading: 1, Done: 2, Failed: 3 } as const;

let decoded: { sampleRate: number; bytes: number }[];
beforeEach(() => {
  ({ decoded } = installFakeAudio(() => [new Float32Array(16)]));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function serve(files: Record<string, Uint8Array>, opts: Parameters<typeof rangeServer>[1] = {}) {
  const s = rangeServer(files, opts);
  vi.stubGlobal("fetch", s.fetch);
  return s;
}

function listen(pa: ProgressiveAudio) {
  const ev = { segments: 0, moved: 0, complete: 0, errors: [] as unknown[] };
  const l: ProgressiveListener = {
    segment: () => ev.segments++,
    moved: () => ev.moved++,
    complete: () => ev.complete++,
    error: (e) => ev.errors.push(e),
  };
  pa.listener = l;
  return ev;
}

/** Every sample of `pa.buffer()` equals the source (16-bit `value`). */
function expectWhole(pa: ProgressiveAudio, frames: number) {
  const d = pa.buffer().getChannelData(0);
  expect(d.length).toBe(frames);
  for (let i = 0; i < frames; i += 1) if (d[i] !== Math.fround(value(i) / 32768)) expect(d[i], `sample ${i}`).toBe(Math.fround(value(i) / 32768));
}

// ------------------------------------------------------------------ ProgressiveAudio.open

describe("ProgressiveAudio.open", () => {
  test("reads the header with one range request and lays out chunks of ~chunkSeconds over the data", async () => {
    const s = serve({ "/a.wav": wav(40) });
    const pa = await ProgressiveAudio.open("/a.wav");
    expect(s.requests).toEqual([{ url: "/a.wav", method: "GET", range: [0, 16384] }]);
    expect(pa.format?.kind).toBe("wav");
    expect(pa.total).toBe(HEAD + 40 * BPS);
    expect(pa.duration).toBe(40);
    expect(pa.chunks).toHaveLength(10);
    pa.chunks.forEach((c, k) => {
      expect([c.a, c.b]).toEqual([HEAD + k * CHUNK, HEAD + (k + 1) * CHUNK]);
      expect([c.s0, c.s1]).toEqual([k * 4 * RATE, (k + 1) * 4 * RATE]);
      expect(c.state).toBe(State.Idle);
    });
    expect(pa.progress).toEqual({ loaded: 0, total: pa.total });
    // all unloaded: peaks have the full length, but nothing in them
    expect(pa.peaks.duration).toBe(40);
    expect(Number.isNaN(pa.peaks.range(0, 40, 1).max[0])).toBe(true);
  });

  test("chunkSeconds sets the chunk size (never below the format's minimum)", async () => {
    serve({ "/a.wav": wav(40) });
    expect((await ProgressiveAudio.open("/a.wav", { chunkSeconds: 8 })).chunks).toHaveLength(5);
    expect((await ProgressiveAudio.open("/a.wav", { chunkSeconds: 0.5 })).chunks).toHaveLength(10); // 64 KiB minimum
  });

  test("a file shorter than one chunk (odd byte length) is one chunk", async () => {
    const bytes = new Uint8Array(HEAD + 1001 * 2 + 1);
    bytes.set(wav(1001 / RATE));
    serve({ "/s.wav": bytes });
    const pa = await ProgressiveAudio.open("/s.wav");
    expect(pa.chunks).toHaveLength(1);
    expect(pa.length).toBe(1001);
  });

  test("Content-Range hidden (CORS): the size comes from a HEAD request", async () => {
    const s = serve({ "/a.wav": wav(10) }, { hideContentRange: true });
    const pa = await ProgressiveAudio.open("/a.wav");
    expect(s.requests.map((r) => r.method)).toEqual(["GET", "HEAD"]);
    expect(pa.total).toBe(HEAD + 10 * BPS);
    expect(pa.format?.kind).toBe("wav");
  });

  test("no range support (200 with the whole body): one plain GET chunk, no format", async () => {
    serve({ "/a.wav": wav(10) }, { noRanges: true });
    const pa = await ProgressiveAudio.open("/a.wav");
    expect(pa.format).toBeNull();
    expect(pa.total).toBeNull();
    expect(pa.chunks).toEqual([expect.objectContaining({ a: 0, b: 0 })]);
    expect(pa.readyAt(0, 1)).toBe(false);
  });

  test("ranges but an unknown format: raw 1 MiB chunks, the probe's bytes reused", async () => {
    const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => i & 0xff);
    serve({ "/x.bin": big, "/small.bin": big.subarray(0, 1000) });
    const pa = await ProgressiveAudio.open("/x.bin");
    expect(pa.format).toBeNull();
    expect(pa.chunks.map((c) => [c.a, c.b])).toEqual([
      [0, 1048576],
      [1048576, 2097152],
      [2097152, big.length],
    ]);
    const small = await ProgressiveAudio.open("/small.bin");
    expect(small.chunks).toHaveLength(1);
    expect(small.chunks[0].state).toBe(State.Done); // the probe already holds the whole file
  });

  test("a header that claims an impossible format falls back to whole-file loading", async () => {
    const bytes = wav(1);
    new DataView(bytes.buffer).setUint16(22, 0, true); // 0 channels
    serve({ "/bad.wav": bytes });
    expect((await ProgressiveAudio.open("/bad.wav")).format).toBeNull();
  });

  test("HTTP errors on the probe reject", async () => {
    serve({});
    await expect(ProgressiveAudio.open("/missing.wav")).rejects.toThrow(/404/);
  });
});

// ------------------------------------------------------------------ ProgressiveAudio state

describe("ProgressiveAudio: segments, readyAt, coveredUntil, splitAt", () => {
  async function opened(seconds = 40) {
    serve({ "/a.wav": wav(seconds) });
    return ProgressiveAudio.open("/a.wav");
  }
  /** Load chunk k by hand (what the loader does). */
  async function load(pa: ProgressiveAudio, k: number) {
    const c = pa.chunks[k];
    const bytes = wav(40).subarray(c.a, c.b);
    await pa.ingest(c, c.a, bytes);
    c.state = State.Done;
  }

  test("readyAt / coveredUntil follow the loaded chunks; gaps read as silence in buffer()", async () => {
    const pa = await opened();
    const ev = listen(pa);
    expect(pa.readyAt(0, 2)).toBe(false);
    await load(pa, 0);
    await load(pa, 2);
    expect(ev.segments).toBe(2);
    expect(pa.coveredUntil(0)).toBe(4 * RATE);
    expect(pa.coveredUntil(5 * RATE)).toBe(5 * RATE); // nothing there
    expect(pa.coveredUntil(9 * RATE)).toBe(12 * RATE);
    expect(pa.readyAt(0, 2)).toBe(true);
    expect(pa.readyAt(2, 2)).toBe(true); // [2, 4] exactly covered
    expect(pa.readyAt(3, 2)).toBe(false); // runs into the gap at 4 s
    expect(pa.readyAt(8, 4)).toBe(true);
    // past the end: nothing to wait for
    expect(pa.readyAt(40, 2)).toBe(true);
    expect(pa.readyAt(39, 5)).toBe(false);
    // negative time = start
    expect(pa.readyAt(-1, 1)).toBe(true);
    const buf = pa.buffer().getChannelData(0);
    expect(buf.length).toBe(40 * RATE);
    expect(buf[100]).toBe(Math.fround(value(100) / 32768));
    expect(buf[5 * RATE]).toBe(0);
    expect(buf[9 * RATE]).toBe(Math.fround(value(9 * RATE) / 32768));
    // peaks: loaded parts drawn, the gap blank
    const pk = pa.peaks.range(0, 12, 3);
    expect(Number.isNaN(pk.max[0])).toBe(false);
    expect(Number.isNaN(pk.max[1])).toBe(true);
    expect(Number.isNaN(pk.max[2])).toBe(false);
  });

  test("readyAt does not stall on chunks that finished without audio (undecodable data) or a failed track", async () => {
    const pa = await opened();
    pa.chunks[0].state = State.Done; // done, but produced nothing
    expect(pa.readyAt(0, 2)).toBe(true);
    pa.chunks[1].state = State.Loading;
    expect(pa.readyAt(3, 2)).toBe(false);
    pa.failed = true;
    expect(pa.readyAt(3, 2)).toBe(true);
  });

  test("splitAt: an idle chunk is split at the seek target so loading can start right there", async () => {
    const pa = await opened();
    pa.splitAt(22 * RATE); // inside chunk 5 [20 s, 24 s)
    expect(pa.chunks).toHaveLength(11);
    expect([pa.chunks[5].a, pa.chunks[5].b]).toEqual([HEAD + 20 * BPS, HEAD + 22 * BPS]);
    expect([pa.chunks[6].a, pa.chunks[6].b]).toEqual([HEAD + 22 * BPS, HEAD + 24 * BPS]);
    expect(pa.chunks[6].s0).toBe(22 * RATE);
    expect(pa.chunks[5].s1).toBe(22 * RATE);
    // no split: at a boundary, at 0 / the end / past it, too close to a chunk edge, or a chunk already requested
    for (const s of [20 * RATE, 0, 40 * RATE, 50 * RATE, 22 * RATE + 100]) pa.splitAt(s);
    expect(pa.chunks).toHaveLength(11);
    pa.chunks[8].state = State.Loading;
    pa.splitAt(29 * RATE);
    expect(pa.chunks).toHaveLength(11);
  });

  test("an exact, loaded chunk that is split later is not split (complete or not progressive)", async () => {
    serve({ "/a.wav": wav(40) }, { noRanges: true });
    const pa = await ProgressiveAudio.open("/a.wav");
    pa.splitAt(10 * RATE);
    expect(pa.chunks).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ AudioLoader scheduling

describe("AudioLoader", () => {
  async function tracks(names: string[], seconds = 40, opts: Parameters<typeof rangeServer>[1] = {}) {
    const files: Record<string, Uint8Array> = {};
    for (const n of names) files[n] = wav(seconds);
    const o = { ...opts, manual: false };
    const s = serve(files, o);
    const pas = [];
    for (const n of names) pas.push(await ProgressiveAudio.open(n));
    s.requests.length = 0; // only chunk requests from here on
    o.manual = !!opts.manual; // hold chunk responses (not the header probes)
    return { s, pas };
  }

  test("loads every chunk; the result is the whole file; complete fires once; progress reaches the total", async () => {
    const { s, pas } = await tracks(["/a.wav"]);
    const [pa] = pas;
    const ev = listen(pa);
    const loader = new AudioLoader(() => 0);
    loader.add(pa);
    loader.pump();
    await loader.whenDone();
    expect(ev.complete).toBe(1);
    expect(ev.errors).toEqual([]);
    expect(ev.segments).toBe(10);
    expect(pa.complete).toBe(true);
    expect(loader.done).toBe(true);
    expect(pa.segments).toHaveLength(1);
    expect(pa.segments[0].start).toBe(0);
    expectWhole(pa, 40 * RATE);
    expect(pa.progress).toEqual({ loaded: pa.total, total: pa.total });
    expect(pa.readyAt(10, 100)).toBe(true);
    // each chunk once, in time order (single track, focus at 0)
    expect(s.requests.map(chunkOf)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(pa.peaks.range(0, 40, 1).max[0]).toBeGreaterThan(0.9);
  });

  // 02080a9: chunks of all tracks are interleaved, so every track gets the current time before anything later
  test("interleaves tracks: each track's next chunk in turn, not one file after another", async () => {
    const { s, pas } = await tracks(["/a.wav", "/b.wav", "/c.wav"]);
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    for (const pa of pas) loader.add(pa);
    loader.pump();
    await loader.whenDone();
    const order = s.requests.map((r) => `${r.url[1]}${chunkOf(r)}`);
    expect(order.slice(0, 9)).toEqual(["a0", "b0", "c0", "a1", "b1", "c1", "a2", "b2", "c2"]);
    expect(order).toHaveLength(30);
  });

  test("the track whose audio runs out soonest goes next (timeline offsets count)", async () => {
    const { s, pas } = await tracks(["/a.wav", "/b.wav"]);
    pas[1].offset = 8; // b starts at 8 s on the timeline
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    for (const pa of pas) loader.add(pa);
    loader.pump();
    await loader.whenDone();
    const order = s.requests.map((r) => `${r.url[1]}${chunkOf(r)}`);
    // a0 (urgent), a1 (4 s), then a2 (8 s) and b0 (8 s) tie → the one served less recently (b), …
    expect(order.slice(0, 6)).toEqual(["a0", "a1", "b0", "a2", "b1", "a3"]);
  });

  test("urgent first: while audio at the playhead is missing nothing else is requested, even with free slots", async () => {
    const { s, pas } = await tracks(["/a.wav", "/b.wav"], 40, { manual: true });
    const loader = new AudioLoader(() => 0, { concurrency: 3 });
    for (const pa of pas) loader.add(pa);
    loader.pump();
    await settle();
    // only the two chunks at the playhead are in flight; the third slot stays free
    expect(s.held.map((h) => `${h.req.url[1]}${chunkOf(h.req)}`)).toEqual(["a0", "b0"]);
    s.release();
    await settle();
    expect(s.held).toHaveLength(3); // now look-ahead fills all slots
    loader.dispose();
  });

  // 02080a9: after a seek, chunks at the new position come first; requests far from it are cancelled
  test("refocus (seek): far requests are aborted, the next ones start exactly at the new position", async () => {
    let focus = 0;
    const { s, pas } = await tracks(["/a.wav", "/b.wav"], 40, { manual: true });
    const ev = pas.map(listen);
    const loader = new AudioLoader(() => focus, { concurrency: 2 });
    for (const pa of pas) loader.add(pa);
    loader.pump();
    await settle();
    expect(s.held.map((h) => chunkOf(h.req))).toEqual([0, 0]);
    focus = 22; // inside chunk 5 (20–24 s)
    loader.refocus();
    await settle();
    // the in-flight requests at 0 s were cancelled (not counted as failures) …
    expect(s.aborted.map((r) => chunkOf(r))).toEqual([0, 0]);
    expect(ev.flatMap((e) => e.errors)).toEqual([]);
    // … and both tracks now load from 22 s: the chunk was split at the seek target
    expect(s.held.map((h) => [h.req.url, h.req.range![0]])).toEqual([
      ["/a.wav", HEAD + 22 * BPS],
      ["/b.wav", HEAD + 22 * BPS],
    ]);
    // the playhead becomes playable before anything earlier is loaded
    s.release();
    await settle();
    expect(pas[0].readyAt(22, 2)).toBe(true);
    expect(pas[0].readyAt(0, 1)).toBe(false);
    // the rest still loads in the end, including the aborted chunks
    const rest = (async () => {
      while (!loader.done) {
        s.release();
        await settle(2);
      }
    })();
    await loader.whenDone();
    await rest;
    expectWhole(pas[0], 40 * RATE);
    expectWhole(pas[1], 40 * RATE);
  });

  test("refocus keeps in-flight requests near the new position", async () => {
    let focus = 0;
    const { s, pas } = await tracks(["/a.wav"], 40, { manual: true });
    const loader = new AudioLoader(() => focus, { concurrency: 1 });
    loader.add(pas[0]);
    loader.pump();
    await settle();
    focus = 2; // still inside chunk 0
    loader.refocus();
    await settle();
    expect(s.aborted).toEqual([]);
    expect(s.held).toHaveLength(1);
    loader.dispose();
  });

  test("seek to exactly 0, to the end and past the end", async () => {
    for (const t of [0, 40, 55]) {
      const { s, pas } = await tracks(["/a.wav"]);
      const loader = new AudioLoader(() => t, { concurrency: 1 });
      loader.add(pas[0]);
      loader.refocus();
      await loader.whenDone();
      expect(pas[0].complete).toBe(true);
      expect(pas[0].chunks).toHaveLength(10); // nothing split
      // past the end nothing is urgent: everything loads in time order
      expect(s.requests.map(chunkOf)[0], `focus ${t}`).toBe(0);
      expectWhole(pas[0], 40 * RATE);
    }
  });

  // 261d34e: audible tracks load first; muted / un-soloed ones only once the audible ones have nothing left
  test("inaudible tracks get no requests while an audible one has anything left to load", async () => {
    const { s, pas } = await tracks(["/a.wav", "/m.wav"]);
    let mutedAudible = false;
    const loader = new AudioLoader(() => 0, { concurrency: 2 });
    loader.add(pas[0], () => true);
    loader.add(pas[1], () => mutedAudible);
    loader.pump();
    await loader.whenDone();
    const urls = s.requests.map((r) => r.url[1]);
    const lastA = urls.lastIndexOf("a"), firstM = urls.indexOf("m");
    // with 2 slots the muted track can only take the second slot once a's last chunk is in flight
    expect(firstM).toBeGreaterThanOrEqual(lastA);
    expect(urls.filter((u) => u === "m")).toHaveLength(10);
    expect(pas[1].complete).toBe(true);
  });

  // 261d34e: an inaudible track's missing audio at the playhead must not hold back the audible ones
  test("an inaudible track's urgent chunk does not block audible look-ahead; unmuting moves it to the front", async () => {
    const { s, pas } = await tracks(["/a.wav", "/m.wav"], 40, { manual: true });
    let mAudible = false;
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    loader.add(pas[0], () => true);
    loader.add(pas[1], () => mAudible);
    loader.pump();
    await settle();
    s.release();
    await settle();
    s.release();
    await settle();
    // a0, a1, a2 …: the muted track's chunk at the playhead isn't requested
    expect(s.requests.map((r) => `${r.url[1]}${chunkOf(r)}`)).toEqual(["a0", "a1", "a2"]);
    mAudible = true; // unmute: the player calls pump()
    s.release();
    await settle();
    loader.pump();
    expect(s.requests.at(-1)?.url).toBe("/m.wav");
    expect(chunkOf(s.requests.at(-1)!)).toBe(0);
    loader.dispose();
  });

  test('preload "metadata": nothing is downloaded until start(); start() begins at the focus', async () => {
    const { s, pas } = await tracks(["/a.wav"]);
    const loader = new AudioLoader(() => 30, { preload: "metadata", concurrency: 1 });
    loader.add(pas[0]);
    loader.pump();
    loader.refocus();
    await settle();
    expect(s.requests).toEqual([]);
    loader.start();
    loader.start(); // no-op
    await loader.whenDone();
    expect(s.requests[0].range![0]).toBe(HEAD + 30 * BPS); // chunk 28–32 s split at the focus
  });

  test("errors: a 404 fails the chunk at once (no retries), reports it; that track gives up, others go on", async () => {
    const { s, pas } = await tracks(["/a.wav", "/b.wav"], 40, { fail: (r) => (r.url === "/a.wav" && r.range?.[0] === HEAD + 2 * CHUNK ? 404 : undefined) });
    const ev = pas.map(listen);
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    for (const pa of pas) loader.add(pa);
    loader.pump();
    await loader.whenDone();
    expect(ev[0].errors).toHaveLength(1);
    expect(String(ev[0].errors[0])).toMatch(/a\.wav: 404/);
    expect(s.requests.filter((r) => r.url === "/a.wav" && chunkOf(r) === 2)).toHaveLength(1);
    expect(pas[0].failed).toBe(true);
    expect(pas[0].complete).toBe(false);
    expect(ev[0].complete).toBe(0);
    expect(pas[0].readyAt(8, 2)).toBe(true); // plays what it has rather than stalling
    expect(pas[0].chunks.filter((c) => c.state === State.Failed)).toHaveLength(1);
    // the other track is unaffected
    expect(ev[1].errors).toEqual([]);
    expect(pas[1].complete).toBe(true);
    expectWhole(pas[1], 40 * RATE);
  });

  test("errors: a transient 503 is retried and the file completes", async () => {
    let failed = 0;
    const { s, pas } = await tracks(["/a.wav"], 8, { fail: (r) => (chunkOf(r) === 1 && failed++ < 1 ? 503 : undefined) });
    const ev = listen(pas[0]);
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    loader.add(pas[0]);
    loader.pump();
    await loader.whenDone();
    expect(ev.errors).toEqual([]);
    expect(s.requests.filter((r) => chunkOf(r) === 1)).toHaveLength(2);
    expect(pas[0].complete).toBe(true);
    expectWhole(pas[0], 8 * RATE);
  });

  test("errors: a server that stops answering range requests fails after 3 tries", async () => {
    const files = { "/a.wav": wav(8) };
    serve(files);
    const pa = await ProgressiveAudio.open("/a.wav");
    const s = serve(files, { noRanges: true });
    const ev = listen(pa);
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    loader.add(pa);
    loader.pump();
    await loader.whenDone();
    expect(s.requests.filter((r) => chunkOf(r) === 0)).toHaveLength(3);
    // tries 1 and 2 are retried quietly; the third failure is reported once
    expect(ev.errors.map(String)).toEqual([expect.stringMatching(/stopped answering range requests/)]);
    expect(pa.failed).toBe(true);
  }, 10_000);

  test("no range support: the whole file in one GET, decoded once complete (gets priority)", async () => {
    const files = { "/whole.wav": wav(8), "/a.wav": wav(40) };
    const s = serve(files);
    const ranged = await ProgressiveAudio.open("/a.wav");
    serve(files, { noRanges: true });
    const whole = await ProgressiveAudio.open("/whole.wav");
    vi.stubGlobal("fetch", s.fetch);
    s.requests.length = 0;
    installFakeAudio((bytes) => {
      expect(bytes.length).toBe(files["/whole.wav"].length); // the exact file bytes
      return [new Float32Array(1234), new Float32Array(1234)];
    });
    const ev = listen(whole);
    const loader = new AudioLoader(() => 0, { concurrency: 1 });
    loader.add(ranged);
    loader.add(whole);
    loader.pump();
    await loader.whenDone();
    expect(s.requests[0]).toEqual({ url: "/whole.wav", method: "GET", range: null });
    expect(ev.complete).toBe(1);
    expect(whole.length).toBe(1234);
    expect(whole.channels).toBe(2);
    expect(whole.segments).toHaveLength(1);
    expect(whole.peaks.duration).toBeCloseTo(1234 / RATE * (RATE / whole.sampleRate), 6);
  });

  test("ranges + unknown format: raw chunks are reassembled byte-exactly and decoded once", async () => {
    const raw = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => (i * 31) & 0xff);
    serve({ "/x.bin": raw });
    const pa = await ProgressiveAudio.open("/x.bin");
    let got: Uint8Array | null = null;
    installFakeAudio((bytes) => {
      got = bytes.slice();
      return [new Float32Array(10)];
    });
    const loader = new AudioLoader(() => 0);
    loader.add(pa);
    loader.pump();
    await loader.whenDone();
    expect(pa.complete).toBe(true);
    expect(got!.length).toBe(raw.length);
    expect(got!.every((v, i) => v === raw[i])).toBe(true);
  });

  test("a whole-file decode error marks the track failed and reports it", async () => {
    serve({ "/x.bin": new Uint8Array(50000).fill(7) });
    const pa = await ProgressiveAudio.open("/x.bin");
    installFakeAudio(() => {
      throw new Error("EncodingError: unable to decode");
    });
    const ev = listen(pa);
    const loader = new AudioLoader(() => 0);
    loader.add(pa);
    loader.pump();
    await loader.whenDone();
    expect(pa.failed).toBe(true);
    expect(ev.errors.map(String)).toEqual([expect.stringMatching(/unable to decode/)]);
  });

  // Regression (fixed with this test suite): a file in a non-progressive format small enough for the 16 KB header
  // probe has no chunk left to request, so nothing ever settled it: it never completed, whenDone() never resolved and
  // the player (readyAt false) buffered forever.
  test("a non-progressive file the header probe read whole is decoded and completes", async () => {
    const tiny = new Uint8Array(5000).map((_, i) => i & 0xff);
    serve({ "/tiny.bin": tiny });
    const pa = await ProgressiveAudio.open("/tiny.bin");
    expect(pa.chunks.every((c) => c.state === State.Done)).toBe(true);
    let got: Uint8Array | null = null;
    installFakeAudio((bytes) => {
      got = bytes.slice();
      return [new Float32Array(300)];
    });
    const ev = listen(pa);
    const loader = new AudioLoader(() => 0, { preload: "metadata" });
    loader.add(pa);
    await loader.whenDone();
    expect(ev.complete).toBe(1);
    expect(pa.complete).toBe(true);
    expect(pa.length).toBe(300);
    expect(pa.readyAt(0, 1)).toBe(true);
    expect([...got!]).toEqual([...tiny]);
  });

  test("dispose: aborts requests, silences listeners, resolves whenDone", async () => {
    const { s, pas } = await tracks(["/a.wav"], 40, { manual: true });
    const ev = listen(pas[0]);
    const loader = new AudioLoader(() => 0);
    loader.add(pas[0]);
    loader.pump();
    await settle();
    const done = loader.whenDone();
    loader.dispose();
    await done;
    await settle();
    expect(s.aborted).toHaveLength(1);
    expect(pas[0].listener).toBeNull();
    expect(ev.errors).toEqual([]);
    loader.pump();
    expect(s.requests).toHaveLength(1);
  });

  test("an empty loader is done at once", async () => {
    await new AudioLoader(() => 0).whenDone();
    expect(decoded).toEqual([]);
  });
});

// ------------------------------------------------------------------ end to end with real codecs (ffmpeg)

describe.skipIf(!hasFfmpeg)("progressive loading of compressed files equals the whole-file decode (ffmpeg)", () => {
  /** A longer file made at test time (not committed): several chunks. */
  function encode(args: string[], ext: string, seconds = 40): Uint8Array {
    const dir = mkdtempSync(join(tmpdir(), "mc-audio-"));
    const out = join(dir, `f.${ext}`);
    try {
      const r = spawnSync(FFMPEG_BIN, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `sine=frequency=330:sample_rate=22050:duration=${seconds}`, ...args, out]);
      if (r.status !== 0) throw new Error(String(r.stderr));
      return new Uint8Array(readFileSync(out));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test.each([
    // name, extension, ffmpeg args, focus (s: loading starts there, so later chunks are placed before earlier ones), length (s)
    // VBR with a near-silent stretch (tiny frames: the bit reservoir reaches back over many of them)
    ["mp3 VBR", "mp3", ["-af", "volume=enable='between(t,10,20)':volume=0.003", "-c:a", "libmp3lame", "-q:a", "2"], 23, 120],
    ["mp3 CBR", "mp3", ["-c:a", "libmp3lame", "-b:a", "64k"], 31, 40],
    ["flac", "flac", ["-c:a", "flac"], 17, 40],
    ["opus", "opus", ["-c:a", "libopus", "-b:a", "48k"], 25, 40],
    // ffmpeg's ~1 s Ogg pages at 160 kb/s (~19 KB, past the 16 KB the probe reads): bigger than its first guess (4 KB), so the first chunks
    // end inside a page they own; that page was dropped (1 s of silence), now the chunk fetches more and retries
    ["opus, pages larger than the first guess", "opus", ["-f", "lavfi", "-i", "anoisesrc=d=40:a=0.3:r=22050", "-filter_complex", "amix=inputs=2", "-c:a", "libopus", "-b:a", "160k"], 0, 40],
    ["vorbis", "ogg", ["-ac", "2", "-c:a", "vorbis", "-strict", "-2"], 19, 240],
    ["aac", "m4a", ["-c:a", "aac", "-aac_pns", "0", "-b:a", "48k"], 21, 40],
  ] as const)("%s", async (_name, ext, args, focus, seconds) => {
    const file = encode([...args], ext, seconds);
    installFakeAudio(ffmpegDecode);
    serve({ "/f": file });
    const pa = await ProgressiveAudio.open("/f", { chunkSeconds: 1 });
    expect(pa.format).not.toBeNull();
    expect(pa.chunks.length).toBeGreaterThan(2);
    const ev = listen(pa);
    const loader = new AudioLoader(() => focus, { concurrency: 2 });
    loader.add(pa);
    loader.refocus();
    await loader.whenDone();
    expect(ev.errors).toEqual([]);
    expect(ev.complete).toBe(1);
    const full = await ffmpegDecode(file, pa.sampleRate);
    const got = pa.buffer();
    expect(got.length).toBe(pa.length);
    for (let c = 0; c < got.numberOfChannels; c++) {
      const d = got.getChannelData(c);
      let bad = -1;
      for (let i = 0; i < d.length && bad < 0; i++) if (!(Math.abs(d[i] - full[c][i]) <= 1e-6)) bad = i;
      expect(bad, `channel ${c}: first wrong sample`).toBe(-1);
    }
    if (pa.format!.kind === "mp3") expect(ev.moved).toBeGreaterThan(0); // provisional VBR/CBR chunks were moved
  }, 30_000);
});
