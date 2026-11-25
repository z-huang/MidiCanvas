// Runs the real, shipped SpessaSynth worklet processor bundle in a minimal simulated AudioWorkletGlobalScope
// (no browser, no soundfont). The test drives the audio clock (`render`, `skip`) and posts main-thread
// messages exactly as spessasynth_lib's WorkletSynthesizer / Sequencer would (`send`).
//
// SPESSASYNTH_PROCESSOR=<path> loads another build, e.g. the unpatched npm one:
//   SPESSASYNTH_PROCESSOR=node_modules/spessasynth_lib/dist/spessasynth_processor.min.js npm test
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const PROCESSOR = resolve(
  process.env.SPESSASYNTH_PROCESSOR ?? join(import.meta.dirname, "../../vendor/spessasynth_lib/dist/spessasynth_processor.min.js"),
);
export const SR = 48000;
export const QUANTUM = 128 / SR;

class FakePort {
  onmessage = null; // set by the core once ready; send() calls it
  postMessage() {}
}
let Processor;
globalThis.sampleRate = SR;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class {
  port = new FakePort();
};
globalThis.registerProcessor = (_name, cls) => (Processor = cls);
await import(pathToFileURL(PROCESSOR).href);
assert.ok(Processor, `${PROCESSOR} did not register a processor`);

const outputs = () => Array.from({ length: 18 }, () => [new Float32Array(128), new Float32Array(128)]);

/** The AudioContext clock (AudioWorkletGlobalScope `currentTime`). */
export const now = () => globalThis.currentTime;

/** Create the processor the way WorkletSynthesizer does, at AudioContext time `at`. */
export async function createProcessor(at = 0) {
  globalThis.currentTime = at;
  const p = new Processor({
    processorOptions: { convolverMode: false, sampleRate: SR, initialTime: at, processorConfig: { eventsEnabled: true } },
  });
  // the core listens for main-thread messages once its decoder is ready
  for (let i = 0; i < 200 && !p.port.onmessage; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(p.port.onmessage, "processor never became ready");
  return p;
}

/** Deliver a main-thread message (the shape spessasynth_lib posts). */
export const send = (p, data) => p.port.onmessage({ data });

/** Render `n` quanta: process(), then the context clock advances by one quantum. Returns the block start times. */
export function render(p, n) {
  const starts = [];
  for (let i = 0; i < n; i++) {
    starts.push(globalThis.currentTime);
    p.process([], outputs());
    globalThis.currentTime += QUANTUM;
  }
  return starts;
}

/** Render quanta until `cond()` holds (max `maxSeconds`); returns the start time of that quantum, or null. */
export function renderUntil(p, cond, maxSeconds) {
  for (let i = 0; i < Math.ceil(maxSeconds / QUANTUM); i++) {
    const [start] = render(p, 1);
    if (cond()) return start;
  }
  return null;
}

/** The context clock moves on without process() being called (what Chrome does while a context starts). */
export function skip(seconds) {
  globalThis.currentTime += Math.round(seconds / QUANTUM) * QUANTUM;
}

/** A channel's 7-bit controller value as the synth has it (changes once an event has run). */
export const controller = (p, channel, cc) => p.core.synthesizer.midiChannels[channel]._midiControllers[cc] >> 7;
