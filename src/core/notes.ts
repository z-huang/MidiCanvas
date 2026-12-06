// Building songs from plain note lists (no MIDI file) and growing them at runtime — e.g. while a model
// streams its output. Also writes a song back to Standard MIDI File bytes.
import { BasicMIDI } from "spessasynth_core";
import { GM_PROGRAM_NAMES } from "./gm";
import { TempoMap } from "./tempo";
import type { MidiSong, MidiTrackData, Note } from "./midi";

/** A note given as plain data. Times are in seconds. */
export interface NoteInput {
  /** MIDI note number 0-127. */
  pitch: number;
  /** Start time in seconds. */
  start: number;
  /** End time in seconds. Give this or `duration`. */
  end?: number;
  /** Length in seconds (used when `end` is missing). Default 0.25. */
  duration?: number;
  /** 1-127. Default 100. */
  velocity?: number;
}

/** A MIDI lane described as plain data (for {@link Player.addTrack} and `PlayerSource.notes`). */
export interface NoteTrackInput {
  /** Lane name. Default: the GM instrument name, or "Drums". */
  name?: string;
  /** GM program 0-127. Default 0 (Acoustic Grand Piano). Ignored for drums. */
  program?: number;
  /** Percussion lane (plays on channel 10: synth channel 9, or 25, 41… when earlier drum lanes took 9). Default false. */
  isDrum?: boolean;
  /**
   * Synth channel. Default: the next free melodic channel: 0-15 first, then 16-31 (MIDI port 2), and so on.
   * Channels 9, 25, 41… ("10" on each port) are percussion channels and are skipped for melodic lanes.
   */
  channel?: number;
  /** Initial notes. */
  notes?: NoteInput[];
  /** Color override: CSS color or `{ base, light }`. */
  color?: string | { base: string; light: string };
  /** Arbitrary user data. */
  meta?: Record<string, unknown>;
}

/** Song-level settings when building from notes. */
export interface NoteSongInput {
  tracks: NoteTrackInput[];
  /**
   * Tempo for the ruler / bar grid and the written MIDI file. Optional: without it the song has no tempo
   * (`hasTempo: false`): rulers show seconds and the MIDI file is written at 120 BPM.
   */
  bpm?: number;
  /** Time signature `[numerator, denominator]`. Default `[4, 4]`. */
  timeSignature?: [number, number];
  name?: string;
}

const PPQ = 480;

/** Build a {@link MidiSong} from plain notes. The result is marked `live` (played with the note scheduler). */
export function songFromNotes(input: NoteSongInput): MidiSong {
  const [num, den] = input.timeSignature ?? [4, 4];
  const tempoMap = new TempoMap(PPQ, [{ tick: 0, bpm: input.bpm ?? 120 }], [{ tick: 0, numerator: num, denominator: den }]);
  const song: MidiSong = {
    name: input.name ?? "Untitled",
    duration: 0,
    tempoMap,
    tracks: [],
    bytes: new ArrayBuffer(0),
    basicMIDI: null as unknown as BasicMIDI,
    live: true,
    stale: true,
    hasTempo: input.bpm !== undefined,
  };
  for (const t of input.tracks) addNoteTrack(song, t);
  refreshSongBytes(song);
  return song;
}

/**
 * Append a lane to `song` (before any audio tracks — the caller handles the player's track list). A default channel
 * avoids the channels of existing lanes and `reserved`.
 */
export function addNoteTrack(song: MidiSong, input: NoteTrackInput, reserved: Iterable<number> = []): MidiTrackData {
  const isDrum = input.isDrum ?? false;
  const used = new Set([...song.tracks.flatMap((t) => t.channels), ...reserved]);
  let channel = input.channel;
  if (channel === undefined) {
    if (isDrum) {
      // a percussion channel of its own (9, then 25, 41… on further MIDI ports) so drum lanes mute/solo separately
      channel = 9;
      while (used.has(channel)) channel += 16;
    } else {
      // next free non-percussion channel; past 15 this continues on further MIDI ports (exported with port prefixes)
      channel = 0;
      while (channel % 16 === 9 || used.has(channel)) channel++;
    }
  }
  const program = isDrum ? 0 : Math.max(0, Math.min(127, input.program ?? 0));
  const instrumentName = isDrum ? "Drums" : GM_PROGRAM_NAMES[program] ?? `Program ${program}`;
  const index = song.tracks.length;
  const n = song.nextLaneId ?? index;
  if (song.nextLaneId !== undefined) song.nextLaneId++;
  const track: MidiTrackData & { color?: NoteTrackInput["color"]; meta?: Record<string, unknown> } = {
    kind: "midi",
    id: `midi-${n}`,
    index,
    name: input.name ?? instrumentName,
    smfTrackName: input.name ?? "",
    smfTracks: [index + 1],
    channels: [channel],
    program,
    isDrum: isDrum || channel % 16 === 9,
    instrumentName,
    notes: [],
    pitchRange: [60, 60],
    maxNoteLength: 0,
  };
  if (input.color !== undefined) track.color = input.color;
  if (input.meta !== undefined) track.meta = input.meta;
  song.tracks.push(track);
  if (input.notes?.length) insertNotes(song, track, input.notes);
  song.stale = true;
  return track;
}

/**
 * Add notes to a lane, keeping `notes` sorted by start and updating `pitchRange`, `maxNoteLength`
 * and the song duration. Returns the created {@link Note}s.
 */
export function insertNotes(song: MidiSong, track: MidiTrackData, input: NoteInput[]): Note[] {
  const tm = song.tempoMap;
  const ch = track.channels[0] ?? 0;
  const added: Note[] = [];
  const notes = track.notes;
  const wasEmpty = !notes.length;
  let [lo, hi] = wasEmpty ? [127, 0] : track.pitchRange;
  for (const n of input) {
    const start = Math.max(0, n.start);
    const end = Math.max(start + 0.005, n.end ?? start + (n.duration ?? 0.25));
    const note: Note = {
      pitch: Math.max(0, Math.min(127, Math.round(n.pitch))),
      start,
      end,
      startTick: Math.round(tm.timeToTick(start)),
      endTick: Math.max(Math.round(tm.timeToTick(start)) + 1, Math.round(tm.timeToTick(end))),
      velocity: Math.max(1, Math.min(127, Math.round(n.velocity ?? 100))),
      channel: ch,
    };
    // Usually appended at the end (streaming in time order); otherwise binary-insert.
    if (!notes.length || notes[notes.length - 1].start <= start) notes.push(note);
    else {
      let a = 0, b = notes.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (notes[m].start <= start) a = m + 1;
        else b = m;
      }
      notes.splice(a, 0, note);
    }
    if (note.pitch < lo) lo = note.pitch;
    if (note.pitch > hi) hi = note.pitch;
    if (end - start > track.maxNoteLength) track.maxNoteLength = end - start;
    if (end > song.duration) song.duration = end;
    added.push(note);
  }
  if (notes.length) track.pitchRange = [lo, hi];
  song.live = true;
  song.stale = true;
  return added;
}

/**
 * Take a lane out of a song loaded from a file (`song.live` false): its channel messages (notes, controllers, program
 * changes, pitch bend…) are deleted from the SMF tracks it came from, and `bytes` / `basicMIDI` are rewritten. Other
 * lanes keep everything, controllers and pedals included. Removing it from `song.tracks` is up to the caller.
 */
export function removeLaneEvents(song: MidiSong, lane: MidiTrackData): void {
  const mid = BasicMIDI.fromArrayBuffer(song.bytes.slice(0), song.name);
  const offsets = mid.portChannelOffsetMap ?? [];
  const channels = new Set(lane.channels);
  for (const ti of lane.smfTracks) {
    const tr = mid.tracks[ti];
    if (!tr) continue;
    const off = offsets[tr.port] ?? 0;
    const keep = tr.events.filter((ev) => {
      const status = ev.statusByte & 0xf0;
      return status < 0x80 || status === 0xf0 || !channels.has((ev.statusByte & 0x0f) + off);
    });
    if (keep.length !== tr.events.length) (tr as { events: unknown }).events = keep;
  }
  mid.flush();
  song.bytes = mid.writeMIDI();
  song.basicMIDI = BasicMIDI.fromArrayBuffer(song.bytes.slice(0), song.name);
}

/** Rebuild `song.bytes` / `song.basicMIDI` from the lanes if notes were added since the last write. */
export function refreshSongBytes(song: MidiSong): void {
  if (!song.stale) return;
  song.bytes = writeMidi(song);
  song.basicMIDI = BasicMIDI.fromArrayBuffer(song.bytes.slice(0), song.name);
  song.stale = false;
}

/**
 * Synth channel that absolute channel `ch` of a runtime-built song plays on when its written bytes
 * (`song.bytes`) are loaded into a sequencer. Ports get channel offsets in order of first appearance,
 * so this is the identity unless the lanes' ports appear out of order. Loaded files are returned as is.
 * @internal
 */
export function fileChannel(song: MidiSong, ch: number): number {
  if (!song.live) return ch;
  return (song.basicMIDI?.portChannelOffsetMap?.[ch >> 4] ?? 0) + (ch & 15);
}

/** Write the song's lanes (notes + program) and tempo map as a format-1 Standard MIDI File. */
export function writeMidi(song: MidiSong): ArrayBuffer {
  const tm = song.tempoMap;
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  type Ev = { tick: number; order: number; data: number[] };

  // Conductor track: name, tempo, time signatures.
  const conductor: Ev[] = [{ tick: 0, order: 0, data: [0xff, 0x03, ...vlq(enc.encode(song.name).length), ...enc.encode(song.name)] }];
  for (const t of tm.tempos) {
    const us = Math.round(60_000_000 / t.bpm);
    conductor.push({ tick: t.tick, order: 1, data: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  }
  for (const ts of tm.timeSignatures) {
    conductor.push({ tick: ts.tick, order: 1, data: [0xff, 0x58, 0x04, ts.numerator, Math.round(Math.log2(ts.denominator)), 24, 8] });
  }
  chunks.push(trackChunk(conductor));

  // Lanes on channels >= 16 need MIDI port prefixes. Then every track gets one, since a track without a prefix
  // would default to the lowest port in the file. Readers map ports to channel offsets in order of first
  // appearance, so use fileChannel() to find a lane's channel in the written file.
  const multiPort = song.tracks.some((t) => (t.channels[0] ?? 0) >= 16);
  for (const t of song.tracks) {
    const abs = t.channels[0] ?? 0;
    const ch = abs & 15;
    const name = enc.encode(t.smfTrackName || t.name);
    const evs: Ev[] = [{ tick: 0, order: 0, data: [0xff, 0x03, ...vlq(name.length), ...name] }];
    if (multiPort) evs.push({ tick: 0, order: 0, data: [0xff, 0x21, 0x01, (abs >> 4) & 127] });
    if (!t.isDrum) evs.push({ tick: 0, order: 1, data: [0xc0 | ch, t.program & 127] });
    for (const n of t.notes) {
      // note-offs sort before note-ons at the same tick so repeated pitches retrigger
      evs.push({ tick: n.startTick, order: 3, data: [0x90 | ((n.channel ?? ch) & 15), n.pitch, n.velocity] });
      evs.push({ tick: n.endTick, order: 2, data: [0x80 | ((n.channel ?? ch) & 15), n.pitch, 64] });
    }
    chunks.push(trackChunk(evs));
  }

  const header = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (chunks.length >> 8) & 255, chunks.length & 255, (tm.ppq >> 8) & 255, tm.ppq & 255]);
  const total = header.length + chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  out.set(header, 0);
  let off = header.length;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;

  function trackChunk(evs: Ev[]): Uint8Array {
    evs.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const body: number[] = [];
    let last = 0;
    for (const e of evs) {
      body.push(...vlq(e.tick - last), ...e.data);
      last = e.tick;
    }
    body.push(0, 0xff, 0x2f, 0);
    const len = body.length;
    return new Uint8Array([0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...body]);
  }
}

function vlq(n: number): number[] {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
