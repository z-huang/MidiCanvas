import { BasicMIDI } from "spessasynth_core";
import { GM_PROGRAM_NAMES } from "./gm";
import { TempoMap, type TimeSignatureEvent } from "./tempo";

/** A single note with both tick and second timing. */
export interface Note {
  /** MIDI note number 0-127. */
  pitch: number;
  /** Start time in seconds. */
  start: number;
  /** End time in seconds. */
  end: number;
  startTick: number;
  endTick: number;
  /** 1-127. */
  velocity: number;
  /** Absolute synth channel (port offset applied; 0-15 for single-port files). */
  channel: number;
}

/** Pedal kinds read from MIDI control changes: sustain / damper (CC64), sostenuto (CC66), soft / una corda (CC67). */
export type PedalType = "sustain" | "sostenuto" | "soft";

/** A pedal held down (controller value ≥ 64) from `start` to `end`. */
export interface Pedal {
  type: PedalType;
  /** Start time in seconds. */
  start: number;
  /** End time in seconds. */
  end: number;
  startTick: number;
  endTick: number;
  /** Absolute synth channel. */
  channel: number;
}

const PEDAL_CC: Record<number, PedalType> = { 64: "sustain", 66: "sostenuto", 67: "soft" };

/**
 * How MIDI events are grouped into display tracks ("lanes").
 * - `"track"`: one lane per SMF track (what a DAW shows).
 * - `"channel"`: one lane per MIDI channel (best for format-0 files).
 * - `"track+channel"`: one lane per (track, channel) pair.
 * - `"auto"` (default): `"track"` if ≥2 SMF tracks contain notes, otherwise `"channel"`.
 */
export type SplitMode = "auto" | "track" | "channel" | "track+channel";

/** Options for {@link parseMidi}. */
export interface ParseMidiOptions {
  splitBy?: SplitMode;
  /** Drop lanes without notes (e.g. tempo/conductor tracks). Default `true`. */
  skipEmptyTracks?: boolean;
  /** Fallback song name (e.g. the file name). */
  name?: string;
  /** Fallback lane name. Default: `(info) => info.instrumentName`. */
  trackName?: (info: { index: number; smfTrackName: string; channel: number; program: number; isDrum: boolean; instrumentName: string }) => string;
}

/** A display lane built from MIDI data. */
export interface MidiTrackData {
  kind: "midi";
  /**
   * Stable id, e.g. `"midi-0"`: assigned when the lane is created (`midi-<its index then>`) and kept for the lane's
   * life. After {@link Player.removeTrack} ids are no longer contiguous, and a removed id is never reused.
   */
  id: string;
  /** Lane index in display order (0-based, among MIDI lanes). Renumbered when a lane is removed. */
  index: number;
  name: string;
  /** Raw SMF track name ("" if none). */
  smfTrackName: string;
  /** Source SMF track indices. */
  smfTracks: number[];
  /** Absolute synth channels used by this lane. Mute/solo/gain act on these. */
  channels: number[];
  /** First program number used (0-127). */
  program: number;
  isDrum: boolean;
  /** GM instrument name, or "Drums". */
  instrumentName: string;
  /** Notes sorted by start time. */
  notes: Note[];
  /** Lowest/highest pitch. [60, 60] if empty. */
  pitchRange: [number, number];
  /** Longest note duration (seconds) — used for fast range queries. */
  maxNoteLength: number;
  /**
   * Pedal-down spans (sustain / sostenuto / soft) sorted by start time; absent when the lane has none (and for
   * lanes built from notes). Pedals in an SMF track without notes go to the lanes that use the same channel.
   */
  pedals?: Pedal[];
}

/** Parsed MIDI file. */
export interface MidiSong {
  name: string;
  /** Song length in seconds (end of last note, or MIDI duration). */
  duration: number;
  tempoMap: TempoMap;
  tracks: MidiTrackData[];
  /** Untouched original bytes — fed to the SpessaSynth sequencer. */
  bytes: ArrayBuffer;
  /** The SpessaSynth parse result, for advanced use. */
  basicMIDI: BasicMIDI;
  /**
   * True when the song was built from notes or notes were added at runtime ({@link Player.appendNotes}).
   * Live songs are played by scheduling the notes directly (so new notes are heard immediately) instead of
   * through the MIDI sequencer; controller / pitch-bend data of a loaded file is not played in that mode.
   */
  live?: boolean;
  /**
   * False when the song was built from notes without a `bpm`: there is no meaningful tempo, so rulers show
   * seconds, `hasBars` is false and no tempo is displayed (the written MIDI file uses 120 BPM). Default true.
   */
  hasTempo?: boolean;
  /** @internal `bytes` / `basicMIDI` are out of date (rebuilt on export). */
  stale?: boolean;
  /** @internal Number in the next new lane's id (`midi-<n>`); set once a lane was removed, so ids aren't reused. */
  nextLaneId?: number;
}

const ENC = new TextDecoder("latin1");

/** Parse a Standard MIDI File into display lanes. */
export function parseMidi(bytes: ArrayBuffer, options: ParseMidiOptions = {}): MidiSong {
  const mid = BasicMIDI.fromArrayBuffer(bytes.slice(0), options.name);
  const ppq = mid.timeDivision;

  const timeSignatures: TimeSignatureEvent[] = [];
  for (const track of mid.tracks) {
    for (const ev of track.events) {
      if (ev.statusByte === 0x58 && ev.data.length >= 2) {
        timeSignatures.push({ tick: ev.ticks, numerator: ev.data[0], denominator: 2 ** ev.data[1] });
      }
    }
  }
  const tempoMap = new TempoMap(
    ppq,
    // SpessaSynth keeps tempo changes newest-first with a default 120 BPM appended at tick 0;
    // reverse so that for equal ticks the file's own tempo comes last (TempoMap keeps the last).
    [...mid.tempoChanges].reverse().map((t) => ({ tick: t.ticks, bpm: t.tempo })),
    timeSignatures,
  );

  type Raw = {
    key: string;
    smfTrack: number;
    smfTrackName: string;
    channel: number;
    notes: Note[];
    order: number;
  };
  const groups = new Map<string, Raw>();
  const programAt = new Map<number, number>(); // first program seen per channel
  const trackProgram = new Map<string, number>(); // first program per (track, channel), key `${ti}:${ch}`

  const portOffset = (port: number) => mid.portChannelOffsetMap?.[port] ?? 0;
  let order = 0;
  // pedal spans keyed like the note groups (`${track}:${channel}`); hanging ones are closed at the song's last tick
  const pedalGroups = new Map<string, { channel: number; pedals: Pedal[] }>();
  const hanging: { key: string; ch: number; type: PedalType; tick: number }[] = [];
  let songLastTick = 0;

  // First pass: collect notes keyed by (track, channel).
  mid.tracks.forEach((track, ti) => {
    const offset = portOffset(track.port);
    const open = new Map<number, { tick: number; vel: number }[]>(); // key = ch*128+pitch
    const trackName = track.name || readTrackName(track.events);
    let lastTick = 0;
    const pedalDown = new Map<string, number>(); // `${ch}:${type}` → down tick
    for (const ev of track.events) {
      lastTick = Math.max(lastTick, ev.ticks);
      const status = ev.statusByte & 0xf0;
      if (status < 0x80 || status === 0xf0) continue;
      const ch = (ev.statusByte & 0x0f) + offset;
      if (status === 0xc0) {
        if (!programAt.has(ch)) programAt.set(ch, ev.data[0]);
        if (!trackProgram.has(`${ti}:${ch}`)) trackProgram.set(`${ti}:${ch}`, ev.data[0]);
        continue;
      }
      if (status === 0xb0) {
        const type = PEDAL_CC[ev.data[0]];
        if (!type) continue;
        const k = `${ch}:${type}`;
        const down = pedalDown.get(k);
        if ((ev.data[1] ?? 0) >= 64) {
          if (down === undefined) pedalDown.set(k, ev.ticks);
        } else if (down !== undefined) {
          pedalDown.delete(k);
          pushPedal(`${ti}:${ch}`, ch, type, down, ev.ticks);
        }
        continue;
      }
      if (status !== 0x90 && status !== 0x80) continue;
      const pitch = ev.data[0];
      const vel = ev.data[1] ?? 0;
      const k = ch * 128 + pitch;
      if (status === 0x90 && vel > 0) {
        let stack = open.get(k);
        if (!stack) open.set(k, (stack = []));
        stack.push({ tick: ev.ticks, vel });
      } else {
        const stack = open.get(k);
        const on = stack?.shift();
        if (on) pushNote(ti, trackName, ch, pitch, on.tick, ev.ticks, on.vel);
      }
    }
    // close hanging notes at end of track
    for (const [k, stack] of open) {
      for (const on of stack) pushNote(ti, trackName, Math.floor(k / 128), k % 128, on.tick, Math.max(lastTick, on.tick + ppq / 4), on.vel);
    }
    for (const [k, tick] of pedalDown) {
      const [ch, type] = k.split(":");
      hanging.push({ key: `${ti}:${ch}`, ch: +ch, type: type as PedalType, tick });
    }
    songLastTick = Math.max(songLastTick, lastTick);
  });
  // a pedal never released: held to the end of the song (at least a beat)
  for (const p of hanging) pushPedal(p.key, p.ch, p.type, p.tick, Math.max(songLastTick, p.tick + ppq));

  function pushPedal(key: string, ch: number, type: PedalType, t0: number, t1: number) {
    if (t1 <= t0) return;
    let g = pedalGroups.get(key);
    if (!g) pedalGroups.set(key, (g = { channel: ch, pedals: [] }));
    g.pedals.push({ type, start: tempoMap.tickToTime(t0), end: tempoMap.tickToTime(t1), startTick: t0, endTick: t1, channel: ch });
  }

  function pushNote(ti: number, trackName: string, ch: number, pitch: number, t0: number, t1: number, vel: number) {
    const key = `${ti}:${ch}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, smfTrack: ti, smfTrackName: trackName, channel: ch, notes: [], order: order++ };
      groups.set(key, g);
    }
    g.notes.push({
      pitch,
      start: tempoMap.tickToTime(t0),
      end: tempoMap.tickToTime(Math.max(t1, t0 + 1)),
      startTick: t0,
      endTick: Math.max(t1, t0 + 1),
      velocity: vel,
      channel: ch,
    });
  }

  // Decide split mode.
  const tracksWithNotes = new Set([...groups.values()].map((g) => g.smfTrack));
  let split = options.splitBy ?? "auto";
  if (split === "auto") split = tracksWithNotes.size >= 2 ? "track" : "channel";

  // Merge raw groups into lanes.
  const lanes = new Map<string, Raw[]>();
  const sortedGroups = [...groups.values()].sort((a, b) => a.smfTrack - b.smfTrack || a.channel - b.channel);
  for (const g of sortedGroups) {
    const key = split === "track" ? `t${g.smfTrack}` : split === "channel" ? `c${g.channel}` : `t${g.smfTrack}c${g.channel}`;
    let arr = lanes.get(key);
    if (!arr) lanes.set(key, (arr = []));
    arr.push(g);
  }

  // pedals from a (track, channel) without notes: shared by the lanes that play that channel
  const orphanPedals = [...pedalGroups].filter(([k]) => !groups.has(k)).map(([, g]) => g);

  const tracks: MidiTrackData[] = [];
  for (const parts of lanes.values()) {
    const notes = parts.flatMap((p) => p.notes).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    if (!notes.length && options.skipEmptyTracks !== false) continue;
    const channels = [...new Set(parts.map((p) => p.channel))].sort((a, b) => a - b);
    const isDrum = channels.every((c) => c % 16 === 9);
    const first = parts[0];
    // the lane's own first program change (also before its first note), else the channel's first one in the file
    const program = trackProgram.get(first.key) ?? programAt.get(first.channel) ?? 0;
    const instrumentName = isDrum ? "Drums" : GM_PROGRAM_NAMES[program] ?? `Program ${program}`;
    let lo = 127, hi = 0, maxLen = 0;
    for (const n of notes) {
      if (n.pitch < lo) lo = n.pitch;
      if (n.pitch > hi) hi = n.pitch;
      if (n.end - n.start > maxLen) maxLen = n.end - n.start;
    }
    if (!notes.length) lo = hi = 60;
    const smfTrackName = split === "channel" ? "" : first.smfTrackName;
    const index = tracks.length;
    const info = { index, smfTrackName, channel: first.channel, program, isDrum, instrumentName };
    const name = options.trackName?.(info) ?? (smfTrackName || instrumentName);
    const pedals = [
      ...parts.flatMap((p) => pedalGroups.get(p.key)?.pedals ?? []),
      ...orphanPedals.filter((g) => channels.includes(g.channel)).flatMap((g) => g.pedals),
    ].sort((a, b) => a.start - b.start);
    tracks.push({
      kind: "midi",
      id: `midi-${index}`,
      index,
      name,
      smfTrackName,
      smfTracks: [...new Set(parts.map((p) => p.smfTrack))],
      channels,
      program,
      isDrum,
      instrumentName,
      notes,
      pitchRange: [lo, hi],
      maxNoteLength: maxLen,
      ...(pedals.length ? { pedals } : {}),
    });
  }

  let lastEnd = 0;
  for (const t of tracks) for (const n of t.notes) if (n.end > lastEnd) lastEnd = n.end;
  const name = options.name || readSongName(mid) || "Untitled";
  return { name, duration: Math.max(lastEnd, Math.min(mid.duration, lastEnd + 4)), tempoMap, tracks, bytes, basicMIDI: mid };
}

function readTrackName(events: ArrayLike<{ statusByte: number; data: Uint8Array }>): string {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.statusByte === 0x03) return ENC.decode(ev.data).trim();
  }
  return "";
}

function readSongName(mid: BasicMIDI): string {
  if (mid.fileName) return mid.fileName.replace(/\.(mid|midi|rmi|kar)$/i, "");
  return "";
}

/** Binary search: index of the first note whose `end` might be ≥ `time` (uses `maxNoteLength`). */
export function firstVisibleNote(notes: Note[], time: number, maxNoteLength: number): number {
  const target = time - maxNoteLength;
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
