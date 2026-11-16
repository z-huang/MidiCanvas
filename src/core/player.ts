import { AudioEngine, type EngineClient, type EngineStatus } from "./engine";
import { Emitter } from "./emitter";
import { decodeAudio, loadBinary, Peaks, sourceName, type BinarySource } from "./audio";
import { parseMidi, type MidiSong, type MidiTrackData, type ParseMidiOptions } from "./midi";
import { TempoMap } from "./tempo";
import { exportSong, type ExportFormat, type ExportOptions } from "./export";
import { BeatGrid, type BeatGridInput } from "./beatgrid";
import type { TrackColor } from "../ui/theme";

/** Where a displayed tempo comes from; see {@link Player.bpmAt}. */
export type TempoSource = "auto" | "midi" | "beats";

/** Per-track mixer state. */
export interface MixerState {
  muted: boolean;
  solo: boolean;
  /** Gain in dB (0 = unity). */
  gainDb: number;
  /** -1 (left) … 1 (right). */
  pan: number;
}

/** An audio track (rendered as a waveform). */
export interface AudioTrackData {
  kind: "audio";
  id: string;
  /** Index among audio tracks. */
  index: number;
  name: string;
  /** Subtitle shown under the name. Default "Audio". */
  subtitle: string;
  buffer: AudioBuffer;
  peaks: Peaks;
  /** Start offset on the timeline in seconds. */
  offset: number;
  duration: number;
}

/** Every displayable track. */
export type Track = (MidiTrackData | AudioTrackData) & {
  /** Color override (CSS color or `{ base, light }`). Set via options or {@link Player.setTrackColor}. */
  color?: string | TrackColor;
  /** Arbitrary user data you passed in. */
  meta?: Record<string, unknown>;
};

/** Describes one audio track to load. */
export interface AudioSource {
  /** URL / bytes / File / an already decoded AudioBuffer. */
  src: BinarySource | AudioBuffer;
  name?: string;
  subtitle?: string;
  /** Color override: CSS color or `{ base, light }`. */
  color?: string | TrackColor;
  /** Timeline offset in seconds. Default 0. */
  offset?: number;
  /** Initial gain in dB. */
  gainDb?: number;
  muted?: boolean;
  meta?: Record<string, unknown>;
}

/** What to load into a {@link Player}. */
export interface PlayerSource {
  /** A MIDI file: URL / bytes / File. */
  midi?: BinarySource;
  /** Audio tracks shown under the MIDI tracks. */
  audio?: (AudioSource | BinarySource)[];
  /** Song title override. */
  title?: string;
  /** MIDI → lanes options. */
  parse?: ParseMidiOptions;
  /**
   * Explicit beat / downbeat times (seconds). When given, the ruler, grid, bar.beat display and
   * clip snapping follow these instead of the MIDI tempo map. Change later with {@link Player.setBeatGrid}.
   */
  beatGrid?: BeatGridInput;
  /** Per-track overrides keyed by track id (`"midi-0"`, `"audio-1"`) or by MIDI lane index. */
  trackOverrides?: Record<string | number, Partial<Pick<Track, "name" | "color" | "meta">> & Partial<MixerState>>;
}

/** Options for {@link Player}. */
export interface PlayerOptions {
  /** Engine to use. Default: {@link AudioEngine.shared}. */
  engine?: AudioEngine;
  /** Loop back to start at the end. Default false. */
  loop?: boolean;
  /** Playback speed. Default 1. (Audio tracks are resampled, i.e. pitch shifts.) */
  playbackRate?: number;
}

export interface PlayerEvents {
  /** New content loaded. */
  load: { song: MidiSong | null; tracks: Track[] };
  play: void;
  pause: void;
  /** User seek or programmatic `seek()`. */
  seek: { time: number };
  /** Fired every animation frame while playing. */
  timeupdate: { time: number };
  ended: void;
  /** A track's mixer state changed. */
  mixer: { trackId: string; state: MixerState };
  /** Track appearance (e.g. color) changed. */
  trackchange: { trackId: string };
  /** Beat grid set / cleared. */
  grid: { beatGrid: BeatGrid | null };
  /** Engine status relayed (soundfont loading etc.). */
  status: { status: EngineStatus; message?: string };
  error: { error: unknown };
}

const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

/**
 * Headless player: loads MIDI (+ optional audio), keeps a clock, and drives the shared
 * {@link AudioEngine}. Views subscribe to it. You can use it without any UI.
 */
export class Player extends Emitter<PlayerEvents> implements EngineClient {
  readonly engine: AudioEngine;
  song: MidiSong | null = null;
  tracks: Track[] = [];
  tempoMap: TempoMap = new TempoMap();
  /** User-supplied beat grid (null = use the tempo map). */
  beatGrid: BeatGrid | null = null;
  title = "";
  /** Total length (max of MIDI and audio ends). */
  duration = 0;
  loop: boolean;

  private mixer = new Map<string, MixerState>();
  private _playing = false;
  private _pending = false;
  private position = 0; // paused position or start position of the current run
  private runStartCtx = 0;
  private raf = 0;
  private _rate: number;
  private audioNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode; src?: AudioBufferSourceNode }>();
  private loadToken = 0;
  private offStatus: () => void;

  constructor(options: PlayerOptions = {}) {
    super();
    this.engine = options.engine ?? AudioEngine.shared();
    this.loop = options.loop ?? false;
    this._rate = options.playbackRate ?? 1;
    this.offStatus = this.engine.on("status", (s) => this.emit("status", s));
  }

  /** True while playing (or about to, while the engine loads). */
  get playing(): boolean {
    return this._playing || this._pending;
  }

  /** Current playback position in seconds. */
  get currentTime(): number {
    if (!this._playing) return this.position;
    const t = this.position + (this.engine.now() - this.runStartCtx) * this._rate;
    return Math.max(this.position, Math.min(t, this.duration));
  }

  get playbackRate(): number {
    return this._rate;
  }
  set playbackRate(r: number) {
    const t = this.currentTime;
    this._rate = r;
    if (this._playing) void this.restartAt(t);
  }

  /** Load content. Replaces whatever was loaded. */
  async load(source: PlayerSource): Promise<void> {
    const token = ++this.loadToken;
    this.pause();
    this.position = 0;
    try {
      let song: MidiSong | null = null;
      if (source.midi) {
        const bytes = await loadBinary(source.midi);
        song = parseMidi(bytes, { name: source.title ?? sourceName(source.midi), ...source.parse });
      }
      const audioList = (source.audio ?? []).map((a) => normalizeAudioSource(a));
      const audioTracks = await Promise.all(
        audioList.map(async (a, i): Promise<Track> => {
          const buffer = a.src instanceof AudioBuffer ? a.src : await decodeAudio(await loadBinary(a.src));
          return {
            kind: "audio",
            id: `audio-${i}`,
            index: i,
            name: a.name ?? (sourceName(a.src) || `Audio ${i + 1}`),
            subtitle: a.subtitle ?? "Audio",
            buffer,
            peaks: new Peaks(buffer),
            offset: a.offset ?? 0,
            duration: buffer.duration,
            color: a.color,
            meta: a.meta,
          };
        }),
      );
      if (token !== this.loadToken) return;

      this.disposeAudioNodes();
      this.song = song;
      this.title = source.title ?? song?.name ?? "";
      this.tempoMap = song?.tempoMap ?? new TempoMap();
      this.beatGrid = source.beatGrid ? new BeatGrid(source.beatGrid) : null;
      if (this.beatGrid?.isEmpty) this.beatGrid = null;
      this.tracks = [...(song?.tracks ?? []), ...audioTracks];
      this.mixer.clear();
      for (const t of this.tracks) this.mixer.set(t.id, { muted: false, solo: false, gainDb: 0, pan: 0 });
      audioList.forEach((a, i) => {
        const m = this.mixer.get(`audio-${i}`)!;
        if (a.gainDb !== undefined) m.gainDb = a.gainDb;
        if (a.muted) m.muted = true;
      });
      for (const [key, ov] of Object.entries(source.trackOverrides ?? {})) {
        const t = this.tracks.find((tr) => tr.id === key) ?? (/^\d+$/.test(key) ? this.tracks.filter((tr) => tr.kind === "midi")[+key] : undefined);
        if (!t) continue;
        if (ov.name !== undefined) t.name = ov.name;
        if (ov.color !== undefined) t.color = ov.color;
        if (ov.meta !== undefined) t.meta = ov.meta;
        const m = this.mixer.get(t.id)!;
        for (const k of ["muted", "solo", "gainDb", "pan"] as const) if (ov[k] !== undefined) (m as any)[k] = ov[k];
      }
      this.duration = Math.max(
        song?.duration ?? 0,
        ...audioTracks.map((t) => (t.kind === "audio" ? t.offset + t.duration : 0)),
      );
      this.emit("load", { song, tracks: this.tracks });
    } catch (error) {
      this.emit("error", { error });
      throw error;
    }
  }

  /** Start / resume playback. Initialises the engine on first call (needs a user gesture). */
  async play(): Promise<void> {
    if (this._playing || this._pending) return;
    if (!this.tracks.length) return;
    this._pending = true;
    this.emit("play", undefined);
    try {
      await this.engine.init();
      if (!this._pending) return; // paused while loading
      this.engine.acquire(this);
      const ctx = this.engine.context!;
      if (ctx.state !== "running") await ctx.resume();
      if (this.song) await this.engine.loadMidi(this.song.bytes);
      if (!this._pending) return;
      if (this.position >= this.duration - 0.01) this.position = 0;
      this._pending = false;
      await this.restartAt(this.position);
    } catch (error) {
      this._pending = false;
      this._playing = false;
      this.emit("pause", undefined);
      this.emit("error", { error });
    }
  }

  /** Pause, keeping the position. */
  pause(): void {
    if (!this._playing && !this._pending) return;
    const t = this.currentTime;
    this._pending = false;
    this.stopSources();
    this._playing = false;
    this.position = t;
    cancelAnimationFrame(this.raf);
    this.emit("pause", undefined);
    this.emit("timeupdate", { time: t });
  }

  /** Toggle play/pause. */
  toggle(): Promise<void> | void {
    return this.playing ? this.pause() : this.play();
  }

  /** Pause and rewind to 0. */
  stop(): void {
    this.pause();
    this.seek(0);
  }

  /** Jump to a time in seconds. */
  seek(time: number): void {
    const t = Math.max(0, Math.min(time, this.duration));
    if (this._playing) void this.restartAt(t);
    else this.position = t;
    this.emit("seek", { time: t });
    this.emit("timeupdate", { time: t });
  }

  /** @internal Engine callback: another player took over. */
  releaseEngine(): void {
    if (this._playing || this._pending) this.pause();
  }

  private async restartAt(t: number) {
    const engine = this.engine;
    const seq = engine.sequencer!;
    const ctx = engine.context!;
    this.stopSources();
    this.applyMixer();
    this.position = t;
    if (this.song && t < this.song.duration) {
      seq.playbackRate = this._rate;
      seq.currentTime = t;
      seq.play();
    } else {
      seq.pause();
    }
    this.runStartCtx = ctx.currentTime;
    this.startSources(t);
    this._playing = true;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this._playing) return;
      const now = this.currentTime;
      if (now >= this.duration - 0.001) {
        if (this.loop) {
          void this.restartAt(0);
          this.emit("timeupdate", { time: 0 });
          return;
        }
        this.pause();
        this.position = this.duration;
        this.emit("ended", undefined);
        return;
      }
      this.emit("timeupdate", { time: now });
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private ensureAudioNodes() {
    const ctx = this.engine.context!;
    for (const t of this.tracks) {
      if (t.kind !== "audio" || this.audioNodes.has(t.id)) continue;
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      gain.connect(pan).connect(this.engine.output!);
      this.audioNodes.set(t.id, { gain, pan });
    }
  }

  private startSources(t: number) {
    this.ensureAudioNodes();
    const ctx = this.engine.context!;
    for (const tr of this.tracks) {
      if (tr.kind !== "audio") continue;
      const nodes = this.audioNodes.get(tr.id)!;
      const local = t - tr.offset;
      if (local >= tr.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = tr.buffer;
      src.playbackRate.value = this._rate;
      src.connect(nodes.gain);
      const when = ctx.currentTime + Math.max(0, -local) / this._rate;
      src.start(when, Math.max(0, local));
      nodes.src = src;
    }
  }

  private stopSources() {
    for (const n of this.audioNodes.values()) {
      try {
        n.src?.stop();
      } catch {}
      n.src?.disconnect();
      n.src = undefined;
    }
    if (this.engine.isOwner(this)) this.engine.sequencer?.pause();
  }

  private disposeAudioNodes() {
    this.stopSources();
    for (const n of this.audioNodes.values()) {
      n.gain.disconnect();
      n.pan.disconnect();
    }
    this.audioNodes.clear();
  }

  // ---------------------------------------------------------------- grid

  /** Set (or clear with `null`) explicit beat / downbeat times. Views update immediately. */
  setBeatGrid(input: BeatGridInput | null): void {
    const g = input ? new BeatGrid(input) : null;
    this.beatGrid = g && !g.isEmpty ? g : null;
    this.emit("grid", { beatGrid: this.beatGrid });
  }

  /** Bar / beat (1-based) at `time`, from the beat grid if set, else the tempo map. */
  positionAt(time: number): { bar: number; beat: number } {
    if (this.beatGrid) return this.beatGrid.positionAt(time);
    const p = this.tempoMap.positionAt(time);
    return { bar: p.bar, beat: p.beat };
  }

  /** True when musical (bar) positions are available. */
  get hasBars(): boolean {
    return this.beatGrid ? this.beatGrid.hasBars : !!this.song;
  }

  /** Start of the bar containing `time`. */
  barStart(time: number): number {
    if (this.beatGrid) return this.beatGrid.barStart(time);
    return this.tempoMap.barToTime(this.tempoMap.positionAt(time).bar);
  }

  /** Start of the next bar after the one containing `time`. */
  barEnd(time: number): number {
    if (this.beatGrid) return this.beatGrid.barEnd(time);
    return this.tempoMap.barToTime(this.tempoMap.positionAt(time).bar + 1);
  }

  /**
   * Tempo (BPM) at `time`, or `null` when the chosen source has no data.
   * - `"midi"`: the MIDI tempo map.
   * - `"beats"`: the spacing of the beat grid around `time`.
   * - `"auto"` (default): `"beats"` if a beat grid is set, else `"midi"`.
   */
  bpmAt(time: number, source: TempoSource = "auto"): number | null {
    if (source !== "midi" && this.beatGrid) {
      const bpm = this.beatGrid.bpmAt(time);
      if (Number.isFinite(bpm)) return bpm;
    }
    if (source === "beats" || !this.song) return null;
    return this.tempoMap.bpmAt(time);
  }

  /** Approximate bar length (seconds) at `time`. */
  secondsPerBarAt(time: number): number {
    if (this.beatGrid?.hasBars) {
      const s = this.beatGrid.spacingAt(time, "bar");
      if (Number.isFinite(s)) return s;
    }
    return this.tempoMap.secondsPerBarAt(time);
  }

  // ---------------------------------------------------------------- appearance

  /** Change a track's color at runtime (`undefined` = back to palette/default). */
  setTrackColor(trackId: string, color: string | TrackColor | undefined): void {
    const t = this.tracks.find((tr) => tr.id === trackId);
    if (!t) return;
    t.color = color;
    this.emit("trackchange", { trackId });
  }

  // ---------------------------------------------------------------- mixer

  /** Mixer state of a track. */
  getMixer(trackId: string): MixerState {
    return { ...(this.mixer.get(trackId) ?? { muted: false, solo: false, gainDb: 0, pan: 0 }) };
  }

  /** Update mixer state (partial). */
  setMixer(trackId: string, patch: Partial<MixerState>): void {
    const m = this.mixer.get(trackId);
    if (!m) return;
    Object.assign(m, patch);
    m.pan = Math.max(-1, Math.min(1, m.pan));
    this.applyMixer();
    this.emit("mixer", { trackId, state: { ...m } });
  }

  setMuted(trackId: string, muted: boolean) { this.setMixer(trackId, { muted }); }
  setSolo(trackId: string, solo: boolean) { this.setMixer(trackId, { solo }); }
  setGainDb(trackId: string, gainDb: number) { this.setMixer(trackId, { gainDb }); }
  setPan(trackId: string, pan: number) { this.setMixer(trackId, { pan }); }

  /** Solo exactly one track (or clear solos with `null`). */
  soloOnly(trackId: string | null): void {
    for (const t of this.tracks) {
      const m = this.mixer.get(t.id)!;
      m.solo = t.id === trackId;
      this.emit("mixer", { trackId: t.id, state: { ...m } });
    }
    this.applyMixer();
  }

  /** Whether the track is audible after mute/solo resolution. */
  isAudible(trackId: string): boolean {
    const anySolo = [...this.mixer.values()].some((m) => m.solo);
    const m = this.mixer.get(trackId);
    if (!m) return false;
    return anySolo ? m.solo : !m.muted;
  }

  /**
   * Resolved per-synth-channel mixer state (a channel is muted only if every lane using it is inaudible;
   * gain/pan are averaged over its lanes). Used for playback and offline export.
   */
  channelMix(): Map<number, { muted: boolean; gain: number; pan: number }> {
    const chState = new Map<number, { audible: boolean; gain: number; pan: number; n: number }>();
    for (const t of this.tracks) {
      if (t.kind !== "midi") continue;
      const m = this.mixer.get(t.id)!;
      const audible = this.isAudible(t.id);
      for (const ch of t.channels) {
        const s = chState.get(ch) ?? { audible: false, gain: 0, pan: 0, n: 0 };
        s.audible ||= audible;
        s.gain += dbToGain(m.gainDb);
        s.pan += m.pan;
        s.n++;
        chState.set(ch, s);
      }
    }
    const out = new Map<number, { muted: boolean; gain: number; pan: number }>();
    for (const [ch, s] of chState) out.set(ch, { muted: !s.audible, gain: s.gain / s.n, pan: s.pan / s.n });
    return out;
  }

  /** Linear gain of an audio track after mute/solo resolution. */
  audioGain(trackId: string): number {
    const m = this.mixer.get(trackId);
    return m && this.isAudible(trackId) ? dbToGain(m.gainDb) : 0;
  }

  /** Push mixer state to the synth channels and audio nodes. */
  private applyMixer() {
    const engine = this.engine;
    if (!engine.isOwner(this) || !engine.synth) return;
    const synth = engine.synth;
    for (const [ch, s] of this.channelMix()) {
      while (synth.midiChannels.length <= ch) synth.addNewChannel();
      const c = synth.midiChannels[ch];
      c.setSystemParameter("isMuted", s.muted);
      c.setSystemParameter("gain", s.gain);
      c.setSystemParameter("pan", s.pan);
    }
    for (const t of this.tracks) {
      if (t.kind !== "audio") continue;
      const nodes = this.audioNodes.get(t.id);
      if (!nodes) continue;
      const m = this.mixer.get(t.id)!;
      const ctx = engine.context!;
      nodes.gain.gain.setTargetAtTime(this.audioGain(t.id), ctx.currentTime, 0.01);
      nodes.pan.pan.setTargetAtTime(m.pan, ctx.currentTime, 0.01);
    }
  }

  /** Preview a pitch using the instrument of a MIDI track (engine must be initialised). */
  async previewNote(pitch: number, trackId?: string, velocity = 100): Promise<void> {
    await this.engine.init();
    const ctx = this.engine.context!;
    if (ctx.state !== "running") await ctx.resume();
    const t = this.tracks.find((tr) => tr.id === trackId && tr.kind === "midi") as MidiTrackData | undefined;
    if (t && !this.playing) {
      this.engine.acquire(this);
      if (this.song) await this.engine.loadMidi(this.song.bytes);
      const ch = t.channels[0];
      this.engine.synth!.programChange(ch, t.program);
      this.engine.previewNote(ch, pitch, velocity);
    } else {
      this.engine.previewNote(t?.channels[0] ?? 0, pitch, velocity);
    }
  }

  /** Export as WAV / MP3 / Opus (offline render of MIDI + audio tracks) or the MIDI file. See {@link exportSong}. */
  export(format: ExportFormat, options?: ExportOptions): Promise<Blob> {
    return exportSong(this, format, options);
  }

  /** Stop playback, release the engine and drop listeners. */
  destroy(): void {
    this.pause();
    this.disposeAudioNodes();
    this.engine.release(this);
    this.offStatus();
    this.removeAllListeners();
  }
}

function normalizeAudioSource(a: AudioSource | BinarySource): AudioSource {
  if (typeof a === "object" && a !== null && "src" in a && !(a instanceof Blob)) return a as AudioSource;
  return { src: a as BinarySource };
}
