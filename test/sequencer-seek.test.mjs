// A seek while the sequencer is paused must resume from the requested time. spessasynth_core's setTimeTo()
// overwrote the paused time with the time of the *next* event, so play() after a paused seek started at that
// event: MIDI came in early by the gap (up to the distance between notes; 75-370 ms measured against audio).
// See patches/spessasynth_core/0001-sequencer-paused-seek-keeps-the-requested-time.patch.
// Fails on the unpatched npm build (see test/support/worklet.mjs for running it against that).
import assert from "node:assert/strict";
import { test } from "node:test";
import { controller, createProcessor, now, QUANTUM, render, renderUntil, send } from "./support/worklet.mjs";

/**
 * SMF format 0, 480 PPQ, 120 BPM (1 s = 960 ticks): CC7 (volume) = 10 at 1 s, = 20 at 2 s, end at 3 s.
 * Controller changes take effect without a soundfont, so they show when the sequencer reaches them.
 */
function midiFile() {
  const track = [
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 500000 µs/quarter
    0x87, 0x40, 0xb0, 0x07, 10, // +960: CC7 = 10 (1 s)
    0x87, 0x40, 0xb0, 0x07, 20, // +960: CC7 = 20 (2 s)
    0x87, 0x40, 0xff, 0x2f, 0x00, // +960: end of track (3 s)
  ];
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const len = track.length;
  return new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, len >>> 24, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...track]).buffer;
}

/** The messages spessasynth_lib's Sequencer posts (sequencer id 0). */
const seq = (p, type, data) => send(p, { type: "sequencerSpecific", channelNumber: -1, data: { type, data, id: 0 } });

async function loadedSequencer() {
  const p = await createProcessor(1);
  send(p, { type: "requestNewSequencer", channelNumber: -1, data: null });
  seq(p, "setSkipToFirstNote", false); // what MidiCanvas's AudioEngine sets
  seq(p, "loadNewSongList", [{ binary: midiFile(), fileName: "test.mid" }]);
  seq(p, "pause");
  render(p, 10);
  assert.equal(controller(p, 0, 7), 100, "CC7 should still be at its default");
  return p;
}

test("paused seek, then play: resumes at the requested time, not at the next event", async () => {
  const p = await loadedSequencer();
  seq(p, "setTime", 0.5);
  render(p, 5); // stays paused
  seq(p, "play");
  const playedAt = now();
  const firedAt = renderUntil(p, () => controller(p, 0, 7) === 10, 2);
  assert.ok(firedAt !== null, "the CC at 1 s never fired");
  // song time 1 s is 0.5 s after resuming at 0.5 s (events run at the start of a quantum: up to one late)
  const after = firedAt - playedAt;
  assert.ok(
    Math.abs(after - 0.5) <= QUANTUM + 1e-9,
    `the event at 1 s fired ${(after * 1000).toFixed(1)} ms after play() from 0.5 s (expected ~500 ms)`,
  );
});

test("seek while playing lands on the requested time (regression guard)", async () => {
  const p = await loadedSequencer();
  seq(p, "play");
  render(p, 10);
  seq(p, "setTime", 1.5);
  const seekAt = now();
  // the CC at 1 s is applied by the seek itself (state restore); the one at 2 s comes 0.5 s later
  const firedAt = renderUntil(p, () => controller(p, 0, 7) === 20, 2);
  assert.ok(firedAt !== null, "the CC at 2 s never fired");
  const after = firedAt - seekAt;
  assert.ok(Math.abs(after - 0.5) <= QUANTUM + 1e-9, `the event at 2 s fired ${(after * 1000).toFixed(1)} ms after seeking to 1.5 s (expected ~500 ms)`);
});
