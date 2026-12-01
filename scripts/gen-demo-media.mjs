// Generates the demo MIDI + WAV files in demo/public/media. No dependencies.
// Run: node scripts/gen-demo-media.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "demo", "public", "media");
mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------------ tiny SMF writer
const PPQ = 480;
function vlq(n) {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}
function str(s) { return [...Buffer.from(s, "latin1")]; }
/** events: {tick, bytes:[...]} (absolute ticks) */
function trackChunk(events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data = [];
  let last = 0;
  for (const e of events) {
    data.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return [...str("MTrk"), ...u32(data.length), ...data];
}
function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function u16(n) { return [(n >>> 8) & 255, n & 255]; }
function smf(tracks) {
  const head = [...str("MThd"), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(PPQ)];
  return Buffer.from([...head, ...tracks.flatMap(trackChunk)]);
}
const meta = (tick, type, bytes) => ({ tick, order: 0, bytes: [0xff, type, ...vlq(bytes.length), ...bytes] });
const name = (s) => meta(0, 0x03, str(s));
const tempo = (tick, bpm) => { const us = Math.round(60e6 / bpm); return meta(tick, 0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255]); };
const timesig = (tick, n, d) => meta(tick, 0x58, [n, Math.log2(d), 24, 8]);
const prog = (ch, p) => ({ tick: 0, order: 1, bytes: [0xc0 | ch, p] });
const cc = (ch, c, v, tick = 0) => ({ tick, order: 1, bytes: [0xb0 | ch, c, v] });
function note(ch, pitch, start, dur, vel = 96) {
  return [
    { tick: Math.round(start), order: 3, bytes: [0x90 | ch, pitch, vel] },
    { tick: Math.round(start + dur), order: 2, bytes: [0x80 | ch, pitch, 0] },
  ];
}

// deterministic PRNG
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const BAR = PPQ * 4;
const Q = PPQ, E = PPQ / 2, S = PPQ / 4;

// ------------------------------------------------------------------ band.mid (layouts 1 & 2)
{
  const BARS = 8, BPM = 112;
  // Cm  Ab  Eb  Bb  (x2)
  const chords = [[48, 51, 55], [44, 48, 51], [51, 55, 58], [46, 50, 53]];
  const conductor = [name("Band demo"), tempo(0, BPM), timesig(0, 4, 4)];

  const drums = [name("Drums")];
  for (let b = 0; b < BARS; b++) {
    for (let s = 0; s < 16; s++) {
      const t = b * BAR + s * S;
      if (s % 2 === 0) drums.push(...note(9, 42, t, S, s % 4 === 0 ? 90 : 64)); // closed hat
      if (s === 0 || s === 8 || s === 10) drums.push(...note(9, 36, t, S, 110)); // kick
      if (s === 4 || s === 12) drums.push(...note(9, 38, t, S, 100)); // snare
    }
    if (b % 4 === 3) drums.push(...note(9, 49, b * BAR + BAR - E, E, 90)); // crash before phrase
  }

  const bass = [name("Bass"), prog(1, 33)];
  for (let b = 0; b < BARS; b++) {
    const root = chords[b % 4][0] - 12;
    const pattern = [[0, E + S, 0], [Q + E, S, 0], [2 * Q, E, 7], [2 * Q + E + S, S, 12], [3 * Q, E, 7], [3 * Q + E, E, 0]];
    for (const [off, d, iv] of pattern) bass.push(...note(1, root + iv, b * BAR + off, d, 100));
  }

  const keys = [name("Keys"), prog(2, 4), cc(2, 10, 80)];
  for (let b = 0; b < BARS; b++) {
    const ch = chords[b % 4];
    for (const off of [0, Q + E, 2 * Q + E, 3 * Q + E]) for (const p of ch) keys.push(...note(2, p + 12, b * BAR + off, E + S, 76));
  }

  const pad = [name("Pad"), prog(3, 89), cc(3, 7, 80)];
  for (let b = 0; b < BARS; b++) for (const p of chords[b % 4]) pad.push(...note(3, p, b * BAR, BAR - 10, 70));

  const lead = [name("Lead"), prog(4, 81), cc(4, 7, 88)];
  const scale = [60, 62, 63, 65, 67, 68, 70, 72, 74, 75];
  for (let b = 4; b < BARS; b++) {
    let i = 4 + Math.floor(rnd() * 3);
    for (let s = 0; s < 8; s++) {
      if (rnd() < 0.25) continue;
      i = Math.max(0, Math.min(scale.length - 1, i + Math.floor(rnd() * 5) - 2));
      lead.push(...note(4, scale[i], b * BAR + s * E, s === 7 ? Q : E, 80 + Math.floor(rnd() * 30)));
    }
  }
  writeFileSync(join(OUT, "band.mid"), smf([conductor, drums, bass, keys, pad, lead]));

  // ---- audio stems for layout 2 (offset by 2 bars → shows `offset`)
  const SR = 22050;
  const secPerBeat = 60 / BPM;
  const melody = [ // [beat, beats, midi]
    [0, 1.5, 67], [1.5, 0.5, 68], [2, 1, 70], [3, 1, 67],
    [4, 2, 63], [6, 1, 65], [7, 1, 67],
    [8, 1.5, 68], [9.5, 0.5, 67], [10, 1, 65], [11, 1, 63],
    [12, 3, 62],
    [16, 1, 67], [17, 1, 70], [18, 2, 72], [20, 1.5, 70], [21.5, 0.5, 68], [22, 2, 67],
  ];
  const vocalBeats = 24;
  const vocal = new Float32Array(Math.ceil(vocalBeats * secPerBeat * SR));
  for (const [beat, beats, midi] of melody) {
    const f0 = 440 * 2 ** ((midi - 69) / 12);
    const s0 = Math.floor(beat * secPerBeat * SR), len = Math.floor(beats * secPerBeat * SR * 0.95);
    let phase = 0;
    for (let i = 0; i < len && s0 + i < vocal.length; i++) {
      const t = i / SR;
      const vib = 1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t * 3);
      phase += (2 * Math.PI * f0 * vib) / SR;
      const env = Math.min(1, t * 25) * Math.min(1, (len - i) / (SR * 0.06)) * (0.75 + 0.25 * Math.sin(2 * Math.PI * 3.1 * t));
      let v = 0;
      for (let k = 1; k <= 8; k++) v += Math.sin(phase * k) * (k === 1 ? 1 : k === 3 ? 0.55 : k === 4 ? 0.4 : 0.6 / k);
      v += (rnd() - 0.5) * 0.12; // breath
      vocal[s0 + i] += v * env * 0.32;
    }
  }
  writeWav(join(OUT, "vocal-take.wav"), vocal, SR);

  // "room mic": noisy percussive loop the full 8 bars
  const room = new Float32Array(Math.ceil(BARS * 4 * secPerBeat * SR));
  for (let b = 0; b < BARS * 4; b++) {
    const s0 = Math.floor(b * secPerBeat * SR);
    const strong = b % 2 === 0;
    for (let i = 0; i < SR * 0.35 && s0 + i < room.length; i++) {
      const t = i / SR;
      const env = Math.exp(-t * (strong ? 9 : 16));
      const body = strong ? Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-t * 30)) * t) : 0;
      room[s0 + i] += (body * 0.7 + (rnd() - 0.5) * (strong ? 0.35 : 0.6)) * env * 0.6;
    }
  }
  writeWav(join(OUT, "room-mic.wav"), room, SR);
}

// ------------------------------------------------------------------ piano pieces (layout 3)
function pianoPiece(file, title, opts) {
  const BPM = opts.bpm;
  const conductor = [name(title), tempo(0, BPM), timesig(0, opts.num ?? 4, 4)];
  const rh = [name("Right hand"), prog(0, 0)];
  const lh = [name("Left hand"), prog(1, 0)];
  const inner = [name("Inner voice"), prog(2, 0)];
  const prog_ = opts.chords;
  const bar = (opts.num ?? 4) * Q;
  let mel = 72;
  for (let b = 0; b < opts.bars; b++) {
    const ch = prog_[b % prog_.length];
    // left hand: broken chord
    for (let k = 0; k < (opts.num ?? 4) * 2; k++) {
      const p = [ch[0] - 12, ch[1] - 12 + 12, ch[2] - 12 + 12, ch[1] - 12 + 12][k % 4];
      lh.push(...note(1, p, b * bar + k * E, E * 1.6, 62 + Math.floor(rnd() * 14)));
    }
    // sustain pedal (left hand channel), changed on every bar: up just before the bar line, down again after it
    if (opts.pedal) {
      lh.push(cc(1, 64, 127, b * bar + S / 2), cc(1, 64, 0, (b + 1) * bar - S / 4));
      // soft pedal through the last four bars
      if (b === opts.bars - 4) lh.push(cc(1, 67, 127, b * bar));
      if (b === opts.bars - 1) lh.push(cc(1, 67, 0, (b + 1) * bar));
    }
    // inner voice: sustained 3rd/5th
    inner.push(...note(2, ch[1] + 12, b * bar, bar * 0.95, 52), ...note(2, ch[2] + 12, b * bar + bar / 2, bar * 0.45, 48));
    // melody: chord-tone biased random walk
    let t = 0;
    while (t < bar) {
      const d = [E, Q, Q, Q + E, E][Math.floor(rnd() * 5)];
      const dur = Math.min(d, bar - t);
      const targets = ch.flatMap((p) => [p + 24, p + 12]).filter((p) => Math.abs(p - mel) <= 7);
      mel = targets.length && rnd() < 0.6 ? targets[Math.floor(rnd() * targets.length)] : Math.max(65, Math.min(86, mel + [-2, -1, 1, 2][Math.floor(rnd() * 4)]));
      rh.push(...note(0, mel, b * bar + t, dur * 0.95, 80 + Math.floor(rnd() * 30)));
      t += dur;
    }
  }
  writeFileSync(join(OUT, file), smf([conductor, rh, inner, lh]));
}
seed = 42;
pianoPiece("piano-generated.mid", "Model sample #042", { bpm: 96, bars: 12, pedal: true, chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]] });
seed = 99;
pianoPiece("piano-waltz.mid", "Model sample #117", { bpm: 132, num: 3, bars: 16, chords: [[50, 53, 57], [55, 58, 62], [45, 49, 52], [50, 53, 57]] });

// ------------------------------------------------------------------ WAV writer (16-bit mono)
function writeWav(path, data, sr) {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0.95 ? 0.95 / peak : 1;
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i] * g)) * 32767), 44 + i * 2);
  writeFileSync(path, buf);
}
// ------------------------------------------------------------------ drums-groundtruth.mid / drums-generated.mid
// A ground-truth drum part and a "model output" for the same bass line: mostly right, with missed and extra hits,
// timing jitter, a different fill and an open hat the reference doesn't have (compare demo).
{
  const BARS = 8, BPM = 100;
  const bassLine = [36, 36, 43, 41]; // C  C  G  F
  const conductor = (title) => [name(title), tempo(0, BPM), timesig(0, 4, 4)];
  const bass = () => {
    const tr = [name("Bass"), prog(1, 33)];
    for (let b = 0; b < BARS; b++) {
      const root = bassLine[b % 4];
      for (const [s, d, off] of [[0, 3, 0], [3, 1, 0], [6, 2, 12], [8, 3, 0], [11, 1, 7], [14, 2, 0]]) tr.push(...note(1, root + off, b * BAR + s * S, d * S - 20, 92));
    }
    return tr;
  };
  const truth = [];
  for (let b = 0; b < BARS; b++) {
    const fill = b % 4 === 3;
    for (let s = 0; s < 16; s++) {
      const t = b * BAR + s * S;
      if (fill && s >= 12) {
        truth.push({ t, p: [50, 48, 45, 43][s - 12], v: 96 }); // tom fill
        continue;
      }
      if (s % 2 === 0) truth.push({ t, p: 42, v: s % 4 === 0 ? 92 : 66 });
      if (s === 0 || s === 7 || s === 10) truth.push({ t, p: 36, v: 112 });
      if (s === 4 || s === 12) truth.push({ t, p: 38, v: 104 });
    }
    if (b % 4 === 0) truth.push({ t: b * BAR, p: 49, v: 96 });
  }
  seed = 2027;
  const gen = [];
  for (const h of truth) {
    if (rnd() < 0.08) continue; // missed hit
    const bar = Math.floor(h.t / BAR);
    if (bar === 3 && h.p >= 43 && h.p <= 50) continue; // replaced fill (below)
    gen.push({ t: Math.max(0, h.t + Math.round((rnd() - 0.5) * 50)), p: h.p, v: Math.max(30, Math.min(127, h.v + Math.round((rnd() - 0.5) * 30))) });
    if (h.p === 38 && rnd() < 0.3) gen.push({ t: h.t + 3 * S, p: 38, v: 40 }); // ghost note
  }
  for (let s = 12; s < 16; s++) gen.push({ t: 3 * BAR + s * S, p: 38, v: 70 + s * 6 }); // snare roll instead of toms
  for (const b of [5, 6]) gen.push({ t: b * BAR + 14 * S, p: 46, v: 84 }); // open hat
  const drums = (hits) => [name("Drums"), ...hits.flatMap((h) => note(9, h.p, h.t, S - 30, h.v))];
  writeFileSync(join(OUT, "drums-groundtruth.mid"), smf([conductor("Sample 027 · groundtruth"), drums(truth), bass()]));
  writeFileSync(join(OUT, "drums-generated.mid"), smf([conductor("Sample 027 · generated"), drums(gen), bass()]));
}

console.log("wrote demo media to", OUT);
