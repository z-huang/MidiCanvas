import { describe, expect, test } from "vitest";
import { parseMidi, type MidiSong } from "../../src/core/midi";
import { TempoMap } from "../../src/core/tempo";
import { addNoteTrack, fileChannel, insertNotes, refreshSongBytes, songFromNotes, writeMidi } from "../../src/core/notes";

const roundTrip = (song: MidiSong) => parseMidi(writeMidi(song), { splitBy: "track" });

describe("songFromNotes", () => {
  test("builds lanes, tempo map and bytes; marked live", () => {
    const song = songFromNotes({
      name: "Demo",
      bpm: 90,
      timeSignature: [3, 4],
      tracks: [{ name: "Lead", program: 73, notes: [{ pitch: 72, start: 0, end: 1 }] }],
    });
    expect(song.name).toBe("Demo");
    expect(song.live).toBe(true);
    expect(song.hasTempo).toBe(true);
    expect(song.stale).toBe(false);
    expect(song.tempoMap.ppq).toBe(480);
    expect(song.tempoMap.tempos.map((t) => t.bpm)).toEqual([90]);
    expect(song.tempoMap.timeSignatures).toEqual([{ tick: 0, numerator: 3, denominator: 4 }]);
    expect(song.bytes.byteLength).toBeGreaterThan(0);
    expect(song.basicMIDI.tracks.length).toBe(2); // conductor + one lane
    expect(song.duration).toBe(1);
    const t = song.tracks[0];
    expect([t.id, t.index, t.name, t.program, t.instrumentName, t.isDrum, t.channels]).toEqual(["midi-0", 0, "Lead", 73, "Flute", false, [0]]);
  });

  test("without bpm: hasTempo false, written at 120 BPM", () => {
    const song = songFromNotes({ tracks: [] });
    expect(song.hasTempo).toBe(false);
    expect(song.name).toBe("Untitled");
    expect(song.tempoMap.tempos.map((t) => t.bpm)).toEqual([120]);
    expect(song.duration).toBe(0);
  });

  test("empty song writes a valid file with no lanes", () => {
    const song = songFromNotes({ tracks: [], bpm: 100 });
    const back = parseMidi(song.bytes);
    expect(back.tracks).toEqual([]);
    expect(back.tempoMap.tempos.map((t) => t.bpm)).toEqual([100]);
  });
});

describe("addNoteTrack: channels", () => {
  test("defaults: name from GM, program clamped, drums named Drums with program 0", () => {
    const song = songFromNotes({ tracks: [] });
    expect(addNoteTrack(song, { program: 33 }).name).toBe("Finger Bass");
    expect(addNoteTrack(song, { program: 500 }).program).toBe(127);
    expect(addNoteTrack(song, { program: -3 }).program).toBe(0);
    const d = addNoteTrack(song, { isDrum: true, program: 40 });
    expect([d.name, d.program, d.instrumentName, d.isDrum]).toEqual(["Drums", 0, "Drums", true]);
    expect(song.tracks.map((t) => t.id)).toEqual(["midi-0", "midi-1", "midi-2", "midi-3"]);
    expect(song.stale).toBe(true);
  });

  test("color and meta are kept on the lane", () => {
    const song = songFromNotes({ tracks: [] });
    const t = addNoteTrack(song, { color: "#f00", meta: { id: 7 } }) as ReturnType<typeof addNoteTrack> & { color?: unknown; meta?: unknown };
    expect(t.color).toBe("#f00");
    expect(t.meta).toEqual({ id: 7 });
  });

  // Guards 6bb763b: the old fallback (tracks.length % 16) reused taken channels and could land on 9 (drums).
  test("melodic lanes take the next free non-percussion channel, continuing on further ports past 15", () => {
    const song = songFromNotes({ tracks: [] });
    const chans = Array.from({ length: 33 }, () => addNoteTrack(song, {}).channels[0]);
    expect(chans).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15,
      16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31,
      32, 33, 34,
    ]);
    expect(song.tracks.every((t) => !t.isDrum)).toBe(true);
  });

  test("melodic channel allocation skips channels taken explicitly", () => {
    const song = songFromNotes({ tracks: [{ channel: 0 }, { channel: 2 }] });
    expect(addNoteTrack(song, {}).channels).toEqual([1]);
    expect(addNoteTrack(song, {}).channels).toEqual([3]);
  });

  // Guards 708fb29: two drum lanes both landed on channel 9, so they could not be muted / soloed separately.
  test("each drum lane gets its own percussion channel: 9, 25, 41", () => {
    const song = songFromNotes({ tracks: [{ isDrum: true }, {}, { isDrum: true }, { isDrum: true }] });
    expect(song.tracks.map((t) => [t.channels[0], t.isDrum])).toEqual([[9, true], [0, false], [25, true], [41, true]]);
  });

  test("an explicit percussion channel makes the lane a drum lane (on any port)", () => {
    const song = songFromNotes({ tracks: [{ channel: 9 }, { channel: 25 }, { channel: 26 }] });
    expect(song.tracks.map((t) => t.isDrum)).toEqual([true, true, false]);
    // and drum allocation skips the taken percussion channels
    expect(addNoteTrack(song, { isDrum: true }).channels).toEqual([41]);
  });
});

describe("insertNotes", () => {
  test("defaults: duration 0.25, velocity 100; clamps pitch / velocity / start; minimum length", () => {
    const song = songFromNotes({ tracks: [{}], bpm: 120 });
    const t = song.tracks[0];
    const added = insertNotes(song, t, [
      { pitch: 60, start: 1 },
      { pitch: 200.4, start: -1, end: 0.5, velocity: 0 },
      { pitch: -5, start: 2, end: 1.9, velocity: 300 },
      { pitch: 61.6, start: 3, duration: 2 },
    ]);
    expect(added.map((n) => [n.pitch, n.start, n.end, n.velocity, n.channel])).toEqual([
      [60, 1, 1.25, 100, 0],
      [127, 0, 0.5, 1, 0],
      [0, 2, 2.005, 127, 0],
      [62, 3, 5, 100, 0],
    ]);
    expect(added[0]).toMatchObject({ startTick: 960, endTick: 1200 });
    expect(added[2].endTick).toBeGreaterThan(added[2].startTick);
    expect(t.pitchRange).toEqual([0, 127]);
    expect(t.maxNoteLength).toBe(2);
    expect(song.duration).toBe(5);
    expect(song.stale).toBe(true);
    expect(song.live).toBe(true);
  });

  test("keeps notes sorted by start for out-of-order input; equal starts keep insertion order", () => {
    const song = songFromNotes({ tracks: [{}] });
    const t = song.tracks[0];
    insertNotes(song, t, [{ pitch: 60, start: 2 }, { pitch: 61, start: 0 }]);
    insertNotes(song, t, [{ pitch: 62, start: 1 }, { pitch: 63, start: 2 }, { pitch: 64, start: 0 }, { pitch: 65, start: 5 }]);
    expect(t.notes.map((n) => [n.start, n.pitch])).toEqual([[0, 61], [0, 64], [1, 62], [2, 60], [2, 63], [5, 65]]);
  });

  test("streaming appends grow pitchRange / duration incrementally (48e2e65)", () => {
    const song = songFromNotes({ tracks: [{ notes: [{ pitch: 60, start: 0 }] }] });
    const t = song.tracks[0];
    expect(t.pitchRange).toEqual([60, 60]);
    insertNotes(song, t, [{ pitch: 48, start: 0.5 }]);
    insertNotes(song, t, [{ pitch: 72, start: 1, end: 3 }]);
    expect(t.pitchRange).toEqual([48, 72]);
    expect(song.duration).toBe(3);
    expect(t.notes).toHaveLength(3);
  });

  test("empty input keeps an empty lane's default pitch range", () => {
    const song = songFromNotes({ tracks: [{}] });
    expect(insertNotes(song, song.tracks[0], [])).toEqual([]);
    expect(song.tracks[0].pitchRange).toEqual([60, 60]);
  });

  test("note ticks follow the tempo map", () => {
    const song = songFromNotes({ tracks: [{}], bpm: 60 });
    const [n] = insertNotes(song, song.tracks[0], [{ pitch: 60, start: 1, end: 1.5 }]);
    expect([n.startTick, n.endTick]).toEqual([480, 720]);
  });
});

describe("refreshSongBytes / writeMidi round trip", () => {
  test("refresh is a no-op unless stale; picks up appended notes", () => {
    const song = songFromNotes({ tracks: [{ notes: [{ pitch: 60, start: 0 }] }], bpm: 120 });
    const bytes = song.bytes;
    refreshSongBytes(song);
    expect(song.bytes).toBe(bytes);
    insertNotes(song, song.tracks[0], [{ pitch: 64, start: 1 }]);
    expect(song.stale).toBe(true);
    refreshSongBytes(song);
    expect(song.bytes).not.toBe(bytes);
    expect(song.stale).toBe(false);
    expect(parseMidi(song.bytes).tracks[0].notes.map((n) => n.pitch)).toEqual([60, 64]);
  });

  test("notes, tempo, time signature, names, programs and drums survive writeMidi → parseMidi", () => {
    const song = songFromNotes({
      name: "RT",
      bpm: 132,
      timeSignature: [6, 8],
      tracks: [
        { name: "Bass", program: 33, notes: [{ pitch: 36, start: 0, end: 0.4, velocity: 90 }, { pitch: 43, start: 0.91, duration: 0.2 }] },
        { name: "Kit", isDrum: true, notes: [{ pitch: 36, start: 0 }, { pitch: 38, start: 0.4545 }, { pitch: 42, start: 0, duration: 0.1, velocity: 40 }] },
        { program: 0, notes: [{ pitch: 60, start: 1.2, end: 2.7 }] },
      ],
    });
    const back = roundTrip(song);
    expect(back.tempoMap.tempos.map((t) => [t.tick, Math.round(t.bpm * 1000) / 1000])).toEqual([[0, 132]]);
    expect(back.tempoMap.timeSignatures).toEqual([{ tick: 0, numerator: 6, denominator: 8 }]);
    expect(back.tempoMap.ppq).toBe(480);
    expect(back.tracks.map((t) => [t.name, t.program, t.isDrum, t.channels])).toEqual([
      ["Bass", 33, false, [0]],
      ["Kit", 0, true, [9]],
      ["Acoustic Grand Piano", 0, false, [1]],
    ]);
    song.tracks.forEach((t, i) => {
      const got = back.tracks[i].notes;
      // ticks are exact; seconds within a tick (≈ 0.95 ms at 132 BPM / 480 PPQ)
      expect(got.map((n) => [n.pitch, n.startTick, n.endTick, n.velocity])).toEqual(
        [...t.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch).map((n) => [n.pitch, n.startTick, n.endTick, n.velocity]),
      );
      got.forEach((n, j) => {
        const want = [...t.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)[j];
        expect(Math.abs(n.start - want.start)).toBeLessThan(0.001);
        expect(Math.abs(n.end - want.end)).toBeLessThan(0.001);
      });
    });
  });

  test("repeated pitch back-to-back stays two notes (note-off written before note-on at the same tick)", () => {
    const song = songFromNotes({ bpm: 120, tracks: [{ notes: [{ pitch: 60, start: 0, end: 0.5 }, { pitch: 60, start: 0.5, end: 1 }] }] });
    const back = parseMidi(song.bytes);
    expect(back.tracks[0].notes.map((n) => [n.startTick, n.endTick])).toEqual([[0, 480], [480, 960]]);
  });

  test("tempo changes and signature changes in the tempo map are written", () => {
    const song = songFromNotes({ bpm: 120, tracks: [{ notes: [{ pitch: 60, start: 3, end: 4 }] }] });
    // swap in a tempo map with changes (as a loaded-then-edited song would have)
    const tm = new TempoMap(
      480,
      [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 80 }],
      [{ tick: 0, numerator: 4, denominator: 4 }, { tick: 1920, numerator: 7, denominator: 8 }],
    );
    const back = parseMidi(writeMidi({ ...song, tempoMap: tm }));
    expect(back.tempoMap.tempos.map((t) => [t.tick, Math.round(t.bpm)])).toEqual([[0, 120], [1920, 80]]);
    expect(back.tempoMap.timeSignatures).toEqual([
      { tick: 0, numerator: 4, denominator: 4 },
      { tick: 1920, numerator: 7, denominator: 8 },
    ]);
  });

  // Guards 6bb763b + 708fb29: lanes past channel 15 and extra drum lanes are written on further MIDI ports
  // (port prefix meta events) and read back on the same absolute channels.
  test("more than 16 lanes and several drum lanes round-trip on their own channels", () => {
    const tracks = Array.from({ length: 20 }, (_, i) => ({ name: `M${i}`, program: i, notes: [{ pitch: 40 + i, start: i * 0.1 }] }));
    const song = songFromNotes({
      bpm: 120,
      tracks: [{ name: "D1", isDrum: true, notes: [{ pitch: 36, start: 0 }] }, ...tracks, { name: "D2", isDrum: true, notes: [{ pitch: 38, start: 0 }] }],
    });
    const want = song.tracks.map((t) => [t.name, t.channels[0], t.isDrum]);
    expect(want[0]).toEqual(["D1", 9, true]);
    expect(want[21]).toEqual(["D2", 25, true]);
    const back = roundTrip(song);
    expect(back.tracks.map((t) => [t.name, t.channels[0], t.isDrum])).toEqual(want);
    expect(back.tracks.map((t) => t.notes[0].pitch)).toEqual(song.tracks.map((t) => t.notes[0].pitch));
    expect(back.tracks.slice(1, 21).map((t) => t.program)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    for (const t of song.tracks) expect(fileChannel(song, t.channels[0])).toBe(t.channels[0]);
  });

  test("fileChannel maps channels when ports first appear out of order", () => {
    const song = songFromNotes({ bpm: 120, tracks: [{ channel: 20, notes: [{ pitch: 60, start: 0 }] }, { channel: 0, notes: [{ pitch: 62, start: 0 }] }] });
    // the file's first port (1) gets offset 0, port 0 gets offset 16
    expect(fileChannel(song, 20)).toBe(4);
    expect(fileChannel(song, 0)).toBe(16);
    const back = roundTrip(song);
    expect(back.tracks.map((t) => t.channels[0])).toEqual([fileChannel(song, 20), fileChannel(song, 0)]);
    // loaded (non-live) songs: identity
    expect(fileChannel({ ...back, live: false }, 20)).toBe(20);
  });

  test("single-port songs have no port prefixes (plain format-1 file)", () => {
    const song = songFromNotes({ bpm: 120, tracks: [{ notes: [{ pitch: 60, start: 0 }] }] });
    const bytes = new Uint8Array(song.bytes);
    const hasPortPrefix = bytes.some((b, i) => b === 0xff && bytes[i + 1] === 0x21 && bytes[i + 2] === 0x01);
    expect(hasPortPrefix).toBe(false);
    expect([bytes[8], bytes[9]]).toEqual([0, 1]); // format 1
    expect((bytes[10] << 8) | bytes[11]).toBe(2); // conductor + lane
  });

  test("non-ASCII names are written as UTF-8 with correct lengths", () => {
    const song = songFromNotes({ name: "Ünïcødé ♪", bpm: 120, tracks: [{ name: "Gitarre — clean", notes: [{ pitch: 60, start: 0 }] }] });
    // file stays parseable and the note survives (a wrong meta length would corrupt the track)
    expect(parseMidi(song.bytes).tracks[0].notes).toHaveLength(1);
  });
});
