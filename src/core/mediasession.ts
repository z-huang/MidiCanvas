/**
 * Media Session integration: what the OS shows for the page while it plays (iOS lock screen / Dynamic Island /
 * Control Center, Android notification, desktop media keys). Without it, iOS shows the page's domain.
 */

/** Metadata for the OS media controls. See {@link PlayerOptions.mediaSession}. */
export interface MediaSessionInfo {
  /** Main line. Default: the song title ({@link Player.title}), else `document.title`. */
  title?: string;
  /** Second line. Default: `document.title` (when it differs from the title). */
  artist?: string;
  /** Default: none. */
  album?: string;
  /**
   * Cover images (`[{ src, sizes: "512x512", type: "image/png" }]`), shown in the Dynamic Island / lock screen.
   * Default: the page's `<link rel="apple-touch-icon">`, else its non-SVG `<link rel="icon">` (iOS ignores SVG). `[]` = none.
   */
  artwork?: MediaImage[];
}

/** What {@link bindMediaSession} needs from a player (kept structural to avoid an import cycle). */
export interface MediaSessionClient {
  readonly title: string;
  readonly duration: number;
  readonly currentTime: number;
  readonly playing: boolean;
  readonly playbackRate: number;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  seek(time: number): void;
}

const SEEK_STEP = 10;

/** The page's own icons as artwork: apple-touch-icon first, then raster favicons. */
function pageArtwork(): MediaImage[] {
  if (typeof document === "undefined") return [];
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="apple-touch-icon"], link[rel~="icon"]')];
  const isSvg = (l: HTMLLinkElement) => l.type === "image/svg+xml" || /^data:image\/svg|\.svg(\?|#|$)/i.test(l.href);
  const touch = links.filter((l) => l.relList.contains("apple-touch-icon"));
  const icons = links.filter((l) => !l.relList.contains("apple-touch-icon") && !isSvg(l));
  return [...touch, ...icons]
    .filter((l) => l.href)
    .map((l) => ({ src: l.href, ...(l.sizes.value ? { sizes: l.sizes.value } : {}), ...(l.type ? { type: l.type } : {}) }));
}

let owner: MediaSessionClient | null = null;

function session(): MediaSession | null {
  return typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null;
}

function setHandler(ms: MediaSession, action: MediaSessionAction, fn: MediaSessionActionHandler | null) {
  try {
    ms.setActionHandler(action, fn);
  } catch { /* action not supported */ }
}

/**
 * Safari (iOS / macOS) only reports the elapsed time to the OS when the Now Playing source is seekable. A page that
 * plays through Web Audio alone never is, so the Dynamic Island / lock screen ignores `setPositionState`'s position
 * and counts from 0 on every play. A silent `<audio>` element ("anchor") playing alongside becomes the seekable Now
 * Playing source. WebKit reports the anchor's own clock at play / pause transitions, so the anchor is as long as
 * the song and kept at the player's position and rate.
 */
const needsAnchor =
  typeof navigator !== "undefined" &&
  typeof Audio !== "undefined" &&
  /AppleWebKit/.test(navigator.userAgent) &&
  !/(Chrome|Chromium|Edg|Android)\//.test(navigator.userAgent);
/**
 * One silent MP3 frame: MPEG-2.5 Layer III, 8 kHz mono, 8 kbps (72 bytes = 72 ms, i.e. 1 KB per second of song).
 * MP3, not a low-rate WAV: Safari stalls the clock of a 1 kHz WAV while an AudioContext is running.
 */
const SILENT_FRAME = "/+MYxAAAAANIAAAAAExBTUUDAAkIAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const FRAME_SECONDS = 0.072;
let anchor: HTMLAudioElement | null = null;
let anchorLength = 0;
/** Where the anchor should be (applied again once its metadata has loaded). */
let anchorTarget = { time: 0, rate: 1 };

function silentMp3Url(seconds: number): string {
  const frame = Uint8Array.from(atob(SILENT_FRAME), (c) => c.charCodeAt(0));
  const n = Math.ceil(seconds / FRAME_SECONDS);
  const bytes = new Uint8Array(frame.length * n);
  for (let i = 0; i < n; i++) bytes.set(frame, i * frame.length);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
}

function applyAnchorTarget(a: HTMLAudioElement): void {
  if (a.readyState < 1) return; // HAVE_METADATA: seeking before that is ignored
  if (a.playbackRate !== anchorTarget.rate) a.playbackRate = anchorTarget.rate;
  if (Math.abs(a.currentTime - anchorTarget.time) > 0.05) a.currentTime = anchorTarget.time;
}

/**
 * Keep the silent Now Playing anchor (Safari only) at the player's position, playing or paused like the player.
 * Playing must start inside a user gesture (or a Media Session action).
 */
function syncAnchor(playing: boolean, time: number, duration: number, rate: number): void {
  if (!needsAnchor) return;
  anchorTarget = { time: Math.max(0, time), rate: rate > 0 ? rate : 1 };
  if (!playing) {
    if (anchor) {
      anchor.pause();
      applyAnchorTarget(anchor); // a paused anchor is what the OS shows: put it exactly where the player stopped
    }
    return;
  }
  const length = Math.ceil(duration) + 5;
  if (!anchor || anchorLength < length) {
    if (anchor) {
      anchor.pause();
      URL.revokeObjectURL(anchor.src);
    }
    const a = new Audio(silentMp3Url(length));
    a.preload = "auto";
    a.setAttribute("playsinline", "");
    a.addEventListener("loadedmetadata", () => applyAnchorTarget(a));
    anchor = a;
    anchorLength = length;
  }
  applyAnchorTarget(anchor);
  if (anchor.paused) void anchor.play().catch(() => {});
}

const ACTIONS: MediaSessionAction[] = ["play", "pause", "stop", "seekto", "seekbackward", "seekforward", "previoustrack"];

/** Controls one player's media session. Only the player that last started playing owns the OS controls. */
export class MediaSessionBinding {
  constructor(
    private readonly player: MediaSessionClient,
    private info: () => MediaSessionInfo,
  ) {}

  /** Take over the OS controls (call when the player starts). */
  claim(): void {
    const ms = session();
    if (!ms) return;
    if (owner !== this.player) {
      owner = this.player;
      const p = this.player;
      setHandler(ms, "play", () => void p.play());
      setHandler(ms, "pause", () => p.pause());
      setHandler(ms, "stop", () => p.stop());
      setHandler(ms, "seekto", (d) => d.seekTime !== undefined && p.seek(d.seekTime));
      setHandler(ms, "seekbackward", (d) => p.seek(p.currentTime - (d.seekOffset ?? SEEK_STEP)));
      setHandler(ms, "seekforward", (d) => p.seek(p.currentTime + (d.seekOffset ?? SEEK_STEP)));
      setHandler(ms, "previoustrack", () => p.seek(0));
    }
    this.updateMetadata();
    this.update();
  }

  /** Refresh title / artist / artwork (e.g. after a new load). No-op unless this player owns the session. */
  updateMetadata(): void {
    const ms = session();
    if (!ms || owner !== this.player || typeof MediaMetadata === "undefined") return;
    const i = this.info();
    const docTitle = typeof document !== "undefined" ? document.title : "";
    const title = i.title ?? (this.player.title || docTitle);
    const artist = i.artist ?? (docTitle && docTitle !== title ? docTitle : "");
    try {
      ms.metadata = new MediaMetadata({ title, artist, album: i.album ?? "", artwork: i.artwork ?? pageArtwork() });
    } catch { /* ignore */ }
  }

  /** Refresh playback state and position. No-op unless this player owns the session. */
  update(): void {
    const ms = session();
    if (!ms || owner !== this.player) return;
    const p = this.player;
    ms.playbackState = p.playing ? "playing" : "paused";
    if (ms.setPositionState) {
      try {
        if (p.duration > 0 && p.playbackRate > 0) {
          ms.setPositionState({ duration: p.duration, playbackRate: p.playbackRate, position: Math.min(Math.max(0, p.currentTime), p.duration) });
        } else ms.setPositionState();
      } catch { /* ignore */ }
    }
    syncAnchor(p.playing, p.currentTime, p.duration, p.playbackRate);
  }

  /** Give the OS controls back (player destroyed). */
  release(): void {
    const ms = session();
    if (!ms || owner !== this.player) return;
    owner = null;
    syncAnchor(false, 0, 0, 1);
    for (const a of ACTIONS) setHandler(ms, a, null);
    ms.metadata = null;
    ms.playbackState = "none";
  }
}
