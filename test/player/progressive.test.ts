// Progressive audio loading from the Player's side: buffering while audio at the playhead is missing, resuming once
// it arrives, and muted / un-soloed tracks not stalling playback. Files are real WAVs served in byte ranges by a fake
// fetch (the loader and the WAV chunk decoder are the real ones).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { advance, audioBuffer, FakeServer, flush, installAudioGlobals, wavBytes } from "../support/fake-audio";
import { record, setup } from "./helpers";

const A = "http://test/a.wav";
const B = "http://test/b.wav";

let restore: () => void;
let server: FakeServer;
beforeEach(() => {
  restore = installAudioGlobals();
  server = new FakeServer().add(A, wavBytes(12)).add(B, wavBytes(12)).install();
});
afterEach(() => restore());

/** Two 12 s stems that start downloading on the first play (preload "metadata"). */
async function stems(o: { mutedB?: boolean } = {}) {
  const env = setup();
  await env.player.load({ audio: [A, { src: B, muted: o.mutedB }], progressiveAudio: { preload: "metadata" } });
  return env;
}

describe("buffering", () => {
  test("load() resolves after the headers: tracks known, still loading, nothing downloaded yet", async () => {
    const env = await stems();
    expect(env.player.tracks.map((t) => [t.id, t.kind === "audio" && t.loading, t.kind === "audio" && t.duration])).toEqual([
      ["audio-0", true, 12],
      ["audio-1", true, 12],
    ]);
    expect(env.player.duration).toBe(12);
    expect(server.requests.every((r) => r.range.startsWith("0-"))).toBe(true); // probes only
  });

  test("play waits (buffering) until audio at the playhead is there, then plays from the start", async () => {
    const env = await stems();
    server.hold(A);
    server.hold(B);
    const ev = record(env.player, "buffering", "play");
    await env.player.play();
    expect(env.player.buffering).toBe(true);
    expect(env.player.playing).toBe(true); // still "playing" for the UI
    expect(env.ctx.played).toEqual([]);
    await advance(1);
    expect(env.player.currentTime).toBe(0); // the clock waits too
    server.release(A);
    server.release(B);
    await flush();
    expect(env.player.buffering).toBe(false);
    expect(ev.map((e) => [e.event, e.payload])).toEqual([["play", undefined], ["buffering", { buffering: true }], ["buffering", { buffering: false }]]);
    // what is loaded is scheduled at its place on the timeline
    const starts = env.ctx.sounding.map((s) => s.started!.offset);
    expect(starts.every((o) => o === 0)).toBe(true);
    await advance(0.5);
    expect(env.player.currentTime).toBeCloseTo(0.5, 3);
  });

  // bc66b2e covered an interruption while playing; while buffering the player isn't `_playing` yet, so the
  // interruption was ignored and playback started once the audio arrived although the OS had paused it.
  test("OS interruption while buffering pauses; the context running again resumes the wait / playback", async () => {
    const env = await stems();
    server.hold(A);
    server.hold(B);
    await env.player.play();
    expect(env.player.buffering).toBe(true);
    const ev = record(env.player, "pause", "play");
    env.ctx.interrupt();
    expect(env.player.playing).toBe(false);
    expect(env.player.buffering).toBe(false);
    server.release(A);
    server.release(B);
    await flush();
    expect(env.player.playing).toBe(false); // audio arriving doesn't start it while interrupted
    expect(env.ctx.played).toEqual([]);
    await env.ctx.resume();
    await flush();
    expect(env.player.playing).toBe(true);
    expect(env.player.buffering).toBe(false);
    expect(ev.map((e) => e.event)).toEqual(["pause", "play"]);
  });

  test("seek while buffering moves the wait to the new position", async () => {
    const env = await stems();
    server.hold(A);
    server.hold(B);
    await env.player.play();
    env.player.seek(9);
    expect(env.player.buffering).toBe(true);
    expect(env.player.currentTime).toBe(9);
    server.release(A);
    server.release(B);
    await flush(20);
    expect(env.player.buffering).toBe(false);
    expect(env.player.currentTime).toBeCloseTo(9, 2);
    await advance(0.5);
    expect(env.player.currentTime).toBeCloseTo(9.5, 2);
  });

  test("pause while buffering stops waiting; audioloaded fires per track once complete", async () => {
    const env = await stems();
    server.hold(A);
    await env.player.play();
    env.player.pause();
    expect(env.player.playing).toBe(false);
    expect(env.player.buffering).toBe(false);
    const ev = record(env.player, "audioloaded");
    server.release(A);
    await flush(30);
    await env.player.audioLoaded();
    expect(ev.map((e) => e.payload)).toEqual(expect.arrayContaining([{ trackId: "audio-0" }, { trackId: "audio-1" }]));
    expect(env.player.tracks.every((t) => t.kind === "audio" && !t.loading)).toBe(true);
    expect(env.player.playing).toBe(false); // loading didn't start playback
  });
});

// Regression: 261d34e. Muted / un-soloed progressive tracks load after the audible ones and must not stall playback.
describe("inaudible tracks don't stall playback", () => {
  test("a muted track still downloading doesn't hold playback", async () => {
    const env = await stems({ mutedB: true });
    server.hold(B);
    await env.player.play();
    await flush();
    expect(env.player.buffering).toBe(false);
    await advance(1);
    expect(env.player.currentTime).toBeCloseTo(1, 3);
  });

  test("an un-soloed track doesn't hold playback either", async () => {
    const env = await stems();
    env.player.setSolo("audio-0", true);
    server.hold(B);
    await env.player.play();
    await flush();
    expect(env.player.buffering).toBe(false);
  });

  test("unmuting a track whose audio isn't there yet makes playback wait for it", async () => {
    const env = await stems({ mutedB: true });
    server.hold(B);
    await env.player.play();
    await flush();
    await advance(0.5);
    env.player.setMuted("audio-1", false);
    await advance(0.05);
    expect(env.player.buffering).toBe(true);
    server.release(B);
    await flush(20);
    expect(env.player.buffering).toBe(false);
  });

  test("audible tracks are requested first", async () => {
    const env = await stems({ mutedB: true });
    const before = server.requests.length;
    server.hold(A);
    server.hold(B);
    await env.player.play();
    const chunkRequests = server.requests.slice(before);
    expect(chunkRequests.length).toBeGreaterThan(0);
    expect(chunkRequests.every((r) => r.url === A)).toBe(true);
  });
});

describe("removeTrack while loading", () => {
  test("removing the track playback waits for resumes playback and stops its download", async () => {
    const env = await stems();
    server.hold(A);
    await env.player.play();
    await flush();
    expect(env.player.buffering).toBe(true); // B is there, A is held
    env.player.removeTrack("audio-0");
    expect(env.player.buffering).toBe(false);
    expect(env.player.tracks.map((t) => t.id)).toEqual(["audio-1"]);
    const requests = server.requests.length;
    server.release(A);
    await flush();
    await env.player.audioLoaded();
    expect(server.requests.slice(requests).every((r) => r.url !== A)).toBe(true);
  });
});

describe("addAudioTrack({ src }) at runtime", () => {
  /** One stem, playing (A only; B is added at runtime). */
  async function playingA() {
    const env = setup();
    await env.player.load({ audio: [A] });
    await env.player.play();
    await flush();
    expect(env.player.buffering).toBe(false);
    return env;
  }

  test("the track is there at once; its audio arrives in chunks, joins playback and never makes it wait", async () => {
    const env = await playingA();
    await advance(1);
    server.hold(B);
    const ev = record(env.player, "tracks", "buffering", "audioloaded", "pause");
    const t = env.player.addAudioTrack({ src: B, name: "Late stem", at: 0 });
    // at once: in the list (first, as asked), loading, no length yet; playback goes on
    expect(env.player.tracks.map((x) => x.name)).toEqual(["Late stem", "a"]);
    expect(ev.map((e) => e.event)).toEqual(["tracks"]);
    expect(t.loading).toBe(true);
    expect(t.duration).toBe(0);
    await advance(1);
    expect(env.player.buffering).toBe(false); // waiting for B's probe doesn't stall playback
    expect(env.player.currentTime).toBeCloseTo(2, 1);
    const played = env.ctx.played.length;
    server.release(B);
    await flush();
    await env.player.audioLoaded();
    await flush();
    expect(t.duration).toBe(12);
    expect(t.loading).toBe(false);
    expect(ev.map((e) => e.event)).toEqual(["tracks", "audioloaded"]);
    // B's pieces were scheduled into the running playback (A's sources weren't restarted)
    const added = env.ctx.played.slice(played);
    expect(added.length).toBeGreaterThan(0);
    expect(env.ctx.played.slice(0, played).every((s) => !s.stopped)).toBe(true);
  });

  test("removed while loading: nothing more is fetched for it", async () => {
    const env = await playingA();
    server.hold(B);
    const t = env.player.addAudioTrack({ src: B });
    env.player.removeTrack(t.id);
    const ev = record(env.player, "audio", "audioloaded", "error");
    server.release(B);
    await flush();
    await env.player.audioLoaded();
    expect(ev).toEqual([]);
    expect(server.requests.filter((r) => r.url === B)).toHaveLength(1); // the probe only
  });

  test("progressive by default, whatever the last load() said; progressiveAudio: false decodes it whole", async () => {
    const env = setup();
    await env.player.load({ audio: [{ src: audioBuffer(1) }], progressiveAudio: false });
    server.hold(B);
    const t = env.player.addAudioTrack({ src: B });
    await flush();
    // the probe: a range request for the header only
    expect(server.requests.filter((r) => r.url === B).map((r) => r.range.startsWith("0-"))).toEqual([true]);
    server.release(B);
    await env.player.audioLoaded();
    expect(t.duration).toBe(12);
    // whole: one plain download, decoded
    const decoded = audioBuffer(3);
    const decode = vi.fn(async () => decoded);
    vi.stubGlobal("OfflineAudioContext", class { decodeAudioData = decode; });
    try {
      const w = env.player.addAudioTrack({ src: A, name: "Whole", progressiveAudio: false });
      await env.player.audioLoaded();
      expect(decode).toHaveBeenCalledTimes(1);
      expect([w.duration, w.loading]).toEqual([3, false]);
    } finally { vi.unstubAllGlobals(); }
  });

  test("an AudioBuffer is ready at once and sounds from the current position", async () => {
    const env = await playingA();
    await advance(1.5);
    const played = env.ctx.played.length;
    const t = env.player.addAudioTrack({ src: audioBuffer(4), name: "Take", offset: 1 });
    expect(t.loading).toBe(false);
    expect(t.duration).toBe(4);
    const src = env.ctx.played.slice(played)[0];
    expect(src.started!.offset).toBeCloseTo(0.5, 2);
  });
});
