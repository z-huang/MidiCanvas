// The shipped SpessaSynth worklet processor must keep its clock on the AudioContext clock, so that events
// scheduled in AudioContext time (`synth.noteOn(..., { time })`, used by Player's note scheduler) fire on time.
// Browsers can advance `currentTime` without calling process() for those frames (Chrome skips ~40-110 ms
// while a fresh AudioContext starts); the unpatched processor then ran behind for good.
// See patches/spessasynth_lib/0001-worklet-follow-audiocontext-clock.patch.
// Fails on the unpatched npm build (see test/support/worklet.mjs for running it against that).
import assert from "node:assert/strict";
import { test } from "node:test";
import { controller, createProcessor, QUANTUM, render, send, skip } from "./support/worklet.mjs";

const SKIP = 0.07; // what Chrome skipped at startup in our measurements

// ---- tests -------------------------------------------------------------------------------------------------
test("synth clock stays on the AudioContext clock when quanta are skipped", async () => {
  const p = await createProcessor(0.005);
  render(p, 1);
  skip(SKIP);
  render(p, 4);
  // the core advances its clock by one quantum per process(), as the context did after it
  const lag = globalThis.currentTime - p.core.synthesizer.currentTime;
  assert.ok(Math.abs(lag) < 1e-9, `synth clock is ${(lag * 1000).toFixed(1)} ms behind the AudioContext clock`);
});

test("event scheduled in AudioContext time fires in the quantum that reaches it, after a skip", async () => {
  const p = await createProcessor(0.005);
  render(p, 1);
  skip(SKIP);
  render(p, 10);

  // what synth.controllerChange(0, 7, 64, { time }) posts (CC7 volume, default 100) (spessasynth_lib sendMessage)
  const time = globalThis.currentTime + 0.05 + QUANTUM / 3; // mid-quantum
  assert.notEqual(controller(p, 0, 7), 64);
  send(p, { type: "midiMessage", channelNumber: -1, data: { messageData: new Uint8Array([0xb0, 7, 64]), channelOffset: 0, options: { time } } });

  const fired = () => controller(p, 0, 7) === 64;
  let firedAt = null;
  for (let i = 0; i < Math.ceil((0.05 + SKIP * 2) / QUANTUM) && firedAt === null; i++) {
    const [start] = render(p, 1);
    if (fired()) firedAt = start;
  }
  assert.ok(firedAt !== null, "the scheduled event never fired");
  // events run at the start of the first quantum at or after their time: at most one quantum late
  const late = firedAt - time;
  assert.ok(late >= 0 && late <= QUANTUM + 1e-9, `fired ${(late * 1000).toFixed(1)} ms after its time (expected 0-${(QUANTUM * 1000).toFixed(1)} ms)`);
});

test("no skip: events fire on time (regression guard for the normal path)", async () => {
  const p = await createProcessor(1);
  render(p, 20);
  const time = globalThis.currentTime + 0.02; // CC10 pan → 0 (default 64)
  assert.notEqual(controller(p, 0, 10), 0);
  send(p, { type: "midiMessage", channelNumber: -1, data: { messageData: new Uint8Array([0xb0, 10, 0]), channelOffset: 0, options: { time } } });
  let firedAt = null;
  for (let i = 0; i < 100 && firedAt === null; i++) {
    const [start] = render(p, 1);
    if (controller(p, 0, 10) === 0) firedAt = start;
  }
  assert.ok(firedAt !== null, "the scheduled event never fired");
  const late = firedAt - time;
  assert.ok(late >= 0 && late <= QUANTUM + 1e-9, `fired ${(late * 1000).toFixed(1)} ms after its time`);
});
