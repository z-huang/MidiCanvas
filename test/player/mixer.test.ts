// Mixer: mute / solo / gain / pan for MIDI lanes (synth channels) and audio tracks (gain + panner nodes).
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals, type FakeGainNode, type FakeStereoPannerNode } from "../support/fake-audio";
import { note, smf, tempo, trackName } from "../support/midi";
import { lane, record, setup, type PlayerEnv } from "./helpers";
import type { Player } from "../../src/core/player";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

const params = (env: PlayerEnv, ch: number) => env.synth.midiChannels[ch].params;
const db = (x: number) => Math.pow(10, x / 20);

/** Piano (ch 0), bass (ch 1), strings (ch 2) as a notes song. */
async function threeLanes(o: Parameters<typeof setup>[0] = {}) {
  const env = setup(o);
  await env.player.load({
    notes: [lane(8, { name: "Piano", channel: 0 }), lane(8, { name: "Bass", program: 33, channel: 1 }), lane(8, { name: "Strings", program: 48, channel: 2 })],
  });
  return env;
}

/** The gain / panner nodes of an audio track: the gain node feeding a panner that feeds the engine output. */
function audioNodes(env: PlayerEnv, index: number): { gain: FakeGainNode; pan: FakeStereoPannerNode } {
  const output = env.engine.output as unknown as FakeGainNode;
  const pans = env.ctx.panners.filter((p) => p.outputs.includes(output));
  const pan = pans[index];
  const gain = env.ctx.gains.find((g) => g.outputs.includes(pan))!;
  return { gain, pan };
}

describe("MIDI lanes → synth channels", () => {
  test("mute silences only that lane's channel", async () => {
    const env = await threeLanes();
    await env.player.play();
    env.player.setMuted("midi-1", true);
    expect([0, 1, 2].map((c) => params(env, c).isMuted)).toEqual([false, true, false]);
    env.player.setMuted("midi-1", false);
    expect(params(env, 1).isMuted).toBe(false);
  });

  test("solo mutes every other lane; several solos add up", async () => {
    const env = await threeLanes();
    await env.player.play();
    env.player.setSolo("midi-2", true);
    expect([0, 1, 2].map((c) => params(env, c).isMuted)).toEqual([true, true, false]);
    env.player.setSolo("midi-0", true);
    expect([0, 1, 2].map((c) => params(env, c).isMuted)).toEqual([false, true, false]);
  });

  test("a soloed lane is audible even when muted (with any solo active, only the solo flags count)", async () => {
    const env = await threeLanes();
    await env.player.play();
    env.player.setMixer("midi-0", { muted: true, solo: true });
    expect(env.player.isAudible("midi-0")).toBe(true);
    expect(params(env, 0).isMuted).toBe(false);
  });

  test("soloOnly is exclusive and soloOnly(null) clears all solos", async () => {
    const env = await threeLanes();
    await env.player.play();
    const ev = record(env.player, "mixer");
    env.player.setSolo("midi-0", true);
    env.player.soloOnly("midi-1");
    expect(env.player.tracks.map((t) => env.player.getMixer(t.id).solo)).toEqual([false, true, false]);
    expect([0, 1, 2].map((c) => params(env, c).isMuted)).toEqual([true, false, true]);
    env.player.soloOnly(null);
    expect([0, 1, 2].map((c) => params(env, c).isMuted)).toEqual([false, false, false]);
    // one event per track per soloOnly, plus the setSolo
    expect(ev).toHaveLength(1 + 3 + 3);
  });

  test("gain in dB → linear channel gain; -120 dB and below is silence", async () => {
    const env = await threeLanes();
    await env.player.play();
    env.player.setGainDb("midi-0", -6);
    expect(params(env, 0).gain).toBeCloseTo(db(-6), 9);
    env.player.setGainDb("midi-0", 6);
    expect(params(env, 0).gain).toBeCloseTo(db(6), 9);
    env.player.setGainDb("midi-0", -120);
    expect(params(env, 0).gain).toBe(0);
    env.player.setGainDb("midi-0", -119);
    expect(params(env, 0).gain).toBeGreaterThan(0);
  });

  test("pan is clamped to [-1, 1]", async () => {
    const env = await threeLanes();
    await env.player.play();
    env.player.setPan("midi-0", 3);
    expect(params(env, 0).pan).toBe(1);
    expect(env.player.getMixer("midi-0").pan).toBe(1);
    env.player.setPan("midi-0", -0.25);
    expect(params(env, 0).pan).toBe(-0.25);
  });

  test("mixer event carries a copy of the new state; unknown ids are ignored", async () => {
    const env = await threeLanes();
    const ev = record(env.player, "mixer");
    env.player.setMixer("midi-0", { gainDb: -3, pan: 0.5 });
    env.player.setMixer("nope", { muted: true });
    expect(ev.map((e) => e.payload)).toEqual([{ trackId: "midi-0", state: { muted: false, solo: false, gainDb: -3, trimDb: 0, pan: 0.5 } }]);
    const state = env.player.getMixer("midi-0");
    state.gainDb = 99;
    expect(env.player.getMixer("midi-0").gainDb).toBe(-3);
  });

  test("changes made before playing reach the synth on play (not before: the engine isn't ours yet)", async () => {
    const env = await threeLanes();
    env.player.setMuted("midi-0", true);
    expect(env.synth.log).toEqual([]);
    await env.player.play();
    expect(params(env, 0).isMuted).toBe(true);
  });

  test("lanes sharing a channel: the channel is muted only when all of them are; gain / pan are averaged", async () => {
    // two SMF tracks on channel 0 → two lanes (split by track) on one synth channel
    const bytes = smf([
      [tempo(0, 120)],
      [trackName("A"), ...note(0, 480, 0, 60)],
      [trackName("B"), ...note(0, 480, 0, 64)],
    ]);
    const env = setup();
    await env.player.load({ midi: bytes, parse: { splitBy: "track" } });
    expect(env.player.tracks.map((t) => t.kind === "midi" && t.channels)).toEqual([[0], [0]]);
    await env.player.play();
    env.player.setMuted("midi-0", true);
    expect(params(env, 0).isMuted).toBe(false);
    env.player.setMuted("midi-1", true);
    expect(params(env, 0).isMuted).toBe(true);
    env.player.setMixer("midi-0", { muted: false, gainDb: -120, pan: -1 });
    env.player.setMixer("midi-1", { gainDb: 0, pan: 0 });
    expect(params(env, 0).gain).toBeCloseTo(0.5, 9);
    expect(params(env, 0).pan).toBeCloseTo(-0.5, 9);
  });
});

// Regression: 708fb29 / 6bb763b. Two drum lanes used to share channel 9 (the synth mutes per channel), so one could
// not be muted / soloed without the other. Each drum lane gets its own percussion channel (9, 25, 41…).
describe("drum lanes and channels >= 16", () => {
  async function twoDrums() {
    const env = setup();
    await env.player.load({ notes: [lane(8, { name: "Kit A", isDrum: true }, 36), lane(8, { name: "Kit B", isDrum: true }, 38)] });
    return env;
  }

  test("two drum lanes mute and solo separately", async () => {
    const env = await twoDrums();
    expect(env.player.tracks.map((t) => t.kind === "midi" && t.channels)).toEqual([[9], [25]]);
    await env.player.play();
    await advance(0.05); // channel 25 is created by the synth a round trip later
    env.player.setMuted("midi-0", true);
    expect([params(env, 9).isMuted, params(env, 25).isMuted]).toEqual([true, false]);
    env.player.soloOnly("midi-0");
    expect([params(env, 9).isMuted, params(env, 25).isMuted]).toEqual([false, true]);
  });

  // Regression: 6b4385c. addNewChannel() only posts to the worklet; the old `while (midiChannels.length <= ch)
  // addNewChannel()` loop never ended for channels >= 16 (the page hung). Channels are requested once, and a lane on a
  // channel that doesn't exist yet gets its mute applied as soon as the channel arrives, before any of its notes.
  test("a muted lane on channel 20: channels requested once, muted before its first note", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(8, { channel: 0 }), lane(8, { channel: 20 })], trackOverrides: { "midi-1": { muted: true } } });
    await env.player.play();
    const adds = () => env.synth.log.filter((e) => e.type === "addNewChannel").length;
    expect(adds()).toBe(5); // 16..20
    expect(env.synth.midiChannels).toHaveLength(16); // not there yet
    expect(env.synth.noteOns().filter((n) => n.channel === 20)).toEqual([]); // held back: it can't be muted yet
    expect(env.synth.noteOns().filter((n) => n.channel === 0).length).toBeGreaterThan(0);
    await advance(1);
    expect(adds()).toBe(5); // no repeated requests while waiting
    const muteAt = env.synth.log.findIndex((e) => e.type === "param" && e.channel === 20 && e.name === "isMuted" && e.value === true);
    const firstNote = env.synth.log.findIndex((e) => e.type === "noteOn" && e.channel === 20);
    expect(muteAt).toBeGreaterThanOrEqual(0);
    expect(firstNote).toBeGreaterThan(muteAt);
  });

  test("previewNote on a lane on channel >= 16 creates the channel before the program change and the note", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(2, { channel: 17, program: 40 })] });
    await env.player.previewNote(64, "midi-0");
    const log = env.synth.log;
    const lastAdd = log.map((e) => e.type).lastIndexOf("addNewChannel");
    const prog = log.findIndex((e) => e.type === "programChange" && e.channel === 17 && e.program === 40);
    const on = log.findIndex((e) => e.type === "noteOn" && e.channel === 17 && e.pitch === 64);
    expect(log.filter((e) => e.type === "addNewChannel")).toHaveLength(2);
    expect(lastAdd).toBeLessThan(prog);
    expect(prog).toBeLessThan(on);
  });
});

// Per-track trim: a hidden pre-fader gain (loudness normalisation) that the fader doesn't show.
describe("trimDb (hidden pre-fader gain)", () => {
  test("MIDI: channel gain = fader × trim; the fader value stays as it was", async () => {
    const env = setup();
    await env.player.load({
      notes: [lane(8, { name: "Piano", channel: 0 }), lane(8, { name: "Bass", program: 33, channel: 1 })],
      trackOverrides: { "midi-0": { trimDb: -14 } },
    });
    await env.player.play();
    expect(env.player.getMixer("midi-0").gainDb).toBe(0);
    expect(params(env, 0).gain).toBeCloseTo(db(-14), 9);
    expect(params(env, 1).gain).toBeCloseTo(1, 9);
    env.player.setGainDb("midi-0", 6);
    expect(params(env, 0).gain).toBeCloseTo(db(-8), 9);
    env.player.setTrimDb("midi-0", 3);
    expect(params(env, 0).gain).toBeCloseTo(db(9), 9);
    expect(env.player.getMixer("midi-0")).toMatchObject({ gainDb: 6, trimDb: 3 });
  });

  test("audio: trim from the source / overrides applies from the first play and on top of the fader", async () => {
    const env = setup();
    await env.player.load({
      audio: [{ src: audioBuffer(2), trimDb: 3 }, { src: audioBuffer(2), gainDb: -6 }],
      trackOverrides: { "audio-1": { trimDb: -14 } },
      progressiveAudio: false,
    });
    await env.player.play();
    expect(audioNodes(env, 0).gain.gain.final).toBeCloseTo(db(3), 9);
    expect(audioNodes(env, 1).gain.gain.final).toBeCloseTo(db(-20), 9);
    expect(env.player.audioGain("audio-1")).toBeCloseTo(db(-20), 9);
    env.player.setMuted("audio-0", true);
    expect(audioNodes(env, 0).gain.gain.final).toBe(0);
  });

  test("a fader at -∞ stays silent under a positive trim (gains multiply, dB values are not added)", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(2), trimDb: 12 }], progressiveAudio: false });
    env.player.setGainDb("audio-0", -Infinity);
    expect(env.player.audioGain("audio-0")).toBe(0);
    env.player.setGainDb("audio-0", -120);
    expect(env.player.audioGain("audio-0")).toBe(0);
  });

  test("addAudioTrack takes trimDb; a new load resets it", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(1)] });
    const t = env.player.addAudioTrack({ name: "Gen", trimDb: -6 });
    expect(env.player.getMixer(t.id).trimDb).toBe(-6);
    expect(env.player.audioGain(t.id)).toBeCloseTo(db(-6), 9);
    await env.player.load({ notes: [lane(1)] });
    expect(env.player.getMixer("midi-0").trimDb).toBe(0);
  });
});

describe("audio tracks → gain / panner nodes", () => {
  async function twoAudio(o: { muted?: boolean } = {}) {
    const env = setup();
    await env.player.load({
      audio: [{ src: audioBuffer(4), name: "Vox", muted: o.muted, gainDb: -6 }, { src: audioBuffer(4), name: "Gtr" }],
      trackOverrides: { "audio-1": { pan: -0.5 } },
      progressiveAudio: false,
    });
    return env;
  }

  test("graph: source → gain → panner → engine output → destination", async () => {
    const env = await twoAudio();
    await env.player.play();
    const { gain, pan } = audioNodes(env, 0);
    expect(env.ctx.played[0].outputs).toEqual([gain]);
    expect(pan.outputs).toEqual([env.engine.output]);
    expect((env.engine.output as unknown as FakeGainNode).outputs).toEqual([env.ctx.destination]);
  });

  // Regression: 6b4385c. The first play ran applyMixer() before the nodes existed, so they started at gain 1 / pan 0:
  // a track loaded muted sounded at full volume until the next mixer change. Nodes now start at the mixer's values.
  test("a track loaded muted is silent from the first play; gain / pan from the source and overrides apply too", async () => {
    const env = await twoAudio({ muted: true });
    await env.player.play();
    const vox = audioNodes(env, 0), gtr = audioNodes(env, 1);
    expect(vox.gain.gain.final).toBe(0);
    expect(gtr.gain.gain.final).toBe(1);
    expect(gtr.pan.pan.final).toBe(-0.5);
    env.player.setMuted("audio-0", false);
    expect(vox.gain.gain.final).toBeCloseTo(db(-6), 9);
  });

  test("mute / gain / pan during playback ramp the nodes from now (setTargetAtTime)", async () => {
    const env = await twoAudio();
    await env.player.play();
    await advance(1);
    const gtr = audioNodes(env, 1);
    env.player.setMuted("audio-1", true);
    const ev = gtr.gain.gain.events.at(-1)!;
    expect(ev.method).toBe("setTargetAtTime");
    expect(ev.value).toBe(0);
    expect(ev.time).toBeCloseTo(env.ctx.currentTime, 6);
    env.player.setMixer("audio-1", { muted: false, gainDb: 3, pan: 0.25 });
    expect(gtr.gain.gain.final).toBeCloseTo(db(3), 9);
    expect(gtr.pan.pan.final).toBe(0.25);
  });

  test("solo across kinds: soloing an audio track mutes the MIDI lanes and the other audio tracks", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(4)], audio: [{ src: audioBuffer(2) }, { src: audioBuffer(2) }], progressiveAudio: false });
    await env.player.play();
    env.player.soloOnly("audio-1");
    expect(params(env, 0).isMuted).toBe(true);
    expect(audioNodes(env, 0).gain.gain.final).toBe(0);
    expect(audioNodes(env, 1).gain.gain.final).toBe(1);
    expect(env.player.audioGain("audio-0")).toBe(0);
    expect(env.player.isAudible("audio-1")).toBe(true);
  });

  test("nodes are reused across play / pause / seek (not recreated per run)", async () => {
    const env = await twoAudio();
    const p: Player = env.player;
    await p.play();
    p.pause();
    p.seek(1);
    await p.play();
    p.seek(2);
    expect(env.ctx.gains.length).toBe(1 + 2); // engine output + one per track
    expect(env.ctx.panners.length).toBe(2);
  });
});
