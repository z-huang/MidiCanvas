// @vitest-environment happy-dom
// Meter values, exactly: LevelTap's peak per channel, the dB → position mapping (and that a track meter shares the
// fader's scale, so a signal at -6 dB lines up with the fader at -6 dB), and the ballistics in numbers: the bar
// falls 26 dB per second, the hold line waits 1 s, the clip mark lights from 0 dBFS. Positions are compared to
// what the formulas give; the DOM keeps 2 decimals of a percent, hence the 0.006 % tolerance.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { LevelTap } from "../../src/core/meter";
import { LevelMeter, LINEAR_METER_SCALE, type MeterScale } from "../../src/ui/meter";
import { buildTrackHeader, DEFAULT_FADER_RANGE, type FaderRange } from "../../src/ui/trackheader";
import type { Player } from "../../src/core/player";
import { advance, audioBuffer, FakeAudioContext, FakeAudioNode, installAudioGlobals, type FakeAnalyser } from "../support/fake-audio";
import { setup } from "../player/helpers";

let restore: () => void;
let player: Player;
/** What getLevel reports, per track id ("" = master); `reads` counts the calls (one per meter per frame). */
let levels: Record<string, number[]>;
let reads: number;

beforeEach(async () => {
  restore = installAudioGlobals();
  player = setup().player;
  await player.load({ audio: [{ src: audioBuffer(30), name: "Vox" }], progressiveAudio: false });
  levels = {};
  reads = 0;
  player.getLevel = (id?: string) => (reads++, levels[id ?? ""] ?? [0, 0]);
});
afterEach(() => {
  document.body.replaceChildren();
  restore();
});

const FRAME = 0.016; // the fake requestAnimationFrame (installAudioGlobals)
const FALL = 26; // dB per second
const db = (lin: number) => 20 * Math.log10(lin);
const lin = (d: number) => Math.pow(10, d / 20);
const pct = (scale: MeterScale, d: number) => scale(d) * 100;
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.006);

/** The fader scale the header uses: ((dB - min) / (max - min)) ^ curve, clamped; -∞ at or below min. */
function faderScale(r: FaderRange = {}): MeterScale {
  const { min, max, curve } = { ...DEFAULT_FADER_RANGE, ...r };
  return (d) => (d <= min ? 0 : Math.min(1, Math.pow((d - min) / (max - min), curve)));
}

/** Fill (%) of a meter's channel `ch`, from its clip-path, vertical or horizontal. */
function fill(m: LevelMeter, ch = 0): number {
  const cp = m.el.querySelectorAll<HTMLElement>(".mc-meter-fill")[ch].style.clipPath;
  const v = m.el.classList.contains("mc-meter-v") ? cp.match(/inset\(([\d.]+)%/) : cp.match(/inset\(0(?:px)? ([\d.]+)%/);
  return 100 - parseFloat(v![1]);
}
const hold = (m: LevelMeter, ch = 0) => {
  const el = m.el.querySelectorAll<HTMLElement>(".mc-meter-hold")[ch];
  return el.style.opacity === "0" ? 0 : parseFloat(el.style.bottom || el.style.left);
};
const clipped = (m: LevelMeter) => m.el.querySelector(".mc-meter-clip")!.classList.contains("mc-on");

function meter(o: Partial<ConstructorParameters<typeof LevelMeter>[0]> = {}) {
  const m = new LevelMeter({ player, trackId: "audio-0", ...o });
  document.body.append(m.el);
  return m;
}

/** Start playback and let the meter run until it has read the current level once. */
async function playOneFrame() {
  await player.play();
  const before = reads;
  while (reads === before) await advance(FRAME);
}

describe("LevelTap", () => {
  function tap(channels = 2, size = 1024) {
    const ctx = new FakeAudioContext();
    const source = new FakeAudioNode(ctx);
    (source as unknown as { context: unknown }).context = ctx;
    const t = new LevelTap(source as unknown as AudioNode, channels, size);
    const split = ctx.splitters[0];
    // the analyser of each channel, by the splitter output that feeds it
    const byChannel = [...split.outputIndex].sort((a, b) => a[1] - b[1]).map(([a]) => a as FakeAnalyser);
    return { t, ctx, source, split, byChannel };
  }

  test("splitter output c feeds channel c's analyser; each reads its window of `size` samples", () => {
    const { byChannel, split, ctx } = tap(2, 512);
    expect(split.channels).toBe(2);
    expect(byChannel).toHaveLength(2);
    expect(ctx.analysers.map((a) => a.fftSize)).toEqual([512, 512]);
  });

  test("the sample peak per channel: the largest |sample|, negative or positive", () => {
    const { t, byChannel } = tap();
    byChannel[0].samples = Array.from({ length: 1024 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * i * 440) / 48000));
    byChannel[1].samples = [0.1, -0.8, 0.3, 0.79];
    const [l, r] = t.read();
    expect(l).toBeCloseTo(0.5, 4); // a 440 Hz sine over 1024 samples reaches its amplitude to within 1e-4
    expect(r).toBeCloseTo(0.8, 6);
  });

  test("silence reads 0, and over 0 dBFS reads over 1 (no clamping: clipping must show)", () => {
    const { t, byChannel } = tap();
    byChannel[1].samples = [1.5, -1.25];
    expect(t.read()).toEqual([0, 1.5]);
  });

  test("disconnect removes only the tap: the source keeps its other connections", () => {
    const { t, source, split, ctx } = tap();
    const other = new FakeAudioNode(ctx);
    source.connect(other);
    t.disconnect();
    expect(source.outputs).toEqual([other]);
    expect(split.outputs).toHaveLength(0);
  });
});

describe("dB → position", () => {
  test("default linear scale: -60 dB at the bottom, 0 dBFS at 60/66, +6 dB at the top", () => {
    expect(LINEAR_METER_SCALE(-60)).toBe(0);
    expect(LINEAR_METER_SCALE(-90)).toBe(0);
    expect(LINEAR_METER_SCALE(0)).toBeCloseTo(60 / 66, 12);
    expect(LINEAR_METER_SCALE(6)).toBe(1);
    expect(LINEAR_METER_SCALE(12)).toBe(1);
  });

  test("a level shows at the position of its dB value, each channel on its own", async () => {
    const m = meter();
    levels["audio-0"] = [0.5, 0.125];
    await playOneFrame();
    near(fill(m, 0), pct(LINEAR_METER_SCALE, db(0.5))); // -6.02 dB
    near(fill(m, 1), pct(LINEAR_METER_SCALE, db(0.125))); // -18.06 dB
  });

  test("stereo: false shows the louder channel", async () => {
    const m = meter({ stereo: false });
    levels["audio-0"] = [0.25, 0.7];
    await playOneFrame();
    near(fill(m), pct(LINEAR_METER_SCALE, db(0.7)));
  });

  test("below the scale's floor reads empty", async () => {
    const m = meter();
    levels["audio-0"] = [lin(-61), lin(-200)];
    await playOneFrame();
    expect([fill(m, 0), fill(m, 1)]).toEqual([0, 0]);
  });

  test("the colour bands sit at -12 dB (yellow) and 0 dB (red) on the meter's scale", () => {
    const scale = faderScale();
    const bg = meter({ scale }).el.querySelector<HTMLElement>(".mc-meter-fill")!.getAttribute("style")!;
    const stops = [...bg.matchAll(/var\(--mc-meter-(low|mid|high)\) ([\d.]+)%/g)].map((x) => [x[1], +x[2]]);
    expect(stops.map((s) => s[0])).toEqual(["low", "mid", "mid", "high"]);
    expect(stops[0][1]).toBeCloseTo(pct(scale, -12), 6);
    expect(stops[3][1]).toBeCloseTo(pct(scale, 0), 6);
  });

  for (const [name, range] of [
    ["default fader range", undefined],
    ["custom fader range (-80…+12 dB, linear)", { min: -80, max: 12, curve: 1 }],
  ] as const) {
    test(`${name}: a signal at X dB lines up with the fader set to X dB`, async () => {
      for (const meterMode of ["strip", "fader"] as const) {
        document.body.replaceChildren();
        const header = document.createElement("div");
        const refresh = buildTrackHeader(header, player.tracks[0], { player, color: { base: "#123456", light: "#abcdef" }, faderRange: range, meter: meterMode });
        document.body.append(header);
        const el = header.querySelector<HTMLElement>(".mc-meter")!;
        const m = { el } as unknown as LevelMeter;
        for (const x of [-30, -6, 0, 3]) {
          player.setGainDb("audio-0", x);
          refresh(); // what the views do on the player's "mixer" event
          const faderPos = parseFloat(header.querySelector<HTMLElement>(".mc-fader-fill")!.style.width);
          near(parseFloat(header.querySelector<HTMLElement>(".mc-fader")!.style.getPropertyValue("--mc-fader-pos")) * 100, faderPos); // the knob
          levels["audio-0"] = [lin(x), lin(x)];
          await playOneFrame();
          near(fill(m), faderPos);
          near(fill(m), pct(faderScale(range), x));
          player.pause();
          await advance(5); // the bars fall back to the floor before the next value
        }
      }
    });
  }
});

describe("ballistics", () => {
  test(`rises at once; after the signal stops it falls exactly ${FALL} dB per second of frames`, async () => {
    const m = meter();
    levels["audio-0"] = [0.5, 0.5];
    await playOneFrame();
    const top = db(0.5);
    near(fill(m), pct(LINEAR_METER_SCALE, top));
    levels["audio-0"] = [0, 0];
    const from = reads;
    await advance(0.4);
    const frames = reads - from;
    expect(frames).toBe(Math.round(0.4 / FRAME));
    near(fill(m), pct(LINEAR_METER_SCALE, top - FALL * FRAME * frames)); // -6.02 → -16.42 dB
  });

  test("a new louder peak lifts the bar at once, even while it is falling", async () => {
    const m = meter();
    levels["audio-0"] = [0.25, 0.25];
    await playOneFrame();
    levels["audio-0"] = [0, 0];
    await advance(0.2);
    levels["audio-0"] = [0.9, 0.9];
    await advance(FRAME);
    near(fill(m), pct(LINEAR_METER_SCALE, db(0.9)));
  });

  test("a quieter signal than the falling bar doesn't stop the fall", async () => {
    const m = meter();
    levels["audio-0"] = [1, 1];
    await playOneFrame();
    levels["audio-0"] = [lin(-40), lin(-40)];
    const from = reads;
    await advance(0.5);
    near(fill(m), pct(LINEAR_METER_SCALE, 0 - FALL * FRAME * (reads - from)));
  });

  test("the hold line stays at the peak for 1 s, then falls at the same rate", async () => {
    const m = meter();
    levels["audio-0"] = [0.5, 0.5];
    await playOneFrame();
    const top = pct(LINEAR_METER_SCALE, db(0.5));
    levels["audio-0"] = [0, 0];
    // frames are 16 ms apart: up to 62 of them (992 ms) the hold line hasn't moved
    while (reads < 1 + 62) await advance(FRAME);
    near(hold(m), top);
    // from the 63rd (1008 ms) it falls 26 dB/s per frame
    while (reads < 1 + 62 + 10) await advance(FRAME);
    near(hold(m), pct(LINEAR_METER_SCALE, db(0.5) - FALL * FRAME * 10));
  });

  test("the clip mark lights from exactly 0 dBFS (1.0), not below", async () => {
    const m = meter();
    levels["audio-0"] = [0.9999, 0.9999];
    await playOneFrame();
    expect(clipped(m)).toBe(false);
    levels["audio-0"] = [0.5, 1];
    await advance(FRAME);
    expect(clipped(m)).toBe(true);
  });

  test("the clip mark stays lit 2 s after the last clipping sample, then goes out", async () => {
    const m = meter();
    levels["audio-0"] = [1.2, 0.2];
    await playOneFrame();
    levels["audio-0"] = [0.2, 0.2];
    await advance(1.98);
    expect(clipped(m)).toBe(true);
    await advance(0.05);
    expect(clipped(m)).toBe(false);
  });
});
