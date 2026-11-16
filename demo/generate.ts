// A toy "music model" for the live-generation demo. It writes a short multi-instrument piece one
// 16th-note step at a time, the way an autoregressive event model emits tokens in time order, and
// streams each note into a Player as soon as it is "decoded".
import type { NoteInput, NoteTrackInput, Player } from "../src/index";

export const GEN_BPM = 104;
export const GEN_BARS = 16;
const STEP = 60 / GEN_BPM / 4; // one 16th note in seconds
const STEPS_PER_BAR = 16;
/** Total length of a generation (known up front in this toy; a real model may not know it). */
export const GEN_SECONDS = GEN_BARS * STEPS_PER_BAR * STEP;

/**
 * Instruments the model can use. The song starts with no lanes: `appendNotes()` creates each lane the first
 * time the model writes a note for that instrument (Keys and Bass first, Drums and Lead at bar 3, Pad at bar 9).
 */
const INSTRUMENTS: Record<string, NoteTrackInput> = {
  Lead: { name: "Lead", program: 73 }, // flute
  Keys: { name: "Keys", program: 4 }, // electric piano
  Bass: { name: "Bass", program: 33 }, // finger bass
  Drums: { name: "Drums", isDrum: true },
  Pad: { name: "Pad", program: 89 }, // warm pad
};

// A minor: Am – F – C – G, then Am – F – Dm – E
const PROGRESSION = [
  [57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62],
  [57, 60, 64], [53, 57, 60], [50, 53, 57], [52, 56, 59],
];
const SCALE = [0, 2, 3, 5, 7, 8, 10, 11].map((x) => x + 69 - 12); // A harmonic-ish minor from A4

type Out = { lane: string; note: NoteInput };

export interface GenerateOptions {
  /** Generation speed relative to realtime (2 = twice as fast as playback). */
  speed: () => number;
  seed: number;
  signal: AbortSignal;
  /** Called after each step with stats. */
  onProgress?: (s: { step: number; steps: number; notes: number; tokens: number; tokPerSec: number }) => void;
}

/** Run the toy model, streaming into `player` (load it first, e.g. with `{ notes: [], bpm: GEN_BPM }`). */
export async function generate(player: Player, opts: GenerateOptions): Promise<void> {
  const rnd = mulberry32(opts.seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

  const steps = GEN_BARS * STEPS_PER_BAR;
  let melodyFree = 0; // step at which the monophonic lead may start its next note
  let melodyPitch = 69;
  let notes = 0, tokens = 0;
  const t0 = performance.now();

  for (let s = 0; s < steps; s++) {
    if (opts.signal.aborted) return;
    const bar = Math.floor(s / STEPS_PER_BAR);
    const pos = s % STEPS_PER_BAR;
    const chord = PROGRESSION[bar % PROGRESSION.length];
    const time = s * STEP;
    const out: Out[] = [];
    const add = (lane: string, pitch: number, steps: number, velocity: number) =>
      out.push({ lane, note: { pitch, start: time + (rnd() - 0.5) * 0.008, duration: steps * STEP * 0.95, velocity } });

    // keys: chord on the downbeat, a lighter re-hit on beat 3, a passing push now and then
    if (pos === 0) chord.forEach((p) => add("Keys", p, 8, 72 + rnd() * 14));
    else if (pos === 8) chord.forEach((p) => add("Keys", p + (rnd() < 0.3 ? 12 : 0), rnd() < 0.5 ? 8 : 6, 58 + rnd() * 12));
    else if (pos === 14 && rnd() < 0.35) chord.slice(1).forEach((p) => add("Keys", p, 2, 50 + rnd() * 10));

    // bass: root on the one, chord tones on off-beats
    const root = chord[0] - 24;
    if (pos === 0) add("Bass", root, rnd() < 0.5 ? 6 : 4, 100);
    else if ([6, 8, 10, 14].includes(pos) && rnd() < 0.55) add("Bass", pick([root, root + 12, chord[1] - 24, chord[2] - 24]), 2, 82 + rnd() * 16);

    // drums from bar 3: kick / snare / hats, fills before every 4th bar
    if (bar >= 2) {
      const fill = bar % 4 === 3 && pos >= 12;
      if (pos === 0 && bar % 4 === 0) add("Drums", 49, 4, 100); // crash
      if (pos === 0 || pos === 8 || (pos === 10 && rnd() < 0.4) || (pos === 7 && rnd() < 0.25)) add("Drums", 36, 1, 108);
      if (pos === 4 || pos === 12) add("Drums", 38, 1, 104);
      if (fill && rnd() < 0.7) add("Drums", pick([38, 45, 47, 48]), 1, 80 + rnd() * 30);
      else if (pos % 2 === 0) add("Drums", 42, 1, pos % 4 === 0 ? 86 : 64);
      else if (rnd() < 0.18) add("Drums", 42, 1, 50);
    }

    // lead from bar 3: a random walk on the scale, chord tones on strong beats, rests between phrases
    if (bar >= 2 && s >= melodyFree && !(pos >= 12 && bar % 4 === 3 && rnd() < 0.8)) {
      const strong = pos % 4 === 0;
      if (rnd() < (strong ? 0.85 : 0.45)) {
        let target: number;
        if (strong) {
          const tones = chord.flatMap((p) => [p + 12, p + 24]).filter((p) => p >= 64 && p <= 88);
          target = tones.reduce((a, b) => (Math.abs(b - melodyPitch) < Math.abs(a - melodyPitch) ? b : a));
        } else {
          const idx = nearestIndex(SCALE.concat(SCALE.map((x) => x + 12)), melodyPitch);
          const all = SCALE.concat(SCALE.map((x) => x + 12));
          target = all[Math.max(0, Math.min(all.length - 1, idx + pick([-2, -1, -1, 1, 1, 2])))];
        }
        melodyPitch = target;
        const len = pick(strong ? [2, 3, 4, 4, 6] : [1, 2, 2]);
        add("Lead", melodyPitch, len, 84 + rnd() * 24);
        melodyFree = s + len;
      }
    }

    // pad: whole-bar chords in the second half
    if (bar >= 8 && pos === 0) chord.forEach((p) => add("Pad", p - 12, 16, 54));

    // Emit: ~3 tokens per note (pitch, duration, velocity) + 1 time-shift token per step.
    // Wall time per step = step length / speed, with jitter like a real sampler.
    const stepTokens = out.length * 3 + 1;
    const wall = ((STEP * 1000) / Math.max(0.1, opts.speed())) * (0.55 + rnd() * 0.9);
    const perToken = wall / stepTokens;
    for (const o of out) {
      await sleep(perToken * 3, opts.signal);
      if (opts.signal.aborted) return;
      player.appendNotes(INSTRUMENTS[o.lane], [o.note]); // creates the lane on its first note
      notes++;
    }
    await sleep(perToken, opts.signal);
    tokens += stepTokens;
    opts.onProgress?.({ step: s + 1, steps, notes, tokens, tokPerSec: tokens / ((performance.now() - t0) / 1000) });
  }
}

function nearestIndex(xs: number[], v: number): number {
  let best = 0;
  xs.forEach((x, i) => Math.abs(x - v) < Math.abs(xs[best] - v) && (best = i));
  return best;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const id = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(id), resolve()), { once: true });
  });
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
