// beginScrub / endScrub: playback is held silent while the playhead is dragged, and resumes where it was dropped.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, flush, installAudioGlobals } from "../support/fake-audio";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

async function playing() {
  const env = setup();
  await env.player.load({ notes: [lane(16)], audio: [{ src: audioBuffer(8) }], progressiveAudio: false });
  await env.player.play();
  await advance(1);
  return env;
}

// Regression: 1e8b32e. Dragging the playhead while playing used to restart the synth and audio on every seek (clicks).
describe("scrub while playing", () => {
  test("holds playback: sound stops, seeks during the drag start nothing", async () => {
    const env = await playing();
    env.player.beginScrub();
    expect(env.ctx.sounding).toEqual([]);
    const sources = env.ctx.sources.length;
    const notes = env.synth.noteOns().length;
    for (const t of [2, 2.5, 3, 3.5]) env.player.seek(t);
    await advance(0.5);
    expect(env.ctx.sources.length).toBe(sources);
    expect(env.synth.noteOns().length).toBe(notes);
    expect(env.player.currentTime).toBe(3.5); // the clock is held too
    expect(env.player.scrubbing).toBe(true);
  });

  test("endScrub resumes at the dropped position", async () => {
    const env = await playing();
    env.player.beginScrub();
    env.player.seek(5);
    env.player.endScrub();
    await flush(1);
    expect(env.player.playing).toBe(true);
    const src = env.ctx.sounding[0];
    expect(src.started!.offset).toBeCloseTo(5, 6);
    await advance(0.5);
    expect(env.player.currentTime).toBeCloseTo(5.5, 3);
  });

  // Regression: ec2f589. The pause emitted by beginScrub must still see `playing` (no play-button flash).
  test("`playing` stays true throughout, including inside the pause event it emits", async () => {
    const env = await playing();
    const ev = record(env.player, "pause", "play", "scrub");
    env.player.beginScrub();
    expect(env.player.playing).toBe(true);
    env.player.endScrub();
    expect(ev.map((e) => [e.event, e.playing])).toEqual([
      ["pause", true],
      ["scrub", true],
      ["play", true],
      ["scrub", true],
    ]);
    expect(ev.map((e) => e.payload).filter(Boolean)).toEqual([{ active: true }, { active: false }]);
  });

  test("pause during the scrub cancels the resume", async () => {
    const env = await playing();
    env.player.beginScrub();
    const ev = record(env.player, "pause");
    env.player.pause();
    expect(ev.map((e) => e.playing)).toEqual([false]);
    env.player.endScrub();
    await flush(1);
    expect(env.player.playing).toBe(false);
  });

  test("nested scrubs: only the outermost end resumes", async () => {
    const env = await playing();
    env.player.beginScrub();
    env.player.beginScrub();
    env.player.endScrub();
    await flush(1);
    expect(env.player.scrubbing).toBe(true);
    expect(env.ctx.sounding).toEqual([]);
    env.player.endScrub();
    await flush(1);
    expect(env.player.scrubbing).toBe(false);
    expect(env.ctx.sounding).toHaveLength(1);
  });

  test("an unbalanced endScrub is ignored", async () => {
    const env = await playing();
    const ev = record(env.player, "scrub");
    env.player.endScrub();
    expect(ev).toEqual([]);
    expect(env.player.playing).toBe(true);
  });
});

describe("scrub while paused", () => {
  test("doesn't start playback at the end", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(4)] });
    env.player.beginScrub();
    env.player.seek(1);
    env.player.endScrub();
    await flush(1);
    expect(env.player.playing).toBe(false);
    expect(env.player.currentTime).toBe(1);
  });

  test("play pressed during the scrub: emits play now, starts at the end of the scrub", async () => {
    const env = setup();
    await env.player.load({ notes: [lane(8)] });
    env.player.beginScrub();
    const ev = record(env.player, "play");
    await env.player.play();
    expect(ev).toHaveLength(1);
    expect(env.player.playing).toBe(true);
    expect(env.calls.init).toBe(0); // nothing started yet
    env.player.seek(2);
    env.player.endScrub();
    await flush(1);
    expect(env.calls.init).toBe(1);
    expect(env.player.currentTime).toBeCloseTo(2, 3);
    await advance(0.5);
    expect(env.player.currentTime).toBeCloseTo(2.5, 3);
  });
});
