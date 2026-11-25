// Metronome scheduling during playback: click times on the context clock, accents, rate, seek, and settings / beat
// grid changes while playing.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, installAudioGlobals, type FakeBufferSource, type FakeGainNode } from "../support/fake-audio";
import { lane, setup, type PlayerEnv } from "./helpers";
import type { MetronomeOptions } from "../../src/core/metronome";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** Click sources: buffer source → per-click gain → metronome gain → engine output. */
function clicks(env: PlayerEnv): FakeBufferSource[] {
  const output = env.engine.output as unknown as FakeGainNode;
  return env.ctx.sources.filter((s) => {
    const g = s.outputs[0] as FakeGainNode | undefined;
    return !!s.started && !!g && (g.outputs[0] as FakeGainNode | undefined)?.outputs.includes(output);
  });
}
const clickGainOf = (s: FakeBufferSource) => (s.outputs[0] as FakeGainNode).gain.value;

/** 120 BPM 4/4: beats every 0.5 s, bars every 2 s; an 8 s song. */
async function withMetronome(metronome: MetronomeOptions = { enabled: true }, rate = 1) {
  const env = setup({ player: { metronome, playbackRate: rate } });
  await env.player.load({ notes: [lane(16)], bpm: 120 });
  await advance(0.777);
  await env.player.play();
  return { ...env, runStart: env.ctx.currentTime };
}

describe("metronome", () => {
  test("clicks on every beat at runStart + time; downbeats accented (own buffer, full gain)", async () => {
    const env = await withMetronome();
    await advance(2.45); // clicks are scheduled ~100 ms ahead: up to the 2.5 s beat
    const c = clicks(env);
    expect(c.map((s) => s.started!.when - env.runStart)).toEqual([0, 0.5, 1, 1.5, 2, 2.5].map((t) => expect.closeTo(t, 9)));
    expect(c.map(clickGainOf)).toEqual([1, 0.7, 0.7, 0.7, 1, 0.7]);
    expect(c[0].buffer).toBe(c[4].buffer);
    expect(c[0].buffer).not.toBe(c[1].buffer);
  });

  test("off by default; enabling it mid-play starts clicking from the current position", async () => {
    const env = await withMetronome({});
    await advance(1.1);
    expect(clicks(env)).toEqual([]);
    env.player.setMetronome({ enabled: true });
    await advance(0.5);
    const times = clicks(env).map((s) => s.started!.when - env.runStart);
    expect(times).toEqual([1.5].map((t) => expect.closeTo(t, 9)));
  });

  test("volume: the metronome bus gets gainDb (default -6 dB)", async () => {
    const env = await withMetronome({ enabled: true, gainDb: -12 });
    await advance(0.1);
    const bus = clicks(env)[0].outputs[0].outputs[0] as FakeGainNode;
    expect(bus.gain.final).toBeCloseTo(Math.pow(10, -12 / 20), 9);
  });

  test("follows the playback rate", async () => {
    const env = await withMetronome({ enabled: true }, 2);
    await advance(0.6);
    const times = clicks(env).map((s) => s.started!.when - env.runStart);
    expect(times.slice(0, 3)).toEqual([0, 0.25, 0.5].map((t) => expect.closeTo(t, 9)));
  });

  test("seek stops scheduled clicks and continues from the new position", async () => {
    const env = await withMetronome();
    await advance(0.45); // the 0.5 s click is already scheduled
    const before = clicks(env);
    env.player.seek(3.2);
    expect(before.every((s) => s.stopped)).toBe(true);
    const seekStart = env.ctx.currentTime;
    await advance(0.4);
    const after = clicks(env).filter((s) => !before.includes(s));
    expect(after.map((s) => s.started!.when - seekStart)).toEqual([expect.closeTo(0.3, 9)]); // the 3.5 s beat
  });

  test("subdivision adds quieter clicks between beats", async () => {
    const env = await withMetronome({ enabled: true, subdivision: 2 });
    await advance(0.7);
    expect(clicks(env).map(clickGainOf)).toEqual([1, 0.4, 0.7, 0.4]);
  });

  test("a beat grid set while playing takes over (beatSource auto)", async () => {
    const env = await withMetronome();
    await advance(0.2);
    env.player.setBeatGrid({ beats: [0.3, 0.9, 1.6], downbeats: [0.3] });
    await advance(1.6);
    // (the click at 0 from the tempo map was stopped and disconnected by the restart, so it isn't listed)
    const times = clicks(env).map((s) => s.started!.when - env.runStart);
    expect(times).toEqual([0.3, 0.9, 1.6].map((t) => expect.closeTo(t, 9)));
  });

  test("silent for notes without bpm (no beats to click on)", async () => {
    const env = setup({ player: { metronome: { enabled: true } } });
    await env.player.load({ notes: [lane(4)] });
    await env.player.play();
    await advance(1);
    expect(clicks(env)).toEqual([]);
  });
});
