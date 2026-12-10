// Level metering: Player.getLevel / hasLevel tap audio tracks after fader + pan, and the master output.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals, type FakeAnalyser, type FakeAudioNode } from "../support/fake-audio";
import { lane, samePlayer, setup, type PlayerEnv } from "./helpers";
import type { TestEngineOptions } from "../support/fake-audio";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

async function mixed(engine?: TestEngineOptions) {
  const env = setup({ engine });
  await env.player.load({ notes: [lane(8, { name: "Piano" })], audio: [{ src: audioBuffer(4), name: "Vox" }, { src: audioBuffer(4), name: "Gtr" }], progressiveAudio: false });
  return env;
}

/** The two analysers fed by the splitter that `node` feeds. */
function analysersOf(env: PlayerEnv, node: unknown): FakeAnalyser[] {
  const split = env.ctx.splitters.find((s) => (node as FakeAudioNode).outputs.includes(s));
  if (!split) return [];
  return env.ctx.analysers.filter((a) => split.outputs.includes(a));
}

describe("getLevel / hasLevel", () => {
  test("audio tracks, MIDI lanes and the master can be metered; unknown ids can't", async () => {
    const { player } = await mixed();
    expect(player.hasLevel("audio-0")).toBe(true);
    expect(player.hasLevel("midi-0")).toBe(true);
    expect(player.hasLevel()).toBe(true);
    expect(player.getLevel("nope")).toBeNull();
  });

  test("MIDI lanes can't be metered with a custom workletUrl (only the bundled worklet measures channels)", async () => {
    const { player } = await mixed({ workletUrl: "/my-processor.js" });
    expect(player.hasLevel("midi-0")).toBe(false);
    expect(player.getLevel("midi-0")).toBeNull();
    expect(player.hasLevel("audio-0")).toBe(true);
  });

  test("silence ([0, 0]) before anything has played, without creating analysers", async () => {
    const env = await mixed();
    expect(env.player.getLevel("audio-0")).toEqual([0, 0]);
    expect(env.ctx.analysers).toHaveLength(0);
  });

  test("a track is tapped after its panner (post-fader), one analyser per channel, reporting the sample peak", async () => {
    const env = await mixed();
    await env.player.play();
    await advance(0.1);
    expect(env.player.getLevel("audio-1")).toEqual([0, 0]);
    const pan = env.ctx.panners[1];
    const [l, r] = analysersOf(env, pan);
    expect(l && r).toBeTruthy();
    l.samples = [0.1, -0.5, 0.25];
    r.samples = [0.8, -1.2];
    expect(env.player.getLevel("audio-1")).toEqual([0.5, expect.closeTo(1.2, 5)]);
    // the tap is made once
    env.player.getLevel("audio-1");
    expect(env.ctx.analysers).toHaveLength(2);
    // the panner still feeds the engine output: the tap is a side branch
    expect(pan.outputs).toContain(env.engine.output);
  });

  test("the master taps the engine output, and reads silence while another player owns the engine", async () => {
    const env = await mixed();
    await env.player.play();
    env.player.getLevel();
    const [l] = analysersOf(env, env.engine.output);
    l.samples = [0.3];
    expect(env.player.getLevel()![0]).toBeCloseTo(0.3);
    const other = samePlayer(env);
    await other.load({ notes: [lane(4)] });
    await other.play();
    expect(env.player.getLevel()).toEqual([0, 0]);
    expect(other.getLevel()![0]).toBeCloseTo(0.3);
  });

  test("removing an audio track disconnects its tap", async () => {
    const env = await mixed();
    await env.player.play();
    env.player.getLevel("audio-0");
    const pan = env.ctx.panners[0];
    const split = env.ctx.splitters.find((s) => pan.outputs.includes(s))!;
    const srcs = env.ctx.sounding.filter((s) => s.outputs[0] === env.ctx.gains.find((g) => g.outputs.includes(pan)));
    env.player.removeTrack("audio-0");
    for (const s of srcs) s.onended?.(); // the fade-out ends: the nodes are released
    expect(split.outputs).toHaveLength(0);
    expect(env.player.getLevel("audio-0")).toBeNull();
  });
});

describe("MIDI lanes", () => {
  /** Two lanes on synth channels 0 and 1, plus a third sharing channel 1 (as a file's tracks can). */
  async function lanes() {
    const env = setup();
    await env.player.load({ notes: [lane(8, { name: "Piano", channel: 0 }), lane(8, { name: "Bass", channel: 1 }), lane(8, { name: "Pad", channel: 1 })] });
    return env;
  }

  test("a lane reads its synth channels through the engine; lanes sharing a channel read the same", async () => {
    const env = await lanes();
    const asked: number[] = [];
    const peaks: Record<number, number[]> = { 0: [0.5, 0.25], 1: [0.1, 0.7] };
    env.engine.channelLevel = (ch) => (asked.push(ch), peaks[ch] ?? [0, 0]);
    await env.player.play();
    const ids = env.player.tracks.map((t) => t.id);
    expect(env.player.getLevel(ids[0])).toEqual([0.5, 0.25]);
    expect(env.player.getLevel(ids[1])).toEqual([0.1, 0.7]);
    expect(env.player.getLevel(ids[2])).toEqual([0.1, 0.7]);
    expect(asked).toEqual([0, 1, 1]);
  });

  test("a lane on several channels shows the loudest per side", async () => {
    const env = await lanes();
    (env.player.tracks[0] as { channels: number[] }).channels = [0, 1];
    env.engine.channelLevel = (ch) => (ch === 0 ? [0.5, 0.1] : [0.2, 0.6]);
    await env.player.play();
    expect(env.player.getLevel(env.player.tracks[0].id)).toEqual([0.5, 0.6]);
  });

  test("silence while another player owns the engine (its channels are someone else's)", async () => {
    const env = await lanes();
    env.engine.channelLevel = () => [0.9, 0.9];
    await env.player.play();
    const other = samePlayer(env);
    await other.load({ notes: [lane(4)] });
    await other.play();
    expect(env.player.getLevel(env.player.tracks[0].id)).toEqual([0, 0]);
  });
});

describe("AudioEngine.channelLevel", () => {
  /** An engine whose worklet node is a fake: a port that records posts and dispatches messages. */
  function engineWithWorklet() {
    const env = setup();
    const posted: unknown[] = [];
    const port = new EventTarget() as EventTarget & { postMessage: (m: unknown) => void };
    port.postMessage = (m) => posted.push(m);
    const e = env.engine as unknown as { workletNode: unknown; synth: unknown };
    e.workletNode = { port };
    e.synth = env.synth;
    const deliver = (data: number[]) => port.dispatchEvent(new MessageEvent("message", { data: [{ type: "voiceCountChange", data: [] }, { type: "midicanvasLevels", data: new Float32Array(data), currentTime: 0 }] }));
    return { engine: env.engine, posted, deliver };
  }

  test("the first call turns measuring on in the worklet (once); levels then come from its messages", () => {
    const { engine, posted, deliver } = engineWithWorklet();
    expect(engine.channelLevel(1)).toEqual([0, 0]);
    expect(posted).toEqual([{ type: "midicanvasMeter", channelNumber: -1, data: 0.02 }]);
    deliver([0.5, 0.5, 0.25, 0.75]);
    expect(engine.channelLevel(1)).toEqual([0.25, 0.75]);
    expect(engine.channelLevel(0)).toEqual([0.5, 0.5]);
    expect(engine.channelLevel(5)).toEqual([0, 0]); // past what the worklet reported
    expect(posted).toHaveLength(1);
  });

  test("stale levels (no message for 200 ms: the context stopped rendering) read as silence", async () => {
    const { engine, deliver } = engineWithWorklet();
    engine.channelLevel(0);
    deliver([0.5, 0.5]);
    await advance(0.1);
    expect(engine.channelLevel(0)).toEqual([0.5, 0.5]);
    await advance(0.15);
    expect(engine.channelLevel(0)).toEqual([0, 0]);
  });

  test("no synthesizer yet, or a custom workletUrl: silence, nothing posted", () => {
    const env = setup({ engine: { workletUrl: "/x.js" } });
    expect(env.engine.canMeterChannels).toBe(false);
    expect(env.engine.channelLevel(0)).toEqual([0, 0]);
    expect(setup().engine.channelLevel(0)).toEqual([0, 0]);
  });
});
