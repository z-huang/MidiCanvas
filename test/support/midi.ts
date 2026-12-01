// Tiny Standard MIDI File builder for test fixtures.
//
//   import { smf, note, tempo, timeSig, trackName, program } from "../support/midi";
//   const bytes = smf([
//     [tempo(0, 100), timeSig(0, 3, 4)],                 // track 0 (conductor)
//     [trackName("Piano"), program(0, 0, 0), ...note(0, 480, 0, 60)],
//   ]);                                                  // → ArrayBuffer, format 1, 480 PPQ
//   parseMidi(bytes)
//
// Events carry absolute ticks; each track is sorted by tick (stable: equal ticks keep the given order)
// and written with delta times. Options: `format` (0/1, default 1 or 0 for a single track), `ppq` (480),
// `runningStatus` (omit repeated channel status bytes, default false).

/** One event at an absolute tick. `data` is the raw event without delta time (status byte first). */
export interface SmfEvent {
  tick: number;
  data: number[];
}

export interface SmfOptions {
  /** Header format. Default: 0 for one track, else 1. */
  format?: 0 | 1;
  /** Ticks per quarter note. Default 480. */
  ppq?: number;
  /** Write channel events with running status (status byte omitted when it repeats). Default false. */
  runningStatus?: boolean;
}

/** Build SMF bytes from tracks of absolute-tick events. An end-of-track event is appended to each track. */
export function smf(tracks: SmfEvent[][], opts: SmfOptions = {}): ArrayBuffer {
  const ppq = opts.ppq ?? 480;
  const format = opts.format ?? (tracks.length === 1 ? 0 : 1);
  const out: number[] = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, (tracks.length >> 8) & 255, tracks.length & 255, (ppq >> 8) & 255, ppq & 255];
  for (const evs of tracks) {
    const sorted = evs.map((e, i) => ({ e, i })).sort((a, b) => a.e.tick - b.e.tick || a.i - b.i).map((x) => x.e);
    const body: number[] = [];
    let last = 0;
    let status = -1;
    for (const e of sorted) {
      body.push(...vlq(e.tick - last));
      last = e.tick;
      const s = e.data[0];
      if (opts.runningStatus && s >= 0x80 && s < 0xf0 && s === status) body.push(...e.data.slice(1));
      else body.push(...e.data);
      status = s >= 0x80 && s < 0xf0 ? s : -1;
    }
    body.push(0, 0xff, 0x2f, 0);
    const n = body.length;
    out.push(0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...body);
  }
  return new Uint8Array(out).buffer;
}

/** Variable-length quantity. */
export function vlq(n: number): number[] {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

export const noteOn = (tick: number, ch: number, pitch: number, vel = 100): SmfEvent => ({ tick, data: [0x90 | ch, pitch, vel] });
export const noteOff = (tick: number, ch: number, pitch: number, vel = 64): SmfEvent => ({ tick, data: [0x80 | ch, pitch, vel] });
/** Note-on + note-off pair (`[on, off]`) — spread it into a track. */
export const note = (tick: number, dur: number, ch: number, pitch: number, vel = 100): SmfEvent[] => [noteOn(tick, ch, pitch, vel), noteOff(tick + dur, ch, pitch)];
/** Control change. */
export const cc = (tick: number, ch: number, controller: number, value: number): SmfEvent => ({ tick, data: [0xb0 | ch, controller, value] });
export const program = (tick: number, ch: number, prog: number): SmfEvent => ({ tick, data: [0xc0 | ch, prog] });
/** Set Tempo meta event. */
export const tempo = (tick: number, bpm: number): SmfEvent => {
  const us = Math.round(60_000_000 / bpm);
  return { tick, data: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] };
};
/** Time Signature meta event (`den` is the actual denominator, e.g. 8). */
export const timeSig = (tick: number, num: number, den: number): SmfEvent => ({ tick, data: [0xff, 0x58, 0x04, num, Math.round(Math.log2(den)), 24, 8] });
export const trackName = (name: string, tick = 0): SmfEvent => {
  const b = [...new TextEncoder().encode(name)];
  return { tick, data: [0xff, 0x03, ...vlq(b.length), ...b] };
};
/** MIDI Port prefix meta event (0x21). */
export const port = (p: number, tick = 0): SmfEvent => ({ tick, data: [0xff, 0x21, 0x01, p] });
