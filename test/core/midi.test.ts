import { describe, expect, test } from "vitest";
import { firstVisibleNote, parseMidi, type Note } from "../../src/core/midi";
import { cc, note, noteOff, noteOn, port, program, smf, tempo, timeSig, trackName, type SmfEvent } from "../support/midi";

const lane = (song: ReturnType<typeof parseMidi>, i: number) => song.tracks[i];
const simple = (n: Note) => [n.pitch, n.startTick, n.endTick, n.velocity, n.channel];

describe("parseMidi: tempo map", () => {
  test("file tempo and time signature at tick 0 win over the default 120 BPM", () => {
    const song = parseMidi(smf([[tempo(0, 100), timeSig(0, 3, 4)], [...note(0, 480, 0, 60)]]));
    expect(song.tempoMap.ppq).toBe(480);
    expect(song.tempoMap.tempos.map((t) => [t.tick, t.bpm])).toEqual([[0, 100]]);
    expect(song.tempoMap.timeSignatures).toEqual([{ tick: 0, numerator: 3, denominator: 4 }]);
    expect(lane(song, 0).notes[0].end).toBeCloseTo(0.6, 9);
  });

  test("no tempo / time signature events → 120 BPM, 4/4", () => {
    const song = parseMidi(smf([[...note(0, 480, 0, 60)]]));
    expect(song.tempoMap.tempos.map((t) => t.bpm)).toEqual([120]);
    expect(song.tempoMap.timeSignatures).toEqual([{ tick: 0, numerator: 4, denominator: 4 }]);
  });

  test("tempo change mid-bar sets note times; signature changes (6/8 → 7/8) are kept", () => {
    const song = parseMidi(
      smf([
        [tempo(0, 120), timeSig(0, 6, 8), tempo(720, 60), timeSig(1440, 7, 8)],
        [...note(0, 240, 0, 60), ...note(720, 480, 0, 62), ...note(1440, 240, 0, 64)],
      ], { ppq: 480 }),
    );
    const tm = song.tempoMap;
    expect(tm.tempos.map((t) => [t.tick, t.bpm])).toEqual([[0, 120], [720, 60]]);
    expect(tm.timeSignatures).toEqual([
      { tick: 0, numerator: 6, denominator: 8 },
      { tick: 1440, numerator: 7, denominator: 8 },
    ]);
    const [a, b, c] = lane(song, 0).notes;
    expect([a.start, a.end]).toEqual([0, 0.25]);
    expect(b.start).toBeCloseTo(0.75, 9);
    expect(b.end).toBeCloseTo(1.75, 9);
    expect(c.start).toBeCloseTo(2.25, 9);
    expect(tm.positionAt(c.start)).toMatchObject({ bar: 2, beat: 1, beatsPerBar: 7 });
  });

  test("ppq other than 480", () => {
    const song = parseMidi(smf([[tempo(0, 60), ...note(96, 96, 0, 60)]], { ppq: 96 }));
    expect(song.tempoMap.ppq).toBe(96);
    expect(lane(song, 0).notes[0]).toMatchObject({ start: 1, end: 2, startTick: 96, endTick: 192 });
  });
});

describe("parseMidi: notes", () => {
  test("a note at t=0, velocity, channel; notes sorted by start then pitch", () => {
    const song = parseMidi(smf([[...note(480, 240, 0, 67, 90), ...note(0, 480, 0, 64, 1), ...note(0, 480, 0, 60, 127)]]));
    expect(lane(song, 0).notes.map(simple)).toEqual([
      [60, 0, 480, 127, 0],
      [64, 0, 480, 1, 0],
      [67, 480, 720, 90, 0],
    ]);
    expect(lane(song, 0).notes[0].start).toBe(0);
  });

  test("note-on with velocity 0 ends a note", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60, 100), noteOn(480, 0, 60, 0)]]));
    expect(lane(song, 0).notes.map(simple)).toEqual([[60, 0, 480, 100, 0]]);
  });

  test("repeated pitch: note-off before note-on at the same tick → two back-to-back notes", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60), noteOff(480, 0, 60), noteOn(480, 0, 60, 80), noteOff(960, 0, 60)]]));
    expect(lane(song, 0).notes.map(simple)).toEqual([
      [60, 0, 480, 100, 0],
      [60, 480, 960, 80, 0],
    ]);
  });

  test("repeated pitch: note-on before note-off at the same tick still gives two notes (FIFO pairing)", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60), noteOn(480, 0, 60, 80), noteOff(480, 0, 60), noteOff(960, 0, 60)]]));
    expect(lane(song, 0).notes.map(simple)).toEqual([
      [60, 0, 480, 100, 0],
      [60, 480, 960, 80, 0],
    ]);
  });

  test("overlapping notes on the same pitch pair first-in first-out", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60, 10), noteOn(240, 0, 60, 20), noteOff(480, 0, 60), noteOff(720, 0, 60)]]));
    expect(lane(song, 0).notes.map(simple)).toEqual([
      [60, 0, 480, 10, 0],
      [60, 240, 720, 20, 0],
    ]);
  });

  test("zero-length note becomes one tick long", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60), noteOff(0, 0, 60), ...note(480, 480, 0, 62)]]));
    expect(lane(song, 0).notes[0]).toMatchObject({ startTick: 0, endTick: 1 });
    expect(lane(song, 0).notes[0].end).toBeGreaterThan(0);
  });

  test("a note without note-off is closed at the end of the track", () => {
    const song = parseMidi(smf([[noteOn(0, 0, 60), ...note(0, 1920, 0, 62)]]));
    const hanging = lane(song, 0).notes.find((n) => n.pitch === 60)!;
    expect(hanging.startTick).toBe(0);
    expect(hanging.endTick).toBe(1920);
  });

  test("stray note-off is ignored", () => {
    const song = parseMidi(smf([[noteOff(0, 0, 61), ...note(0, 480, 0, 60)]]));
    expect(lane(song, 0).notes.map((n) => n.pitch)).toEqual([60]);
  });

  test("running status is decoded like explicit status bytes", () => {
    const events: SmfEvent[] = [noteOn(0, 0, 60), noteOn(0, 0, 64), noteOn(480, 0, 60, 0), noteOn(480, 0, 64, 0), noteOn(480, 0, 67), noteOn(960, 0, 67, 0)];
    const a = parseMidi(smf([events], { runningStatus: false }));
    const b = parseMidi(smf([events], { runningStatus: true }));
    expect(b.bytes.byteLength).toBeLessThan(a.bytes.byteLength);
    expect(lane(b, 0).notes.map(simple)).toEqual(lane(a, 0).notes.map(simple));
    expect(lane(b, 0).notes.map(simple)).toEqual([
      [60, 0, 480, 100, 0],
      [64, 0, 480, 100, 0],
      [67, 480, 960, 100, 0],
    ]);
  });

  test("pitchRange and maxNoteLength", () => {
    const song = parseMidi(smf([[tempo(0, 120), ...note(0, 480, 0, 40), ...note(0, 1920, 0, 80), ...note(480, 240, 0, 55)]]));
    expect(lane(song, 0).pitchRange).toEqual([40, 80]);
    expect(lane(song, 0).maxNoteLength).toBeCloseTo(2, 9);
  });

  test("duration is the end of the last note", () => {
    const song = parseMidi(smf([[tempo(0, 120), ...note(0, 480, 0, 60), ...note(1920, 960, 0, 62)]]));
    expect(song.duration).toBeCloseTo(3, 6);
  });

  test("bytes are kept untouched", () => {
    const bytes = smf([[...note(0, 480, 0, 60)]]);
    const copy = new Uint8Array(bytes.slice(0));
    const song = parseMidi(bytes);
    expect(song.bytes).toBe(bytes);
    expect(new Uint8Array(song.bytes)).toEqual(copy);
  });
});

describe("parseMidi: lanes", () => {
  // conductor + piano (ch 0) + bass (ch 1) + drums (ch 9)
  const multi = () =>
    smf([
      [trackName("Song Title"), tempo(0, 120)],
      [trackName("Piano"), program(0, 0, 0), ...note(0, 480, 0, 60)],
      [trackName("Bass"), program(0, 1, 33), ...note(0, 480, 1, 36)],
      [trackName("Kit"), ...note(0, 240, 9, 36), ...note(240, 240, 9, 38)],
    ]);

  test("format 1: one lane per track with notes (conductor skipped); ids, names, programs, drums", () => {
    const song = parseMidi(multi());
    expect(song.tracks.map((t) => [t.id, t.index, t.name, t.smfTracks, t.channels, t.program, t.isDrum, t.instrumentName])).toEqual([
      ["midi-0", 0, "Piano", [1], [0], 0, false, "Acoustic Grand Piano"],
      ["midi-1", 1, "Bass", [2], [1], 33, false, "Finger Bass"],
      ["midi-2", 2, "Kit", [3], [9], 0, true, "Drums"],
    ]);
    expect(song.tracks.every((t) => t.kind === "midi")).toBe(true);
  });

  test("skipEmptyTracks: false keeps tracks without notes only when they form a lane", () => {
    // Lanes come from (track, channel) groups that have notes, so an empty conductor never forms a lane.
    const song = parseMidi(multi(), { skipEmptyTracks: false });
    expect(song.tracks).toHaveLength(3);
  });

  test("format 0: auto split by channel; lanes ordered by channel; names from GM", () => {
    const song = parseMidi(
      smf([[trackName("All"), program(0, 2, 24), ...note(0, 480, 2, 50), ...note(0, 480, 0, 60), ...note(0, 240, 9, 42)]], { format: 0 }),
    );
    expect(song.tracks.map((t) => [t.channels, t.name, t.smfTrackName, t.isDrum])).toEqual([
      [[0], "Acoustic Grand Piano", "", false],
      [[2], "Nylon Guitar", "", false],
      [[9], "Drums", "", true],
    ]);
  });

  test("splitBy: track / channel / track+channel", () => {
    // track 1 has ch 0 and ch 1; track 2 has ch 1
    const bytes = smf([
      [tempo(0, 120)],
      [trackName("A"), ...note(0, 480, 0, 60), ...note(0, 480, 1, 48)],
      [trackName("B"), ...note(480, 480, 1, 50)],
    ]);
    const byTrack = parseMidi(bytes, { splitBy: "track" });
    expect(byTrack.tracks.map((t) => [t.name, t.channels, t.smfTracks, t.notes.length])).toEqual([
      ["A", [0, 1], [1], 2],
      ["B", [1], [2], 1],
    ]);
    const byChannel = parseMidi(bytes, { splitBy: "channel" });
    expect(byChannel.tracks.map((t) => [t.channels, t.smfTracks, t.notes.map((n) => n.pitch)])).toEqual([
      [[0], [1], [60]],
      [[1], [1, 2], [48, 50]],
    ]);
    const both = parseMidi(bytes, { splitBy: "track+channel" });
    expect(both.tracks.map((t) => [t.name, t.channels, t.smfTracks])).toEqual([
      ["A", [0], [1]],
      ["A", [1], [1]],
      ["B", [1], [2]],
    ]);
    // auto: ≥2 tracks with notes → track
    expect(parseMidi(bytes).tracks.map((t) => t.name)).toEqual(["A", "B"]);
  });

  test("a lane mixing drums and melodic channels is not a drum lane", () => {
    const song = parseMidi(smf([[...note(0, 480, 0, 60), ...note(0, 480, 9, 36)]]), { splitBy: "track" });
    expect(song.tracks[0].isDrum).toBe(false);
    expect(song.tracks[0].channels).toEqual([0, 9]);
  });

  // Regression (bug found while adding these tests): a later program change overrode the first one when the
  // first came before the lane's first note — the lane was labelled with its second instrument.
  test("program: the lane's first program change, not a later one", () => {
    const song = parseMidi(smf([[program(0, 0, 40), ...note(0, 480, 0, 60), program(960, 0, 41), ...note(960, 480, 0, 62)]]));
    expect(song.tracks[0].program).toBe(40);
    expect(song.tracks[0].instrumentName).toBe("Violin");
  });

  test("program set in another track (e.g. the conductor) applies to the channel", () => {
    const song = parseMidi(smf([[tempo(0, 120), program(0, 3, 56)], [...note(0, 480, 3, 60)], [...note(0, 480, 4, 60)]]));
    expect(song.tracks.map((t) => t.instrumentName)).toEqual(["Trumpet", "Acoustic Grand Piano"]);
  });

  test("two tracks sharing a channel each report their own program", () => {
    // Regression (bug found while adding these tests): a program change before a track's first note was only
    // recorded per channel (first one in the file), so the second track was labelled with the first's program.
    const song = parseMidi(smf([[tempo(0, 120)], [program(0, 0, 0), ...note(0, 480, 0, 60)], [program(1920, 0, 40), ...note(1920, 480, 0, 72)]]));
    expect(song.tracks.map((t) => [t.program, t.instrumentName])).toEqual([[0, "Acoustic Grand Piano"], [40, "Violin"]]);
  });

  test("trackName option and name fallbacks", () => {
    const seen: unknown[] = [];
    const song = parseMidi(multi(), {
      trackName: (info) => {
        seen.push(info);
        return `${info.index}:${info.smfTrackName}:${info.isDrum ? "d" : info.program}`;
      },
    });
    expect(song.tracks.map((t) => t.name)).toEqual(["0:Piano:0", "1:Bass:33", "2:Kit:d"]);
    expect(seen[2]).toEqual({ index: 2, smfTrackName: "Kit", channel: 9, program: 0, isDrum: true, instrumentName: "Drums" });
  });

  test("song name from the name option", () => {
    // (The embedded conductor-track name is currently not used; see report. Only the option is pinned here.)
    expect(parseMidi(multi(), { name: "My Song" }).name).toBe("My Song");
  });

  test("more than 16 tracks: one lane per track, notes keep their channels", () => {
    const tracks: SmfEvent[][] = [[tempo(0, 120)]];
    for (let i = 0; i < 20; i++) tracks.push([trackName(`T${i}`), ...note(i * 10, 480, i % 16, 40 + i)]);
    const song = parseMidi(smf(tracks));
    expect(song.tracks).toHaveLength(20);
    expect(song.tracks.map((t) => t.name)).toEqual(Array.from({ length: 20 }, (_, i) => `T${i}`));
    expect(song.tracks.map((t) => t.notes[0].pitch)).toEqual(Array.from({ length: 20 }, (_, i) => 40 + i));
    expect(song.tracks[16].channels).toEqual([0]);
  });

  test("MIDI port prefixes map channels to further ports (16-31 …)", () => {
    const song = parseMidi(
      smf([
        [tempo(0, 120)],
        [port(0), trackName("P0"), ...note(0, 480, 0, 60)],
        [port(1), trackName("P1"), ...note(0, 480, 0, 62)],
        [port(1), trackName("P1 drums"), ...note(0, 480, 9, 36)],
      ]),
    );
    expect(song.tracks.map((t) => [t.name, t.channels, t.isDrum, t.notes[0].channel])).toEqual([
      ["P0", [0], false, 0],
      ["P1", [16], false, 16],
      ["P1 drums", [25], true, 25],
    ]);
  });

  test("empty song (no notes): no lanes, zero duration", () => {
    const song = parseMidi(smf([[tempo(0, 120), timeSig(0, 4, 4)]]));
    expect(song.tracks).toEqual([]);
    expect(song.duration).toBe(0);
  });
});

describe("firstVisibleNote", () => {
  const notes = [0, 1, 2, 3, 4, 5].map((s) => ({ start: s, end: s + 0.5 }) as Note);

  test("finds the first note that can still be sounding at `time`", () => {
    expect(firstVisibleNote(notes, 0, 0.5)).toBe(0);
    expect(firstVisibleNote(notes, 2.4, 0.5)).toBe(2); // note 2 (2..2.5)
    expect(firstVisibleNote(notes, 2.6, 0.5)).toBe(3); // conservative: start >= time - maxLen
    expect(firstVisibleNote(notes, 100, 0.5)).toBe(6);
    expect(firstVisibleNote(notes, -5, 0.5)).toBe(0);
    expect(firstVisibleNote([], 1, 1)).toBe(0);
  });

  test("a long note keeps earlier notes in range", () => {
    expect(firstVisibleNote(notes, 4.2, 3)).toBe(2);
  });
});

describe("parseMidi: pedals", () => {
  const spans = (song: ReturnType<typeof parseMidi>, i: number) => (lane(song, i).pedals ?? []).map((p) => [p.type, p.startTick, p.endTick, p.channel]);

  test("sustain / sostenuto / soft spans from CC64 / 66 / 67 (≥64 = down; repeated downs and half values ignored)", () => {
    const song = parseMidi(smf([[
      ...note(0, 1920, 0, 60),
      cc(0, 0, 64, 127), cc(240, 0, 64, 100), cc(480, 0, 64, 20), // down, still down, up
      cc(960, 0, 64, 64), cc(1440, 0, 64, 0),
      cc(100, 0, 66, 127), cc(200, 0, 66, 0),
      cc(300, 0, 67, 90), cc(400, 0, 67, 10),
      cc(500, 0, 7, 100), // volume: not a pedal
    ]]));
    expect(spans(song, 0)).toEqual([
      ["sustain", 0, 480, 0],
      ["sostenuto", 100, 200, 0],
      ["soft", 300, 400, 0],
      ["sustain", 960, 1440, 0],
    ]);
    expect(lane(song, 0).pedals![0]).toMatchObject({ start: 0, end: 0.5 });
  });

  test("a pedal never released lasts to the end of the song; lanes without pedals have no `pedals`", () => {
    const song = parseMidi(smf([[...note(0, 480, 0, 60), cc(240, 0, 64, 127)], [...note(0, 1920, 1, 48)]]));
    expect(spans(song, 0)).toEqual([["sustain", 240, 1920, 0]]);
    expect(lane(song, 1).pedals).toBeUndefined();
  });

  test("pedals in a track without notes go to the lanes on that channel", () => {
    const song = parseMidi(smf([[...note(0, 480, 0, 60)], [...note(0, 480, 1, 48)], [cc(0, 1, 64, 127), cc(240, 1, 64, 0)]]));
    expect(song.tracks).toHaveLength(2);
    expect(lane(song, 0).pedals).toBeUndefined();
    expect(spans(song, 1)).toEqual([["sustain", 0, 240, 1]]);
  });
});
