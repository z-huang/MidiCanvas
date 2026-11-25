// src/core/export.ts (d1fccf1): encodeWav, exportFileName, formats, renderMix's pure part (metronome clicks,
// normalisation), exportSong for MIDI / WAV / MP3 (lamejs) / Opus (WebCodecs, faked: checks the Ogg muxing).
// Rendering MIDI needs a soundfont and audio tracks an OfflineAudioContext graph, so the fake players here have
// no MIDI song and no audio tracks (a MIDI track without a song renders silence).
import { afterEach, describe, expect, test, vi } from "vitest";
import { encodeWav, EXPORT_FORMAT_LABELS, EXPORT_FORMATS, exportFileName, exportSong, renderMix } from "../../src/core/export";
import { clickGain, clickSamples } from "../../src/core/metronome";
import { probeFormat } from "../../src/core/audioformats";
import type { Player } from "../../src/core/player";
import { reader } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const u32 = (d: Uint8Array, i: number) => new DataView(d.buffer, d.byteOffset).getUint32(i, true);
const u16 = (d: Uint8Array, i: number) => new DataView(d.buffer, d.byteOffset).getUint16(i, true);
const str = (d: Uint8Array, i: number, n: number) => String.fromCharCode(...d.subarray(i, i + n));

describe("encodeWav", () => {
  test("44-byte header: RIFF/WAVE, PCM, stereo, 16-bit, rates and sizes", () => {
    const d = new Uint8Array(encodeWav(new Float32Array(10), new Float32Array(10), 48000));
    expect(d.length).toBe(44 + 10 * 4);
    expect(str(d, 0, 4)).toBe("RIFF");
    expect(u32(d, 4)).toBe(d.length - 8);
    expect(str(d, 8, 8)).toBe("WAVEfmt ");
    expect(u32(d, 16)).toBe(16);
    expect(u16(d, 20)).toBe(1); // PCM
    expect(u16(d, 22)).toBe(2); // channels
    expect(u32(d, 24)).toBe(48000);
    expect(u32(d, 28)).toBe(48000 * 4); // byte rate
    expect(u16(d, 32)).toBe(4); // block align
    expect(u16(d, 34)).toBe(16);
    expect(str(d, 36, 4)).toBe("data");
    expect(u32(d, 40)).toBe(40);
  });

  test("samples: interleaved L/R, asymmetric 16-bit scaling, clipped to ±1", () => {
    const l = Float32Array.from([0, 1, -1, 0.5, 2, -3]);
    const r = Float32Array.from([-0.5, 0.25, 1e-9, -1e-9, -2, 3]);
    const pcm = new Int16Array(encodeWav(l, r, 8000), 44);
    expect([...pcm]).toEqual([
      0, -16384, // 0 | -0.5
      32767, 8191, // 1 | 0.25 (truncated toward 0)
      -32768, 0, // -1 | tiny
      16383, 0, // 0.5 | -tiny
      32767, -32768, // clipped
      -32768, 32767,
    ]);
  });

  test("empty input gives a valid header-only file", () => {
    const d = new Uint8Array(encodeWav(new Float32Array(0), new Float32Array(0), 44100));
    expect(d.length).toBe(44);
    expect(u32(d, 40)).toBe(0);
  });

  test("round trip through the progressive WAV parser", async () => {
    const n = 3000;
    const l = Float32Array.from({ length: n }, (_, i) => Math.sin(i / 10) * 0.8);
    const r = Float32Array.from({ length: n }, (_, i) => Math.cos(i / 7) * 0.3);
    const d = new Uint8Array(encodeWav(l, r, 22050));
    const fmt = (await probeFormat(d, d.length, reader(d).read))!;
    expect([fmt.kind, fmt.sampleRate, fmt.channels, fmt.length]).toEqual(["wav", 22050, 2, n]);
    const p = (await fmt.decode(d, 0, fmt.dataStart, fmt.dataEnd))!;
    for (let i = 0; i < n; i++) {
      expect(Math.abs(p.chans[0][i] - l[i])).toBeLessThan(1 / 16000);
      expect(Math.abs(p.chans[1][i] - r[i])).toBeLessThan(1 / 16000);
    }
  });
});

describe("formats and file names", () => {
  test("EXPORT_FORMATS in menu order, each with a label", () => {
    expect(EXPORT_FORMATS).toEqual(["wav", "mp3", "opus", "midi"]);
    for (const f of EXPORT_FORMATS) expect(EXPORT_FORMAT_LABELS[f]).toBeTruthy();
    expect(EXPORT_FORMAT_LABELS.opus).toBe("Opus");
  });

  const player = (title?: string) => ({ title }) as unknown as Player;
  test.each([
    [undefined, undefined, "wav", "export.wav"],
    ["My Song", undefined, "mp3", "My Song.mp3"],
    ["take.mid", undefined, "wav", "take.wav"], // a known extension is replaced
    ["take.MIDI", undefined, "midi", "take.mid"],
    ["a.opus", undefined, "opus", "a.opus"],
    ["x.ogg", undefined, "opus", "x.opus"],
    ["band: live/take?1", undefined, "wav", "band_ live_take_1.wav"], // invalid characters
    ["notes.txt", undefined, "midi", "notes.txt.mid"], // unknown extensions are kept
    ["Title", "custom.wav", "mp3", "custom.mp3"], // base overrides the title
    ["Title", "  ", "wav", "export.wav"],
    ["", undefined, "opus", "export.opus"],
  ] as const)("title %j, base %j, %s → %j", (title, base, format, name) => {
    expect(exportFileName(player(title), format, base)).toBe(name);
  });
});

// ------------------------------------------------------------------ render / export with a fake player

interface FakeOpts {
  duration?: number;
  clicks?: { time: number; level: 0 | 1 | 2 }[];
  metronome?: Partial<{ enabled: boolean; frequency: number; accentFrequency: number; gainDb: number; accent: boolean }>;
  song?: { bytes: Uint8Array };
  tracks?: { kind: string }[];
}
function fakePlayer(o: FakeOpts = {}) {
  const audioLoaded = vi.fn(async () => {});
  const syncSongBytes = vi.fn();
  const p = {
    duration: o.duration ?? 1,
    tracks: o.tracks ?? [{ kind: "midi", id: "midi-0" }],
    song: o.song ?? null,
    title: "t",
    audioLoaded,
    syncSongBytes,
    metronome: { enabled: false, frequency: 1000, accentFrequency: 1500, gainDb: 0, accent: true, ...o.metronome },
    metronomeClicks: vi.fn(() => o.clicks ?? []),
  };
  return p as typeof p & Player;
}

describe("renderMix", () => {
  test("length = (duration + tail) × rate; waits for progressive audio; silence without MIDI / audio", async () => {
    const p = fakePlayer({ duration: 0.5 });
    const progress: number[] = [];
    const [l, r] = await renderMix(p, { sampleRate: 8000, tail: 0.25, onProgress: (f) => progress.push(f) });
    expect(p.audioLoaded).toHaveBeenCalled();
    expect(l.length).toBe(6000);
    expect(r.length).toBe(6000);
    expect(l.every((v) => v === 0)).toBe(true);
    expect(progress.at(-1)).toBe(1);
  });

  test("nothing to export: no tracks, or zero length", async () => {
    await expect(renderMix(fakePlayer({ tracks: [] }))).rejects.toThrow(/nothing to export/);
    await expect(renderMix(fakePlayer({ duration: 0 }), { tail: 0 })).rejects.toThrow(/nothing to export/);
  });

  test('metronome: true mixes the clicks at their times (accent on downbeats); "auto" only when enabled', async () => {
    const clicks = [
      { time: 0, level: 0 as const },
      { time: 0.5, level: 1 as const },
    ];
    const sr = 8000;
    const p = fakePlayer({ duration: 1, clicks, metronome: { gainDb: -6, enabled: false } });
    const [l, r] = await renderMix(p, { sampleRate: sr, tail: 0, metronome: true });
    const g = Math.pow(10, -6 / 20);
    const accent = clickSamples(sr, 1500), normal = clickSamples(sr, 1000);
    for (const i of [1, 10, 100]) {
      expect(l[i]).toBeCloseTo(accent[i] * g * clickGain(0, true), 6);
      expect(l[4000 + i]).toBeCloseTo(normal[i] * g * clickGain(1, true), 6);
    }
    expect([...l]).toEqual([...r]);
    expect(p.metronomeClicks).toHaveBeenCalledWith(0, 1);

    const [silent] = await renderMix(fakePlayer({ clicks }), { sampleRate: sr, metronome: "auto" });
    expect(silent.every((v) => v === 0)).toBe(true);
    const [on] = await renderMix(fakePlayer({ clicks, metronome: { enabled: true } }), { sampleRate: sr, metronome: "auto" });
    expect(on.some((v) => v !== 0)).toBe(true);
  });

  test("a click near the end is cut at the buffer end (no overflow)", async () => {
    const p = fakePlayer({ duration: 1, clicks: [{ time: 0.999, level: 1 }] });
    const [l] = await renderMix(p, { sampleRate: 8000, tail: 0, metronome: true });
    expect(l.length).toBe(8000);
    expect(l[7999]).not.toBe(0);
  });

  test("normalisation: only turns down when clipping unless normalize is set; peak −0.1 dBFS", async () => {
    const loud = fakePlayer({ clicks: [0, 0.01, 0.02].map((time) => ({ time, level: 0 as const })), metronome: { gainDb: 12 } });
    const [l] = await renderMix(loud, { sampleRate: 8000, metronome: true });
    expect(Math.max(...l.map(Math.abs))).toBeCloseTo(0.989, 5);

    const quiet = () => fakePlayer({ clicks: [{ time: 0, level: 2 }], metronome: { gainDb: -20 } });
    const [q] = await renderMix(quiet(), { sampleRate: 8000, metronome: true });
    expect(Math.max(...q.map(Math.abs))).toBeLessThan(0.1);
    const [n] = await renderMix(quiet(), { sampleRate: 8000, metronome: true, normalize: true });
    expect(Math.max(...n.map(Math.abs))).toBeCloseTo(0.989, 5);
  });
});

describe("exportSong", () => {
  test("MIDI: the loaded file's bytes (synced first)", async () => {
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64]);
    const p = fakePlayer({ song: { bytes } });
    const blob = await exportSong(p, "midi");
    expect(p.syncSongBytes).toHaveBeenCalled();
    expect(blob.type).toBe("audio/midi");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([...bytes]);
    await expect(exportSong(fakePlayer(), "midi")).rejects.toThrow(/no MIDI loaded/);
  });

  test("WAV: 16-bit stereo at the requested rate; progress ends at 1", async () => {
    const progress: number[] = [];
    const blob = await exportSong(fakePlayer({ duration: 0.5 }), "wav", { sampleRate: 22050, tail: 0, onProgress: (f) => progress.push(f) });
    expect(blob.type).toBe("audio/wav");
    const d = new Uint8Array(await blob.arrayBuffer());
    expect(u32(d, 24)).toBe(22050);
    expect(u32(d, 40)).toBe(Math.ceil(0.5 * 22050) * 4);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((f, i) => i === 0 || f >= progress[i - 1])).toBe(true);
  });

  test("MP3 (lamejs): a stream the progressive MP3 parser reads back at the right rate / channels / length", async () => {
    const p = fakePlayer({ duration: 2, clicks: [0, 0.5, 1, 1.5].map((time) => ({ time, level: 1 as const })) });
    const blob = await exportSong(p, "mp3", { sampleRate: 44100, tail: 0, metronome: true, mp3Bitrate: 128 });
    expect(blob.type).toBe("audio/mpeg");
    const d = new Uint8Array(await blob.arrayBuffer());
    // 128 kbps × 2 s ≈ 32 KB
    expect(d.length).toBeGreaterThan(28000);
    expect(d.length).toBeLessThan(40000);
    const fmt = (await probeFormat(d.subarray(0, 16384), d.length, reader(d).read))!;
    expect([fmt.kind, fmt.sampleRate, fmt.channels]).toEqual(["mp3", 44100, 2]);
    // within a few frames of 2 s (encoder delay / padding, no LAME tag)
    expect(Math.abs(fmt.length - 2 * 44100)).toBeLessThan(4 * 1152);
  }, 20_000);

  test("Opus without WebCodecs fails with a clear message", async () => {
    vi.stubGlobal("AudioEncoder", undefined);
    await expect(exportSong(fakePlayer(), "opus", { tail: 0 })).rejects.toThrow(/needs WebCodecs/);
  });

  test("Opus: packets muxed into valid Ogg pages (CRC, granules, pre-skip, EOS) at 48 kHz", async () => {
    // fake WebCodecs: one 20 ms "packet" per 960 frames, with a valid Opus TOC byte (config 31: 20 ms CELT FB)
    const configs: unknown[] = [];
    class FakeAudioData {
      numberOfFrames: number;
      timestamp: number;
      constructor(o: { numberOfFrames: number; timestamp: number; sampleRate: number }) {
        this.numberOfFrames = o.numberOfFrames;
        this.timestamp = o.timestamp;
        expect(o.sampleRate).toBe(48000);
      }
      close() {}
    }
    class FakeAudioEncoder {
      encodeQueueSize = 0;
      private pending = 0;
      constructor(private readonly init: { output: (chunk: unknown, meta?: unknown) => void }) {}
      static async isConfigSupported(c: unknown) {
        configs.push(c);
        return { supported: true };
      }
      configure() {}
      encode(data: FakeAudioData) {
        this.pending += data.numberOfFrames;
        while (this.pending >= 960) this.emit(960);
      }
      private emit(frames: number) {
        this.pending -= frames;
        const bytes = new Uint8Array(300).fill(0x11);
        bytes[0] = (31 << 3) | 0; // one frame
        this.init.output({ byteLength: bytes.length, duration: (frames / 48000) * 1e6, copyTo: (dst: Uint8Array) => dst.set(bytes) });
      }
      async flush() {
        // like libopus: the 312-sample lookahead comes out at the end, in whole 20 ms packets
        this.pending += 312;
        while (this.pending > 0) this.emit(960);
      }
      close() {}
    }
    vi.stubGlobal("AudioEncoder", FakeAudioEncoder);
    vi.stubGlobal("AudioData", FakeAudioData);

    const duration = 2.5; // 2.5 s → 125 packets of 300 bytes: more than one page (≥ 1 s or 255 segments per page)
    const blob = await exportSong(fakePlayer({ duration }), "opus", { tail: 0, sampleRate: 22050, opusBitrate: 64000 });
    expect(blob.type).toBe("audio/ogg; codecs=opus");
    expect(configs).toEqual([{ codec: "opus", sampleRate: 48000, numberOfChannels: 2, bitrate: 64000 }]); // always 48 kHz
    const d = new Uint8Array(await blob.arrayBuffer());

    // walk the pages: header, tags, then audio; sequence numbers count up; last page has EOS
    const pages: { flags: number; granule: number; seq: number; at: number }[] = [];
    for (let p = 0; p < d.length; ) {
      expect(str(d, p, 4)).toBe("OggS");
      const nseg = d[p + 26];
      let body = 0;
      for (let k = 0; k < nseg; k++) body += d[p + 27 + k];
      pages.push({ flags: d[p + 5], granule: u32(d, p + 6), seq: u32(d, p + 18), at: p });
      p += 27 + nseg + body;
    }
    expect(pages[0].flags).toBe(0x02); // BOS
    expect(str(d, pages[0].at + 28, 8)).toBe("OpusHead");
    expect(str(d, pages[1].at + 28, 8)).toBe("OpusTags");
    expect(pages.map((p) => p.seq)).toEqual(pages.map((_, i) => i));
    expect(pages.at(-1)!.flags).toBe(0x04); // EOS
    expect(pages.length).toBeGreaterThan(4);
    for (let i = 3; i < pages.length; i++) expect(pages[i].granule).toBeGreaterThan(pages[i - 1].granule);
    // pre-skip 312 (built OpusHead); the packets run past the end, the final granule cuts at pre-skip + exact length
    expect(u16(d, pages[0].at + 28 + 10)).toBe(312);
    expect(pages.at(-1)!.granule).toBe(312 + duration * 48000);

    // the progressive Ogg parser accepts it (all CRCs valid) and gets the exact length back
    const fmt = (await probeFormat(d.subarray(0, 16384), d.length, reader(d).read))!;
    expect([fmt.kind, fmt.sampleRate, fmt.channels, fmt.length]).toEqual(["ogg", 48000, 2, duration * 48000]);
  });
});
