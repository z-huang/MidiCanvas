// @vitest-environment happy-dom
// Media Session (OS media controls): metadata, playback state / position, action handlers, ownership, and Safari's
// silent <audio> "anchor" that makes the OS show the right elapsed time (01c8f72).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MediaSessionClient } from "../../src/core/mediasession";
import { audioBuffer, createTestEngine, installAudioGlobals } from "../support/fake-audio";

type Mod = typeof import("../../src/core/mediasession");

/** navigator.mediaSession as the binding uses it. */
class FakeMediaSession {
  metadata: unknown = null;
  playbackState: "none" | "paused" | "playing" = "none";
  handlers = new Map<string, ((d: MediaSessionActionDetails) => void) | null>();
  positions: (MediaPositionState | undefined)[] = [];
  setActionHandler(action: string, fn: ((d: MediaSessionActionDetails) => void) | null) {
    this.handlers.set(action, fn);
  }
  setPositionState(state?: MediaPositionState) {
    this.positions.push(state);
  }
  act(action: string, details: Partial<MediaSessionActionDetails> = {}) {
    this.handlers.get(action)!({ action: action as MediaSessionAction, ...details });
  }
}

/** The Audio element as the anchor uses it (metadata already loaded). */
class FakeAudioElement {
  static instances: FakeAudioElement[] = [];
  readyState = 1;
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  preload = "";
  constructor(public src: string) {
    FakeAudioElement.instances.push(this);
  }
  setAttribute() {}
  addEventListener() {}
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

let ms: FakeMediaSession;
let restore: () => void;

/** Fresh module (module-level owner / anchor state) under the given user agent. */
async function load(ua = CHROME): Promise<Mod> {
  Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
  vi.resetModules();
  return import("../../src/core/mediasession");
}

beforeEach(() => {
  restore = installAudioGlobals();
  ms = new FakeMediaSession();
  Object.defineProperty(navigator, "mediaSession", { value: ms, configurable: true });
  vi.stubGlobal("MediaMetadata", class {
    constructor(init: MediaMetadataInit) {
      Object.assign(this, init);
    }
  });
  vi.stubGlobal("Audio", FakeAudioElement);
  FakeAudioElement.instances = [];
  document.head.innerHTML = "";
  document.title = "Page";
  // happy-dom has no HTMLLinkElement.sizes (browsers do: a DOMTokenList)
  if (!("sizes" in HTMLLinkElement.prototype)) {
    Object.defineProperty(HTMLLinkElement.prototype, "sizes", {
      configurable: true,
      get(this: HTMLLinkElement) {
        return { value: this.getAttribute("sizes") ?? "" };
      },
    });
  }
});
afterEach(() => {
  restore();
  delete (navigator as { mediaSession?: unknown }).mediaSession;
});

function client(o: Partial<MediaSessionClient> = {}): MediaSessionClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    title: "",
    duration: 100,
    currentTime: 42,
    playing: true,
    playbackRate: 1,
    play: async () => void calls.push("play"),
    pause: () => void calls.push("pause"),
    stop: () => void calls.push("stop"),
    seek: (t: number) => void calls.push(`seek ${t}`),
    calls,
    ...o,
  };
}

describe("MediaSessionBinding", () => {
  test("claim: metadata (song title, page title as artist, page icons as artwork), state and position", async () => {
    const { MediaSessionBinding } = await load();
    document.head.insertAdjacentHTML("beforeend", `
      <link rel="icon" href="/icon.svg" type="image/svg+xml">
      <link rel="icon" href="/fav.png" sizes="32x32" type="image/png">
      <link rel="apple-touch-icon" href="/touch.png">`);
    const p = client({ title: "Song" });
    new MediaSessionBinding(p, () => ({ album: "LP" })).claim();
    const md = ms.metadata as MediaMetadataInit;
    expect(md.title).toBe("Song");
    expect(md.artist).toBe("Page");
    expect(md.album).toBe("LP");
    expect((md.artwork as MediaImage[]).map((a) => new URL(a.src).pathname)).toEqual(["/touch.png", "/fav.png"]);
    expect(ms.playbackState).toBe("playing");
    expect(ms.positions.at(-1)).toEqual({ duration: 100, playbackRate: 1, position: 42 });
    expect([...ms.handlers.keys()].sort()).toEqual(["pause", "play", "previoustrack", "seekbackward", "seekforward", "seekto", "stop"]);
  });

  test("without a song title: the page title, and no duplicate artist", async () => {
    const { MediaSessionBinding } = await load();
    new MediaSessionBinding(client(), () => ({})).claim();
    const md = ms.metadata as MediaMetadataInit;
    expect([md.title, md.artist]).toEqual(["Page", ""]);
  });

  test("the OS buttons drive the player", async () => {
    const { MediaSessionBinding } = await load();
    const p = client();
    new MediaSessionBinding(p, () => ({})).claim();
    ms.act("pause");
    ms.act("play");
    ms.act("stop");
    ms.act("seekto", { seekTime: 7 });
    ms.act("seekbackward");
    ms.act("seekforward", { seekOffset: 5 });
    ms.act("previoustrack");
    expect(p.calls).toEqual(["pause", "play", "stop", "seek 7", "seek 32", "seek 47", "seek 0"]);
  });

  test("position is clamped to [0, duration]; no duration → position state cleared", async () => {
    const { MediaSessionBinding } = await load();
    const p = client({ currentTime: 120 });
    const b = new MediaSessionBinding(p, () => ({}));
    b.claim();
    expect(ms.positions.at(-1)!.position).toBe(100);
    new MediaSessionBinding(client({ duration: 0, playing: false }), () => ({})).claim();
    expect(ms.positions.at(-1)).toBeUndefined();
    expect(ms.playbackState).toBe("paused");
  });

  test("only the last claimer updates the session; release gives it back", async () => {
    const { MediaSessionBinding } = await load();
    const a = new MediaSessionBinding(client({ title: "A" }), () => ({}));
    const b = new MediaSessionBinding(client({ title: "B", playing: false }), () => ({}));
    a.claim();
    b.claim();
    a.update();
    a.updateMetadata();
    a.release();
    expect((ms.metadata as MediaMetadataInit).title).toBe("B");
    expect(ms.playbackState).toBe("paused");
    b.release();
    expect(ms.metadata).toBeNull();
    expect(ms.playbackState).toBe("none");
    expect([...ms.handlers.values()].every((h) => h === null)).toBe(true);
  });
});

// Regression: 01c8f72. Safari only reports elapsed time for a seekable Now Playing source: a silent <audio> anchor
// plays along, kept at the player's position and rate.
describe("Safari anchor", () => {
  test("playing: a song-length silent anchor plays at the player's position and rate", async () => {
    const { MediaSessionBinding } = await load(SAFARI);
    new MediaSessionBinding(client({ currentTime: 42, playbackRate: 1.5 }), () => ({})).claim();
    expect(FakeAudioElement.instances).toHaveLength(1);
    const a = FakeAudioElement.instances[0];
    expect(a.src).toMatch(/^blob:/);
    expect(a.paused).toBe(false);
    expect(a.currentTime).toBe(42);
    expect(a.playbackRate).toBe(1.5);
  });

  test("paused: the anchor pauses exactly at the player's position", async () => {
    const { MediaSessionBinding } = await load(SAFARI);
    const p = client();
    const b = new MediaSessionBinding(p, () => ({}));
    b.claim();
    Object.assign(p, { playing: false, currentTime: 50.5 });
    b.update();
    const a = FakeAudioElement.instances[0];
    expect(a.paused).toBe(true);
    expect(a.currentTime).toBe(50.5);
  });

  test("not on Chrome", async () => {
    const { MediaSessionBinding } = await load(CHROME);
    new MediaSessionBinding(client(), () => ({})).claim();
    expect(FakeAudioElement.instances).toEqual([]);
  });
});

describe("Player integration", () => {
  async function player(mediaSession?: boolean | { title: string }) {
    await load();
    const { Player } = await import("../../src/core/player");
    const env = createTestEngine();
    const p = new Player({ engine: env.engine, mediaSession });
    await p.load({ audio: [{ src: audioBuffer(10) }], title: "Stem", progressiveAudio: false });
    return p;
  }

  test("play claims the controls (title, playing); pause reports the paused position", async () => {
    const p = await player({ title: "Custom" });
    expect(ms.metadata).toBeNull(); // not before playing
    await p.play();
    expect((ms.metadata as MediaMetadataInit).title).toBe("Custom");
    expect(ms.playbackState).toBe("playing");
    await vi.advanceTimersByTimeAsync(2000);
    p.pause();
    expect(ms.playbackState).toBe("paused");
    expect(ms.positions.at(-1)!.position).toBeCloseTo(2, 2);
    p.seek(5);
    expect(ms.positions.at(-1)!.position).toBe(5);
  });

  test("mediaSession: false never claims; setMediaSession(false) releases", async () => {
    const off = await player(false);
    await off.play();
    expect(ms.metadata).toBeNull();
    off.pause();
    const on = await player(true);
    await on.play();
    expect((ms.metadata as MediaMetadataInit).title).toBe("Stem");
    on.setMediaSession(false);
    expect(ms.metadata).toBeNull();
  });
});
