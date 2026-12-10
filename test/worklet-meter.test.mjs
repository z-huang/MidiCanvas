// The shipped worklet processor measures each synth channel's level for MidiCanvas' MIDI track meters: off until a
// `midicanvasMeter` message turns it on, then it posts `midicanvasLevels` ([L0, R0, L1, R1, ...] sample peaks of
// each channel's output since the last post) every interval. Channels past 16 are measured on their own (the
// processor's 16 visualisation outputs wrap at 16).
// See patches/spessasynth_lib/0002-worklet-channel-level-metering.patch.
// Fails on the unpatched npm build (see test/support/worklet.mjs for running it against that).
import assert from "node:assert/strict";
import { test } from "vitest";
import { createProcessor, QUANTUM, render, send } from "./support/worklet.mjs";

/** Record what the processor posts to the main thread (each post is an array of messages). */
function capture(p) {
  const levels = [];
  p.port.postMessage = (batch) => {
    for (const m of [].concat(batch)) if (m?.type === "midicanvasLevels") levels.push(m);
  };
  return levels;
}

/**
 * No soundfont here, so no voices: after each real process(), put `peaks` ({ channel: [l, r] }) into the channel
 * buffers the way rendering voices leaves them (outputLeft / outputRight, outputDirty).
 */
function fakeChannelOutput(p, peaks) {
  const synth = p.core.synthesizer;
  const process = synth.process.bind(synth);
  synth.process = (...args) => {
    process(...args);
    for (const [c, [l, r]] of Object.entries(peaks)) {
      const ch = synth.midiChannels[+c];
      ch.outputLeft.fill(0);
      ch.outputRight.fill(0);
      ch.outputLeft[5] = l;
      ch.outputRight[60] = -r; // peaks are absolute
      ch.outputDirty = true;
    }
  };
}

const meterOn = (p, interval) => send(p, { type: "midicanvasMeter", channelNumber: -1, data: interval });

test("off by default: no level messages", async () => {
  const p = await createProcessor(0);
  const levels = capture(p);
  fakeChannelOutput(p, { 0: [0.5, 0.5] });
  render(p, 40);
  assert.equal(levels.length, 0);
});

test("turned on: per-channel L/R peaks, posted every interval, reset after each post", async () => {
  const p = await createProcessor(0);
  const levels = capture(p);
  const peaks = { 0: [0.5, 0.25], 2: [0.1, 0.8] };
  fakeChannelOutput(p, peaks);
  meterOn(p, 0.02);
  render(p, Math.ceil(0.1 / QUANTUM));
  assert.ok(levels.length >= 4 && levels.length <= 6, `${levels.length} posts in 100 ms at a 20 ms interval`);
  const last = levels.at(-1).data;
  assert.equal(last.length, p.core.synthesizer.midiChannels.length * 2);
  assert.deepEqual([...last.slice(0, 6)].map((v) => +v.toFixed(3)), [0.5, 0.25, 0, 0, 0.1, 0.8]);
  // silence afterwards: the next posts fall to 0 (peaks are per interval, not held)
  delete peaks[0];
  delete peaks[2];
  render(p, Math.ceil(0.05 / QUANTUM));
  assert.equal(Math.max(...levels.at(-1).data), 0);
});

test("channels past 16 are measured separately (no wrap onto channel 0)", async () => {
  const p = await createProcessor(0);
  for (let i = 0; i < 4; i++) send(p, { type: "addNewChannel", channelNumber: -1, data: null });
  render(p, 1);
  assert.ok(p.core.synthesizer.midiChannels.length >= 18);
  const levels = capture(p);
  fakeChannelOutput(p, { 17: [0.6, 0.6] });
  meterOn(p, 0.01);
  render(p, Math.ceil(0.03 / QUANTUM));
  const d = levels.at(-1).data;
  assert.ok(Math.abs(d[34] - 0.6) < 1e-6);
  assert.equal(d[0], 0);
  assert.equal(d[2], 0);
});

test("turned off again (interval 0): posts stop", async () => {
  const p = await createProcessor(0);
  const levels = capture(p);
  fakeChannelOutput(p, { 0: [0.5, 0.5] });
  meterOn(p, 0.02);
  render(p, 40);
  const n = levels.length;
  meterOn(p, 0);
  render(p, 80);
  assert.equal(levels.length, n);
});
