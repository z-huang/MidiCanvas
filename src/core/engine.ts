import { Sequencer, WorkletSynthesizer, type SynthConfig } from "spessasynth_lib";
import { Emitter } from "./emitter";
import { loadBinary, type BinarySource, type LoadProgress } from "./audio";
import { LevelTap } from "./meter";

/** Default General MIDI soundfont (GeneralUser GS by S. Christian Collins, via the SpessaSynth repo). */
export const DEFAULT_SOUNDFONT_URL =
  "https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@master/soundfonts/GeneralUserGS.sf3";

/** Options for {@link AudioEngine}. */
export interface EngineOptions {
  /** SF2 / SF3 / DLS soundfont. URL or bytes. Default {@link DEFAULT_SOUNDFONT_URL}. */
  soundFont?: BinarySource;
  /**
   * URL of `spessasynth_processor.min.js` (from `spessasynth_lib/dist`, same version as the npm `spessasynth_lib`).
   * If omitted, a bundled copy is loaded lazily as a blob URL (zero config, +800 kB chunk). The bundled copy carries
   * MidiCanvas's SpessaSynth fixes (vendor/README.md); a processor from npm does not: notes from `notes` can play
   * up to ~100 ms late against audio tracks, and MIDI files start early after a seek while paused.
   */
  workletUrl?: string;
  /** Use an existing AudioContext. */
  audioContext?: AudioContext;
  /** Passed to SpessaSynth's `WorkletSynthesizer`. */
  synthConfig?: Partial<SynthConfig>;
  /** Master output gain (linear). Default 1. */
  masterGain?: number;
  /** Start downloading the soundfont immediately instead of on first play. Default false. */
  preload?: boolean;
  /**
   * iOS: Safari mutes Web Audio while the ringer / silent switch is on, unlike `<audio>` / `<video>`. With this,
   * the first play switches the page's audio session to "playback" (`navigator.audioSession`, or a silent
   * `<audio>` element on older iOS), so the widget is heard like a video player. Default true.
   */
  ignoreSilentSwitch?: boolean;
}

/** 50 ms of silence (8 kHz, 8-bit WAV). */
const SILENT_WAV = "data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA";

/**
 * Must run synchronously inside the user gesture. Switches iOS to the "playback" audio session (ignores the
 * silent switch) and plays a 1-sample buffer, which some mobile browsers need to really start the context.
 */
function unlockMobileAudio(ctx: AudioContext, playbackSession: boolean): void {
  if (playbackSession && typeof navigator !== "undefined") {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) {
      try {
        if (session.type !== "playback") session.type = "playback";
      } catch { /* not allowed: ignore */ }
    } else if (typeof Audio !== "undefined" && /iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0) {
      const el = new Audio(SILENT_WAV);
      el.setAttribute("playsinline", "");
      void el.play().catch(() => {});
    }
  }
  try {
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    src.connect(ctx.destination);
    src.start(0);
  } catch { /* ignore */ }
}

/** Status reported via the `status` event. */
export type EngineStatus = "idle" | "loading" | "ready" | "error";

/** Soundfont download progress, see {@link AudioEngine.soundFontProgress}. */
export interface SoundFontProgress extends LoadProgress {
  /** True once the bytes are in memory (or the download failed). */
  done: boolean;
}

interface EngineEvents {
  status: { status: EngineStatus; message?: string; error?: unknown };
  /** Soundfont download progress (URL sources only). Fires during preload too, before `init()`. */
  soundfont: SoundFontProgress;
}

/** Anything that can "own" the engine (a {@link Player}). */
export interface EngineClient {
  /** Called when another client takes over the engine. Must stop playback. */
  releaseEngine(): void;
  /**
   * Called when the AudioContext's state changes while this client owns the engine (e.g. iOS suspends it when
   * the OS media controls / Dynamic Island pause, a phone call interrupts, or resumes it again).
   */
  contextStateChanged?(state: string): void;
}

/**
 * Owns the AudioContext, the SpessaSynth synthesizer, the soundfont and the sequencer.
 *
 * One engine can serve many {@link Player}s (e.g. 20 examples on a results page);
 * only one player plays at a time — starting one pauses the previous. This keeps a
 * single soundfont in memory. Use {@link AudioEngine.shared} for the global default.
 */
export class AudioEngine extends Emitter<EngineEvents> {
  private static sharedInstance: AudioEngine | null = null;

  /** The global default engine. Call `AudioEngine.configureShared(...)` before first use to customise. */
  static shared(): AudioEngine {
    return (AudioEngine.sharedInstance ??= new AudioEngine());
  }

  /** Configure the global engine (must be called before it initialises). */
  static configureShared(options: EngineOptions): AudioEngine {
    const cur = AudioEngine.sharedInstance;
    if (cur && (cur.status !== "idle" || cur.context)) {
      console.warn("[midicanvas] configureShared() called after the shared engine started; options ignored.");
      return cur;
    }
    AudioEngine.sharedInstance = new AudioEngine(options);
    return AudioEngine.sharedInstance;
  }

  readonly options: EngineOptions;
  status: EngineStatus = "idle";
  context: AudioContext | null = null;
  synth: WorkletSynthesizer | null = null;
  sequencer: Sequencer | null = null;
  /** Node everything is mixed into before the destination. Connect analysers here. */
  output: GainNode | null = null;
  /** Latest soundfont download progress; null before the download starts or for in-memory soundfonts. */
  soundFontProgress: SoundFontProgress | null = null;

  private initPromise: Promise<void> | null = null;
  private owner: EngineClient | null = null;
  private loadedBytes: ArrayBuffer | null = null;
  /** Synth channels asked for with addNewChannel() (they appear in `synth.midiChannels` a round trip later). */
  private channelsRequested = 0;
  private soundFontBytes: Promise<ArrayBuffer> | null = null;

  constructor(options: EngineOptions = {}) {
    super();
    this.options = options;
    if (options.preload) this.prefetchSoundFont();
  }

  /** Begin downloading the soundfont (no AudioContext needed). */
  prefetchSoundFont(): Promise<ArrayBuffer> {
    return (this.soundFontBytes ??= this.downloadSoundFont());
  }

  private async downloadSoundFont(): Promise<ArrayBuffer> {
    const report = (p: SoundFontProgress) => {
      this.soundFontProgress = p;
      this.emit("soundfont", p);
    };
    let last: LoadProgress = { loaded: 0, total: null };
    try {
      return await loadBinary(this.options.soundFont ?? DEFAULT_SOUNDFONT_URL, {
        onProgress: (p) => report({ ...(last = p), done: false }),
      });
    } catch (error) {
      this.soundFontBytes = null; // allow a retry
      throw error;
    } finally {
      if (this.soundFontProgress) report({ ...last, done: true });
    }
  }

  /**
   * Resume a suspended / interrupted context (iOS suspends it when the page goes to the background). Call
   * synchronously from a user gesture, before any `await`; the player does this in `play()` / `previewNote()`.
   */
  unlock(): void {
    const ctx = this.context;
    if (!ctx || ctx.state === "running") return;
    void ctx.resume();
    unlockMobileAudio(ctx, this.options.ignoreSilentSwitch ?? true);
  }

  /**
   * Initialise everything: the AudioContext and the synthesizer with its soundfont. Lazy, safe to call many times.
   * Should be triggered by a user gesture (autoplay policy).
   */
  init(): Promise<void> {
    return (this.initPromise ??= this.doInit().catch((error) => {
      this.initPromise = null;
      this.setStatus("error", String(error?.message ?? error), error);
      throw error;
    }));
  }

  /**
   * Initialise only the AudioContext and `output`: enough to play audio tracks, without loading the synthesizer
   * or downloading the soundfont (players with audio only use this). {@link init} completes the rest later.
   * Safe to call many times; call it from a user gesture.
   */
  initAudio(): Promise<void> {
    if (!this.context) {
      const ctx = this.options.audioContext ?? new AudioContext({ latencyHint: "interactive" });
      this.context = ctx;
      ctx.addEventListener("statechange", () => this.owner?.contextStateChanged?.(ctx.state));
      // resume synchronously within the gesture where possible
      if (ctx.state === "suspended") void ctx.resume();
      unlockMobileAudio(ctx, this.options.ignoreSilentSwitch ?? true);
      this.output = ctx.createGain();
      this.output.gain.value = this.options.masterGain ?? 1;
      this.output.connect(ctx.destination);
    }
    return Promise.resolve();
  }

  /** True once {@link initAudio} (or {@link init}) has created the AudioContext. */
  get audioReady(): boolean {
    return this.context !== null;
  }

  private async doInit(): Promise<void> {
    this.setStatus("loading", "Starting audio…");
    await this.initAudio();
    const ctx = this.context!;
    // AudioWorklet exists only in secure contexts (HTTPS or localhost): over plain HTTP to an IP or hostname it is
    // undefined, which would otherwise surface as "Cannot read properties of undefined (reading 'addModule')".
    if (!ctx.audioWorklet) {
      const insecure = typeof isSecureContext !== "undefined" && !isSecureContext;
      throw new Error(
        insecure
          ? "[midicanvas] MIDI playback needs HTTPS or localhost: this page is served over insecure HTTP, so the browser disables AudioWorklet"
          : "[midicanvas] MIDI playback needs AudioWorklet, which this browser does not provide",
      );
    }
    const url = this.options.workletUrl ?? (await import("./worklet-inline")).getInlineWorkletUrl();
    const sfPromise = this.prefetchSoundFont();
    await ctx.audioWorklet.addModule(url);
    // keep the worklet node: MIDI channel levels arrive on its port (see channelLevel)
    const cfg = this.options.synthConfig;
    const make = cfg?.audioNodeCreators?.worklet ?? ((c, name, o) => new AudioWorkletNode(c, name, o));
    const synth = new WorkletSynthesizer(ctx, {
      ...cfg,
      audioNodeCreators: { ...cfg?.audioNodeCreators, worklet: (c, name, o) => (this.workletNode = make(c, name, o)) },
    });
    synth.connect(this.output!);
    this.setStatus("loading", "Loading soundfont…");
    const sf = await sfPromise;
    await synth.soundBankManager.addSoundBank(sf.slice(0), "main");
    await synth.isReady;
    this.synth = synth;
    this.channelsRequested = 0;
    const seq = new Sequencer(synth, { skipToFirstNoteOn: false });
    seq.loopCount = 0;
    this.sequencer = seq;
    this.setStatus("ready");
  }

  private setStatus(status: EngineStatus, message?: string, error?: unknown) {
    this.status = status;
    this.emit("status", { status, message, error });
  }

  /** Make `client` the active player; the previous owner is told to stop. */
  acquire(client: EngineClient): void {
    if (this.owner && this.owner !== client) {
      const prev = this.owner;
      this.owner = client;
      prev.releaseEngine();
      this.resetChannels();
    }
    this.owner = client;
  }

  /** True if `client` currently owns the engine. */
  isOwner(client: EngineClient): boolean {
    return this.owner === client;
  }

  /** Release ownership (e.g. on player destroy). */
  release(client: EngineClient): void {
    if (this.owner === client) {
      this.sequencer?.pause();
      this.owner = null;
    }
  }

  /** Load MIDI bytes into the sequencer (no-op if already loaded). Resolves once the song is active. */
  async loadMidi(bytes: ArrayBuffer): Promise<void> {
    const maybeSeq = this.sequencer;
    if (!maybeSeq) throw new Error("[midicanvas] engine not initialised");
    const seq: Sequencer = maybeSeq;
    if (this.loadedBytes === bytes) return;
    seq.pause();
    await new Promise<void>((resolve) => {
      const id = `midicanvas-load-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(done, 5000);
      function done() {
        clearTimeout(timer);
        seq.eventHandler.removeEvent("songChange", id);
        resolve();
      }
      seq.eventHandler.addEvent("songChange", id, done);
      seq.loadNewSongList([{ binary: bytes.slice(0) }]);
    });
    seq.pause();
    this.loadedBytes = bytes;
  }

  /**
   * Make sure the synth has at least `count` channels. Channels are created in the worklet: MIDI messages sent after
   * this call may already use them, but their `synth.midiChannels` entries (needed for setSystemParameter) appear only
   * once the worklet confirms. Returns true if all `count` are there already.
   */
  ensureChannels(count: number): boolean {
    const synth = this.synth;
    if (!synth) return false;
    const have = Math.max(synth.midiChannels.length, this.channelsRequested);
    for (let i = have; i < count; i++) synth.addNewChannel();
    this.channelsRequested = Math.max(have, count);
    return synth.midiChannels.length >= count;
  }

  /** Unmute and reset gain/pan on every synth channel. */
  resetChannels(): void {
    const synth = this.synth;
    if (!synth) return;
    for (const ch of synth.midiChannels) {
      ch.setSystemParameter("isMuted", false);
      ch.setSystemParameter("gain", 1);
      ch.setSystemParameter("pan", 0);
    }
  }

  /** Play a single note on the synth (for keyboard previews). */
  previewNote(channel: number, pitch: number, velocity = 100, durationSec = 0.4): void {
    const synth = this.synth;
    if (!synth) return;
    synth.noteOn(channel, pitch, velocity);
    setTimeout(() => synth.noteOff(channel, pitch), durationSec * 1000);
  }

  /** Smoothed "now" on the audio clock, aligned with what is currently audible. */
  now(): number {
    const ctx = this.context;
    if (!ctx) return 0;
    // suspended / interrupted: the clock is frozen, don't extrapolate with wall time
    if (ctx.state !== "running") return ctx.currentTime;
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.contextTime > 0) {
      return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    }
    return ctx.currentTime;
  }

  private masterTap: LevelTap | null = null;
  private workletNode: AudioWorkletNode | null = null;
  /** Latest per-channel peaks from the worklet ([L0, R0, L1, R1, ...]) and when they arrived (Date ms). */
  private channelPeaks: Float32Array | null = null;
  private channelPeaksAt = 0;
  private meterOn = false;

  /**
   * Whether {@link channelLevel} can measure synth channels: the bundled worklet measures them, a custom
   * `workletUrl` (unpatched SpessaSynth) doesn't.
   */
  get canMeterChannels(): boolean {
    return !this.options.workletUrl;
  }

  /**
   * Sample peak (linear) of a synth channel's output, `[left, right]`, over the last ~20 ms: its dry signal after
   * the channel's gain and pan (no reverb / chorus). `[0, 0]` before the synthesizer exists, and for a moment
   * after the first call, which turns measuring on in the worklet.
   */
  channelLevel(channel: number): number[] {
    const node = this.workletNode;
    if (!node || !this.synth || !this.canMeterChannels) return [0, 0];
    if (!this.meterOn) {
      this.meterOn = true;
      node.port.addEventListener("message", (e: MessageEvent) => {
        if (!Array.isArray(e.data)) return;
        for (const m of e.data) {
          if (m?.type !== "midicanvasLevels") continue;
          this.channelPeaks = m.data;
          this.channelPeaksAt = Date.now();
        }
      });
      node.port.postMessage({ type: "midicanvasMeter", channelNumber: -1, data: 0.02 });
    }
    const p = this.channelPeaks;
    // stale (the context stopped rendering): silence rather than a frozen bar
    if (!p || Date.now() - this.channelPeaksAt > 200 || channel * 2 + 1 >= p.length) return [0, 0];
    return [p[channel * 2], p[channel * 2 + 1]];
  }

  /**
   * Sample peak (linear, 1 = 0 dBFS) of each output channel over the last ~20 ms, after the master gain: what is
   * heard, whoever owns the engine. `[0, 0]` before the AudioContext exists. The analysers are created on the first
   * call.
   */
  masterLevel(): number[] {
    if (!this.output) return [0, 0];
    if (this.masterTap?.source !== this.output) this.masterTap = new LevelTap(this.output);
    return this.masterTap.read();
  }

  /** Tear everything down. */
  destroy(): void {
    this.masterTap?.disconnect();
    this.masterTap = null;
    this.workletNode = null;
    this.channelPeaks = null;
    this.meterOn = false;
    this.sequencer?.pause();
    this.synth?.destroy();
    if (!this.options.audioContext) void this.context?.close();
    this.context = null;
    this.output = null;
    this.synth = null;
    this.sequencer = null;
    this.initPromise = null;
    this.loadedBytes = null;
    this.status = "idle";
    if (AudioEngine.sharedInstance === this) AudioEngine.sharedInstance = null;
    this.removeAllListeners();
  }
}
