// Fakes for testing Player / AudioEngine without Web Audio (Node has no AudioContext, AudioWorklet or SpessaSynth
// worklet). They model what Player and AudioEngine rely on, and record what they are asked to do:
//
//   FakeAudioContext   clock driven by the (faked) Date: `currentTime` advances with vi.advanceTimersByTime, stops
//                      while the context is suspended / interrupted. state + "statechange", getOutputTimestamp
//                      (with an optional output latency), createGain / createStereoPanner / createBufferSource /
//                      createBuffer. Every node is recorded (`ctx.gains`, `ctx.panners`, `ctx.sources`) with its
//                      connections, AudioParam values / automation, and start(when, offset) / stop() calls.
//   FakeAudioBuffer    the AudioBuffer constructor (installed as a global: Player / AudioStream / ProgressiveAudio
//                      call `new AudioBuffer(...)` and `instanceof AudioBuffer`).
//   FakeSynth          SpessaSynth's WorkletSynthesizer as the main thread sees it: noteOn / noteOff (with
//                      `{ time }`), controllerChange, programChange, stopAll, and `midiChannels` whose entries get
//                      setSystemParameter. addNewChannel() only posts a message: like spessasynth_lib, the new
//                      channel shows up in `midiChannels` a round trip later (a setTimeout(0), so a fake-timer tick).
//                      Everything, channel parameters included, goes to one ordered `log`.
//   FakeSequencer      currentTime / play / pause / playbackRate, recorded in order in `ops`
//                      ("currentTime=1.5", "play", "pause", "rate=2", "load"); loadNewSongList answers "songChange"
//                      in a microtask.
//   createTestEngine   a real AudioEngine on a FakeAudioContext whose init() installs the fake synth + sequencer
//                      instead of loading the worklet and the soundfont (everything else in AudioEngine is real:
//                      initAudio, ownership, ensureChannels, loadMidi, now(), statechange forwarding).
//   installAudioGlobals  fake timers (setTimeout / setInterval / Date), AudioBuffer, window (= globalThis in Node),
//                      requestAnimationFrame (a 16 ms timer). Returns the restore function.
//   FakeServer         a fetch() that serves byte ranges (206 + Content-Range) of registered files, with per-URL gates
//                      so a test decides when each request completes.
import { vi } from "vitest";
import { AudioEngine, type EngineOptions } from "../../src/core/engine";
import type { Sequencer, WorkletSynthesizer } from "spessasynth_lib";

// ------------------------------------------------------------------ Web Audio

export class FakeAudioParam {
  value: number;
  /** Automation calls in order. */
  readonly events: { method: "setTargetAtTime" | "setValueAtTime"; value: number; time: number; timeConstant?: number }[] = [];
  constructor(value: number) {
    this.value = value;
  }
  setTargetAtTime(value: number, time: number, timeConstant: number) {
    this.events.push({ method: "setTargetAtTime", value, time, timeConstant });
    return this;
  }
  setValueAtTime(value: number, time: number) {
    this.events.push({ method: "setValueAtTime", value, time });
    return this;
  }
  /** Where the param ends up: the last automation target, else `value`. */
  get final(): number {
    return this.events.length ? this.events[this.events.length - 1].value : this.value;
  }
}

export class FakeAudioNode {
  outputs: FakeAudioNode[] = [];
  disconnects = 0;
  constructor(readonly context: FakeAudioContext) {}
  /** Which output of this node feeds each destination (`connect(dest, output)`; default 0). */
  readonly outputIndex = new Map<FakeAudioNode, number>();
  connect<T extends FakeAudioNode>(dest: T, output = 0): T {
    this.outputs.push(dest);
    this.outputIndex.set(dest, output);
    return dest;
  }
  /** `disconnect()` removes every connection; `disconnect(dest)` only those to `dest`, as in Web Audio. */
  disconnect(dest?: FakeAudioNode) {
    this.outputs = dest ? this.outputs.filter((o) => o !== dest) : [];
    this.disconnects++;
  }
}

export class FakeGainNode extends FakeAudioNode {
  readonly gain = new FakeAudioParam(1);
}

export class FakeStereoPannerNode extends FakeAudioNode {
  readonly pan = new FakeAudioParam(0);
}

export class FakeChannelSplitter extends FakeAudioNode {
  constructor(context: FakeAudioContext, readonly channels: number) {
    super(context);
  }
}

/** An analyser whose time-domain data is whatever the test puts in `samples`. */
export class FakeAnalyser extends FakeAudioNode {
  fftSize = 2048;
  samples: number[] = [];
  getFloatTimeDomainData(out: Float32Array) {
    out.fill(0);
    out.set(this.samples.slice(0, out.length));
  }
}

export class FakeBufferSource extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  readonly playbackRate = new FakeAudioParam(1);
  /** Arguments of start(), null until started. */
  started: { when: number; offset: number } | null = null;
  stopped = false;
  onended: (() => void) | null = null;
  start(when = 0, offset = 0) {
    if (this.started) throw new Error("InvalidStateError: start() called twice");
    this.started = { when, offset };
  }
  stop() {
    if (!this.started) throw new Error("InvalidStateError: stop() before start()");
    this.stopped = true;
  }
}

export class FakeAudioBuffer {
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  private data: Float32Array[];
  constructor(o: { length: number; numberOfChannels?: number; sampleRate: number }) {
    this.length = o.length;
    this.numberOfChannels = o.numberOfChannels ?? 1;
    this.sampleRate = o.sampleRate;
    this.data = Array.from({ length: this.numberOfChannels }, () => new Float32Array(o.length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(c: number) {
    return this.data[c];
  }
  copyToChannel(src: Float32Array, c: number, start = 0) {
    this.data[c].set(src.subarray(0, Math.max(0, this.length - start)), start);
  }
  copyFromChannel(dst: Float32Array, c: number, start = 0) {
    dst.set(this.data[c].subarray(start, start + dst.length));
  }
}

/** A mono buffer of `seconds` (filled with a constant so waveforms have peaks). */
export function audioBuffer(seconds: number, sampleRate = 8000, channels = 1): AudioBuffer {
  const b = new FakeAudioBuffer({ length: Math.round(seconds * sampleRate), numberOfChannels: channels, sampleRate });
  for (let c = 0; c < channels; c++) b.getChannelData(c).fill(0.5);
  return b as unknown as AudioBuffer;
}

type CtxState = "running" | "suspended" | "interrupted" | "closed";

export class FakeAudioContext {
  readonly sampleRate: number;
  readonly destination: FakeAudioNode;
  /** Seconds the output lags behind `currentTime` (what getOutputTimestamp reports as audible). Default 0. */
  outputLatency = 0;
  readonly gains: FakeGainNode[] = [];
  readonly panners: FakeStereoPannerNode[] = [];
  readonly sources: FakeBufferSource[] = [];
  readonly analysers: FakeAnalyser[] = [];
  readonly splitters: FakeChannelSplitter[] = [];
  resumeCalls = 0;
  private _state: CtxState;
  /** Clock: seconds accumulated while running, plus the running stretch since `runSince` (Date ms). */
  private base = 0;
  private runSince = 0;
  private listeners = new Set<() => void>();

  constructor(o: { state?: CtxState; sampleRate?: number } = {}) {
    this.sampleRate = o.sampleRate ?? 48000;
    this._state = o.state ?? "running";
    this.runSince = Date.now();
    this.destination = new FakeAudioNode(this);
  }

  get state(): CtxState {
    return this._state;
  }

  get currentTime(): number {
    return this.base + (this._state === "running" ? (Date.now() - this.runSince) / 1000 : 0);
  }

  getOutputTimestamp() {
    return { contextTime: Math.max(0, this.currentTime - this.outputLatency), performanceTime: performance.now() };
  }

  createGain() {
    const g = new FakeGainNode(this);
    this.gains.push(g);
    return g;
  }
  createStereoPanner() {
    const p = new FakeStereoPannerNode(this);
    this.panners.push(p);
    return p;
  }
  createChannelSplitter(channels = 6) {
    const s = new FakeChannelSplitter(this, channels);
    this.splitters.push(s);
    return s;
  }
  createAnalyser() {
    const a = new FakeAnalyser(this);
    this.analysers.push(a);
    return a;
  }
  createBufferSource() {
    const s = new FakeBufferSource(this);
    this.sources.push(s);
    return s;
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeAudioBuffer({ length, numberOfChannels: channels, sampleRate });
  }

  /** Sources started into the graph (not the 1-sample unlock blip AudioEngine plays straight into the destination). */
  get played(): FakeBufferSource[] {
    return this.sources.filter((s) => s.started && s.outputs[0] !== this.destination);
  }
  /** Played sources not stopped yet. */
  get sounding(): FakeBufferSource[] {
    return this.played.filter((s) => !s.stopped);
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    this.setState("running");
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.setState("suspended");
    return Promise.resolve();
  }
  /** iOS: the OS took the audio session (phone call, lock-screen pause…). */
  interrupt(): void {
    this.setState("interrupted");
  }
  close(): Promise<void> {
    this.setState("closed");
    return Promise.resolve();
  }

  addEventListener(type: string, fn: () => void) {
    if (type === "statechange") this.listeners.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    if (type === "statechange") this.listeners.delete(fn);
  }

  private setState(s: CtxState) {
    if (s === this._state) return;
    this.base = this.currentTime;
    this.runSince = Date.now();
    this._state = s;
    for (const fn of [...this.listeners]) fn();
  }
}

// ------------------------------------------------------------------ SpessaSynth

export type SynthEvent =
  | { type: "noteOn"; channel: number; pitch: number; velocity: number; time?: number; sentAt: number }
  | { type: "noteOff"; channel: number; pitch: number; time?: number; sentAt: number }
  | { type: "controllerChange"; channel: number; controller: number; value: number }
  | { type: "programChange"; channel: number; program: number }
  | { type: "stopAll"; force: boolean }
  | { type: "addNewChannel" }
  | { type: "param"; channel: number; name: string; value: unknown };

export class FakeChannel {
  readonly params: Record<string, unknown> = { isMuted: false, gain: 1, pan: 0 };
  constructor(
    readonly index: number,
    private readonly log: SynthEvent[],
  ) {}
  setSystemParameter(name: string, value: unknown) {
    this.params[name] = value;
    this.log.push({ type: "param", channel: this.index, name, value });
  }
}

export class FakeSynth {
  readonly log: SynthEvent[] = [];
  readonly midiChannels: FakeChannel[] = [];
  /** `ctx` stamps note events with the context time they were sent at (`sentAt`). */
  constructor(
    channels = 16,
    private readonly ctx?: FakeAudioContext,
  ) {
    for (let i = 0; i < channels; i++) this.midiChannels.push(new FakeChannel(i, this.log));
  }
  /** Posts to the worklet; the channel appears in `midiChannels` when the reply arrives (next timer turn). */
  addNewChannel() {
    this.log.push({ type: "addNewChannel" });
    setTimeout(() => this.midiChannels.push(new FakeChannel(this.midiChannels.length, this.log)), 0);
  }
  noteOn(channel: number, pitch: number, velocity: number, opts?: { time?: number }) {
    this.log.push({ type: "noteOn", channel, pitch, velocity, time: opts?.time, sentAt: this.ctx?.currentTime ?? 0 });
  }
  noteOff(channel: number, pitch: number, opts?: { time?: number }) {
    this.log.push({ type: "noteOff", channel, pitch, time: opts?.time, sentAt: this.ctx?.currentTime ?? 0 });
  }
  controllerChange(channel: number, controller: number, value: number) {
    this.log.push({ type: "controllerChange", channel, controller, value });
  }
  programChange(channel: number, program: number) {
    this.log.push({ type: "programChange", channel, program });
  }
  stopAll(force = false) {
    this.log.push({ type: "stopAll", force });
  }
  connect() {}
  destroy() {}

  noteOns(): Extract<SynthEvent, { type: "noteOn" }>[] {
    return this.log.filter((e): e is Extract<SynthEvent, { type: "noteOn" }> => e.type === "noteOn");
  }
  noteOffs(): Extract<SynthEvent, { type: "noteOff" }>[] {
    return this.log.filter((e): e is Extract<SynthEvent, { type: "noteOff" }> => e.type === "noteOff");
  }
}

export class FakeSequencer {
  /** Calls in order: "currentTime=<t>", "play", "pause", "rate=<r>", "load". */
  readonly ops: string[] = [];
  loaded: ArrayBuffer[] = [];
  loopCount = 0;
  paused = true;
  private _time = 0;
  private _rate = 1;
  private handlers = new Map<string, Map<string, (data: unknown) => void>>();
  readonly eventHandler = {
    addEvent: (event: string, id: string, fn: (data: unknown) => void) => {
      let m = this.handlers.get(event);
      if (!m) this.handlers.set(event, (m = new Map()));
      m.set(id, fn);
    },
    removeEvent: (event: string, id: string) => {
      this.handlers.get(event)?.delete(id);
    },
  };
  get currentTime() {
    return this._time;
  }
  set currentTime(t: number) {
    this.ops.push(`currentTime=${t}`);
    this._time = t;
  }
  get playbackRate() {
    return this._rate;
  }
  set playbackRate(r: number) {
    this.ops.push(`rate=${r}`);
    this._rate = r;
  }
  play() {
    this.ops.push("play");
    this.paused = false;
  }
  pause() {
    this.ops.push("pause");
    this.paused = true;
  }
  loadNewSongList(list: { binary: ArrayBuffer }[]) {
    this.ops.push("load");
    this.loaded.push(list[0].binary);
    queueMicrotask(() => {
      for (const fn of [...(this.handlers.get("songChange")?.values() ?? [])]) fn({});
    });
  }
  /** `ops` since the last "pause" that precedes the last "play" (the calls that started the current run). */
  lastStart(): string[] {
    const i = this.ops.lastIndexOf("play");
    if (i < 0) return [];
    let j = i;
    while (j > 0 && this.ops[j - 1] !== "pause") j--;
    return this.ops.slice(j);
  }
}

// ------------------------------------------------------------------ engine

export interface TestEngine {
  engine: AudioEngine;
  ctx: FakeAudioContext;
  synth: FakeSynth;
  seq: FakeSequencer;
  /** Calls of engine.init() (synth + soundfont) and of initAudio() made by players. */
  calls: { init: number };
  /** With `holdInit`: let the pending init() finish. */
  releaseInit(): void;
}

export interface TestEngineOptions extends Omit<EngineOptions, "audioContext"> {
  /** Initial context state. Default "running". */
  state?: CtxState;
  /** Channels the synth starts with. Default 16 (SpessaSynth's default). */
  channels?: number;
  /** init() waits for releaseInit() (soundfont still loading). Default false. */
  holdInit?: boolean;
  /** Reuse a context (several engines on one context). */
  ctx?: FakeAudioContext;
}

/** A real AudioEngine on a fake context, whose init() installs a FakeSynth / FakeSequencer instead of the worklet. */
export function createTestEngine(o: TestEngineOptions = {}): TestEngine {
  const ctx = o.ctx ?? new FakeAudioContext({ state: o.state });
  const engine = new AudioEngine({ ignoreSilentSwitch: false, ...o, audioContext: ctx as unknown as AudioContext });
  const synth = new FakeSynth(o.channels, ctx);
  const seq = new FakeSequencer();
  const calls = { init: 0 };
  let release: () => void = () => {};
  const gate = o.holdInit ? new Promise<void>((r) => (release = r)) : Promise.resolve();
  let initPromise: Promise<void> | null = null;
  engine.init = () => {
    calls.init++;
    return (initPromise ??= (async () => {
      await engine.initAudio();
      await gate;
      engine.synth = synth as unknown as WorkletSynthesizer;
      engine.sequencer = seq as unknown as Sequencer;
      engine.status = "ready";
    })());
  };
  return { engine, ctx, synth, seq, calls, releaseInit: () => release() };
}

// ------------------------------------------------------------------ globals & time

/**
 * Fake timers (setTimeout / setInterval / Date: the FakeAudioContext clock follows Date), a global AudioBuffer,
 * `window` (Player uses window.setInterval) and requestAnimationFrame as a 16 ms timer. Returns a restore function.
 */
export function installAudioGlobals(): () => void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.stubGlobal("AudioBuffer", FakeAudioBuffer);
  if (typeof window === "undefined") vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
}

/** Advance the clock (timers, Date and so the FakeAudioContext clock) by `seconds`, running timers and promises. */
export async function advance(seconds: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(Math.round(seconds * 1000));
}

const realSetImmediate = (globalThis as unknown as { setImmediate: (fn: () => void) => void }).setImmediate;

/** Let pending promises and real I/O (e.g. Response bodies) settle, without moving the fake clock. */
export async function flush(turns = 10): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await vi.advanceTimersByTimeAsync(0);
    await new Promise<void>((r) => realSetImmediate(r)); // a real event-loop turn (setImmediate is not faked)
  }
}

// ------------------------------------------------------------------ fetch

/** Serves registered files with byte-range support. `hold(url)` makes requests for it wait until `release(url)`. */
export class FakeServer {
  private files = new Map<string, Uint8Array>();
  private held = new Set<string>();
  private waiting = new Map<string, (() => void)[]>();
  /** Requests made: url + range ("a-b" or "" for a plain GET). */
  readonly requests: { url: string; range: string }[] = [];

  add(url: string, bytes: Uint8Array | ArrayBuffer): this {
    this.files.set(url, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }
  hold(url: string) {
    this.held.add(url);
  }
  release(url: string) {
    this.held.delete(url);
    const w = this.waiting.get(url) ?? [];
    this.waiting.delete(url);
    w.forEach((r) => r());
  }
  /** Requests for `url` currently waiting. */
  pending(url: string): number {
    return this.waiting.get(url)?.length ?? 0;
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const range = headers.get("Range") ?? "";
    this.requests.push({ url, range: range.replace("bytes=", "") });
    if (this.held.has(url)) {
      await new Promise<void>((r, reject) => {
        const list = this.waiting.get(url) ?? [];
        list.push(r);
        this.waiting.set(url, list);
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    const file = this.files.get(url);
    if (!file) return new Response(null, { status: 404, statusText: "Not Found" });
    if (init?.method === "HEAD") return new Response(null, { status: 200, headers: { "Content-Length": String(file.length) } });
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (!m) return new Response(file.slice(), { status: 200, headers: { "Content-Length": String(file.length) } });
    const a = Number(m[1]);
    const b = Math.min(file.length - 1, m[2] ? Number(m[2]) : file.length - 1);
    return new Response(file.slice(a, b + 1), { status: 206, headers: { "Content-Range": `bytes ${a}-${b}/${file.length}` } });
  };

  install() {
    vi.stubGlobal("fetch", this.fetch);
    return this;
  }
}

/** A 16-bit PCM WAV file of `seconds` (constant non-zero samples). */
export function wavBytes(seconds: number, sampleRate = 8000, channels = 1): Uint8Array {
  const frames = Math.round(seconds * sampleRate);
  const dataSize = frames * channels * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, dataSize, true);
  for (let i = 0; i < frames * channels; i++) v.setInt16(44 + i * 2, 8000, true);
  return new Uint8Array(buf);
}
