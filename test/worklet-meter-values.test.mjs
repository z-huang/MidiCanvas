// The MIDI track meters report the right values: with a real (tiny) sound bank the shipped worklet renders real
// voices, and each channel's metered peak must equal the peak of what that channel actually puts into the
// synthesizer's main output over the same blocks, after its gain, pan and mute, and channel by channel (no bleed,
// none past 16 lost). Complements worklet-meter.test.mjs, which checks the message protocol with faked buffers.
import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { BasicSoundBank } from "spessasynth_core";
import { createProcessor, QUANTUM, send } from "./support/worklet.mjs";

const BANK = BasicSoundBank.getSampleSoundBankFile(); // one saw-wave preset

/**
 * A processor with the sample bank, metering on (every `interval` s) and, unless `effects`, reverb / chorus off,
 * so the main output is exactly the sum of the channels' dry signals.
 */
async function synth({ effects = false, interval = 0.01, channels = 16 } = {}) {
  const p = await createProcessor(0);
  send(p, { type: "soundBankManager", channelNumber: -1, data: { type: "addSoundBank", data: { soundBankBuffer: BANK.slice(0), id: "main", bankOffset: 0 } } });
  send(p, { type: "setGlobalSystemParameter", channelNumber: -1, data: { parameter: "effectsEnabled", value: effects } });
  for (let c = 16; c < channels; c++) send(p, { type: "addNewChannel", channelNumber: -1, data: null });
  const posts = [];
  p.port.postMessage = (batch) => {
    for (const m of [].concat(batch)) if (m?.type === "midicanvasLevels") posts.push(m.data);
  };
  send(p, { type: "midiMessage", channelNumber: -1, data: { messageData: new Uint8Array([0xb0, 121, 0]), channelOffset: 0, options: {} } });
  send(p, { type: "midicanvasMeter", channelNumber: -1, data: interval });
  return { p, posts };
}

const midi = (p, ch, ...bytes) => {
  const offset = ch - (ch % 16);
  bytes[0] |= ch % 16;
  send(p, { type: "midiMessage", channelNumber: -1, data: { messageData: new Uint8Array(bytes), channelOffset: offset, options: {} } });
};
const noteOn = (p, ch, key = 60, vel = 127) => midi(p, ch, 0x90, key, vel);
const sysParam = (p, ch, parameter, value) => send(p, { type: "setChannelSystemParameter", channelNumber: ch, data: { parameter, value } });

/**
 * Render `seconds` block by block. Returns one entry per level post: the metered peaks and the main output's
 * L / R peak over exactly the blocks that post covers (a post is sent at the end of the block it closes).
 */
function run({ p, posts }, seconds) {
  const out = Array.from({ length: 18 }, () => [new Float32Array(128), new Float32Array(128)]);
  const result = [];
  let l = 0, r = 0;
  for (let i = 0; i < Math.round(seconds / QUANTUM); i++) {
    for (const o of out) o[0].fill(0), o[1].fill(0);
    const before = posts.length;
    p.process([], out);
    globalThis.currentTime += QUANTUM;
    for (let s = 0; s < 128; s++) {
      l = Math.max(l, Math.abs(out[0][0][s]));
      r = Math.max(r, Math.abs(out[0][1][s]));
    }
    if (posts.length > before) {
      result.push({ meter: posts.at(-1), out: [l, r] });
      l = r = 0;
    }
  }
  // a post per interval (10 ms here, so every 4 blocks of 2.67 ms): an empty result would let the checks below
  // pass vacuously
  const expected = Math.floor(seconds / (Math.ceil(0.01 / QUANTUM) * QUANTUM));
  assert.ok(result.length >= expected - 1, `${result.length} level posts in ${seconds} s, expected ${expected}`);
  return result;
}

/** Metered [L, R] of a channel in each post. */
const levels = (rs, ch) => rs.map((x) => [x.meter[ch * 2], x.meter[ch * 2 + 1]]);
const close = (a, b, what) => assert.ok(Math.abs(a - b) <= 1e-6 + 1e-5 * Math.abs(b), `${what}: metered ${a}, expected ${b}`);
const db = (x) => 20 * Math.log10(x);

describe("one channel: the meter equals the peak of the output it makes", () => {
  for (const [name, setup] of [
    ["centered", () => {}],
    ["fader at -12 dB (channel gain, as Player.setGainDb sets it)", (p) => sysParam(p, 0, "gain", Math.pow(10, -12 / 20))],
    ["panned hard left", (p) => sysParam(p, 0, "pan", -1)],
    ["panned 30 % right", (p) => sysParam(p, 0, "pan", 0.3)],
    ["quiet note (velocity 40)", () => {}, 40],
  ]) {
    test(name, async () => {
      const s = await synth();
      setup(s.p);
      noteOn(s.p, 0, 60, name.startsWith("quiet") ? 40 : 127);
      const rs = run(s, 0.3);
      assert.ok(rs.length >= 25, `${rs.length} posts`);
      assert.ok(Math.max(...rs.map((x) => x.out[0] + x.out[1])) > 0.001, "the note made no sound");
      for (const [i, x] of rs.entries()) {
        close(x.meter[0], x.out[0], `post ${i} left`);
        close(x.meter[1], x.out[1], `post ${i} right`);
      }
      // every other channel reads silence
      for (const x of rs) assert.equal(Math.max(...x.meter.slice(2)), 0);
    });
  }
});

describe("relative values", () => {
  /** Metered peaks of channel 0 over a run, after `setup`. */
  async function metered(setup = () => {}) {
    const s = await synth();
    setup(s.p);
    noteOn(s.p, 0);
    return levels(run(s, 0.2), 0);
  }

  test("a fader move of -6 dB lowers the meter by exactly 6 dB, post by post", async () => {
    const unity = await metered();
    const down = await metered((p) => sysParam(p, 0, "gain", Math.pow(10, -6 / 20)));
    for (const [i, [l, r]] of unity.entries()) {
      if (l < 1e-4) continue;
      assert.ok(Math.abs(db(down[i][0]) - db(l) + 6) < 1e-3, `post ${i}: ${db(down[i][0]) - db(l)} dB`);
      assert.ok(Math.abs(db(down[i][1]) - db(r) + 6) < 1e-3);
    }
  });

  test("hard left: the right side reads (practically) nothing, the left more than centered", async () => {
    const center = await metered();
    const left = await metered((p) => sysParam(p, 0, "pan", -1));
    const peak = (xs, side) => Math.max(...xs.map((x) => x[side]));
    assert.ok(peak(left, 1) < peak(center, 1) * 1e-3, `right ${peak(left, 1)} vs centered ${peak(center, 1)}`);
    assert.ok(peak(left, 0) > peak(center, 0));
  });

  test("a muted channel reads silence while the same note on an unmuted one sounds", async () => {
    const s = await synth();
    sysParam(s.p, 0, "isMuted", true);
    noteOn(s.p, 0);
    noteOn(s.p, 1);
    const rs = run(s, 0.2);
    assert.equal(Math.max(...levels(rs, 0).flat()), 0);
    assert.ok(Math.max(...levels(rs, 1).flat()) > 0.001);
  });
});

describe("several channels", () => {
  /** Channel 0's (or `ch`'s) output peaks when it plays alone (velocity `vel`, key `key`). */
  async function alone(ch, key, vel) {
    const s = await synth({ channels: 20 });
    noteOn(s.p, ch, key, vel);
    return run(s, 0.2).map((x) => x.out);
  }

  test("playing together, each channel's meter equals what it outputs alone: no bleed between channels", async () => {
    const a = await alone(0, 60, 127);
    const b = await alone(3, 67, 60);
    const s = await synth({ channels: 20 });
    noteOn(s.p, 0, 60, 127);
    noteOn(s.p, 3, 67, 60);
    const rs = run(s, 0.2);
    for (const [i, x] of rs.entries()) {
      close(x.meter[0], a[i][0], `post ${i} ch 0 left`);
      close(x.meter[1], a[i][1], `post ${i} ch 0 right`);
      close(x.meter[6], b[i][0], `post ${i} ch 3 left`);
      close(x.meter[7], b[i][1], `post ${i} ch 3 right`);
    }
  });

  test("a channel past 16 is measured on its own: channel 17 reads its output, channel 1 (17 mod 16) stays silent", async () => {
    const solo = await alone(17, 60, 127);
    const s = await synth({ channels: 20 });
    noteOn(s.p, 17);
    const rs = run(s, 0.2);
    for (const [i, x] of rs.entries()) {
      close(x.meter[34], solo[i][0], `post ${i} ch 17 left`);
      close(x.meter[35], solo[i][1], `post ${i} ch 17 right`);
      assert.equal(x.meter[2] + x.meter[3], 0);
    }
  });
});

test("with effects on, the meter is the channel's dry level: the same as without effects", async () => {
  // each synth runs right after it is made: the simulated AudioContext clock is global, and a note started on a
  // processor that then waits while another renders would be that much older (its envelope further along)
  async function play(effects) {
    const s = await synth({ effects });
    midi(s.p, 0, 0xb0, 91, 127); // full reverb send
    noteOn(s.p, 0);
    return run(s, 0.2);
  }
  const a = await play(false), b = await play(true);
  for (const [i, x] of a.entries()) {
    close(b[i].meter[0], x.meter[0], `post ${i} left`);
    close(b[i].meter[1], x.meter[1], `post ${i} right`);
  }
  // ...while the output itself differs (the reverb is in it)
  assert.ok(b.some((x, i) => Math.abs(x.out[0] - a[i].out[0]) > 1e-4));
});
