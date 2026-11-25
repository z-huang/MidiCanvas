// src/core/audiostream.ts: AudioStream, the PCM store behind streaming audio tracks (Player.appendAudio, c6f1ffb).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AudioStream } from "../../src/core/audiostream";
import { bufferOf, installFakeAudio } from "./helpers";

beforeEach(() => {
  installFakeAudio();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const f32 = (...v: number[]) => Float32Array.from(v);
const all = (s: AudioStream, c: number) => [...s.toBuffer().getChannelData(c)];

describe("AudioStream", () => {
  test("Float32 mono into a stereo track is copied to both channels", () => {
    const s = new AudioStream(8000, 2);
    const out = s.append(f32(0.1, 0.2, 0.3));
    expect(out).toHaveLength(2);
    expect([...out[0]]).toEqual([...out[1]]);
    expect(s.length).toBe(3);
    expect(s.duration).toBeCloseTo(3 / 8000, 12);
    expect(all(s, 0)).toEqual([0.1, 0.2, 0.3].map(Math.fround));
    expect(all(s, 1)).toEqual([0.1, 0.2, 0.3].map(Math.fround));
  });

  test("Int16 samples are scaled by 1/32768", () => {
    const s = new AudioStream(8000, 1);
    s.append(Int16Array.from([0, 16384, -32768, 32767]));
    expect(all(s, 0)).toEqual([0, 0.5, -1, Math.fround(32767 / 32768)]);
  });

  test("per-channel arrays (mixed Int16 / Float32) and channel count from the first chunk (at most 2)", () => {
    const s = new AudioStream(8000);
    expect(s.channels).toBe(0);
    s.append([f32(1, 2), Int16Array.from([16384, -16384])]);
    expect(s.channels).toBe(2);
    expect(all(s, 0)).toEqual([1, 2]);
    expect(all(s, 1)).toEqual([0.5, -0.5]);
    const three = new AudioStream(8000);
    three.append([f32(1), f32(2), f32(3)]);
    expect(three.channels).toBe(2); // capped; the extra channel is dropped for a stereo track
    expect(all(three, 1)).toEqual([2]);
  });

  test("a mono track mixes extra channels down", () => {
    const s = new AudioStream(8000, 1);
    const out = s.append([f32(1, 0), f32(0, 1), f32(0.5, 0.5)]);
    expect(out).toHaveLength(1);
    expect([...out[0]]).toEqual([0.5, 0.5]);
  });

  test("AudioBuffer chunks: copied (not aliased); the sample rate must match", () => {
    const s = new AudioStream(8000);
    const buf = bufferOf([f32(0.25, 0.5)], 8000);
    const out = s.append(buf);
    expect(s.channels).toBe(1);
    buf.getChannelData(0)[0] = 9;
    expect(out[0][0]).toBe(0.25);
    expect(all(s, 0)).toEqual([0.25, 0.5]);
    expect(() => s.append(bufferOf([f32(1)], 44100))).toThrow(/sample rate 44100 ≠ track sample rate 8000/);
    expect(s.length).toBe(2);
    s.append(bufferOf([f32(1)], 8000.2)); // within half a Hz: accepted
    expect(s.length).toBe(3);
  });

  test("empty chunks are ignored and don't fix the channel count", () => {
    const s = new AudioStream(8000);
    expect(s.append(new Float32Array(0))).toEqual([]);
    expect(s.append([])).toEqual([]);
    expect(s.channels).toBe(0);
    expect(s.length).toBe(0);
  });

  test("many appends: data grows and keeps every sample in order", () => {
    const s = new AudioStream(1000, 2);
    let n = 0;
    for (let k = 0; k < 300; k++) {
      const len = 1 + ((k * 37) % 500);
      s.append([Float32Array.from({ length: len }, (_, i) => n + i), Float32Array.from({ length: len }, (_, i) => -(n + i))]);
      n += len;
    }
    expect(s.length).toBe(n);
    const l = s.toBuffer().getChannelData(0), r = s.toBuffer().getChannelData(1);
    expect(l.length).toBe(n);
    for (let i = 0; i < n; i++) {
      if (l[i] !== i || r[i] !== -i) expect([i, l[i], r[i]]).toEqual([i, i, -i]);
    }
  });

  test("toBuffer: cached until the next append; never empty (1 silent frame)", () => {
    const s = new AudioStream(8000);
    const empty = s.toBuffer();
    expect(empty.length).toBe(1);
    expect(empty.numberOfChannels).toBe(1);
    expect(empty.getChannelData(0)[0]).toBe(0);
    s.append(f32(0.5));
    const a = s.toBuffer();
    expect(s.toBuffer()).toBe(a);
    s.append(f32(0.25));
    const b = s.toBuffer();
    expect(b).not.toBe(a);
    expect(b.length).toBe(2);
    expect(b.sampleRate).toBe(8000);
  });

  test("chunkBuffer: one chunk as a buffer with the track's rate", () => {
    const s = new AudioStream(22050, 2);
    const chans = s.append(f32(0.1, -0.1));
    const b = s.chunkBuffer(chans);
    expect([b.length, b.numberOfChannels, b.sampleRate]).toEqual([2, 2, 22050]);
    expect([...b.getChannelData(1)]).toEqual([0.1, -0.1].map(Math.fround));
  });
});
