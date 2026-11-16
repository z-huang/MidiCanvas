import { AudioEngine, createMidiCanvas, type MidiCanvas, type ThemeInput } from "../src/index";
import { createPlayground } from "./playground";
import { highlightAll } from "./highlight";

// One engine for the whole page, using the locally served soundfont.
const engine = AudioEngine.configureShared({ soundFont: "./soundfonts/GeneralUserGS.sf3" });
const statusEl = document.getElementById("engine-status")!;
engine.on("status", ({ status, message }) => {
  statusEl.textContent = status === "ready" ? "Synth ready" : status === "error" ? `Error: ${message}` : message ?? status;
});

const all: MidiCanvas[] = [];
let currentTheme: ThemeInput = "dark";
const BAR3 = (2 * 4 * 60) / 112; // 2 bars at 112 BPM

// 1 — multi-track MIDI + audio
all.push(
  createMidiCanvas("#demo-2", {
    midi: "./media/band.mid",
    title: "Band demo + stems",
    audio: [
      { src: "./media/vocal-take.wav", name: "Vocal take", offset: BAR3 },
      { src: "./media/room-mic.wav", name: "Room mic", gainDb: -6 },
    ],
    layout: "tracks",
  }),
);

// 2 — combined piano roll
all.push(
  createMidiCanvas("#demo-3", {
    midi: "./media/piano-generated.mid",
    title: "Model sample #042",
    layout: "pianoroll",
    pianoRoll: { height: 360, velocityOpacity: true, legendHoverHighlight: true },
  }),
);

// 3 — tracks + detail (reference screenshot layout)
all.push(
  createMidiCanvas("#demo-4", {
    midi: "./media/band.mid",
    title: "Band demo",
    audio: [{ src: "./media/vocal-take.wav", name: "Vocal take", offset: BAR3 }],
    layout: "tracks+pianoroll",
    tracks: { laneHeight: 58, maxHeight: 300, resizableHeader: true },
  }),
);

// Custom beat grid & colors. Simulated beat-tracker output for a rubato performance:
// the MIDI is at a steady 96 BPM, but the "performed" beats drift (slow start, push in the middle).
// We warp the MIDI timing on the grid only, so it is visibly different from the tempo-map grid.
const beats: number[] = [];
const downbeats: number[] = [];
{
  let t = 0;
  for (let i = 0; i < 12 * 4 + 1; i++) {
    beats.push(+t.toFixed(4));
    if (i % 4 === 0) downbeats.push(+t.toFixed(4));
    t += 0.625 * (1 + 0.12 * Math.sin(i / 6)); // 96 BPM ± 12 %
  }
}
const palettes: Record<string, string | { base: string; light: string }>[] = [
  { "Right hand": "#f2a65a", "Inner voice": "#d9b45f", "Left hand": "#c2675a" },
  { "Right hand": "#9aa3ad", "Inner voice": "#6e7781", "Left hand": "#4c545c" },
  {},
];
const gridDemo = createMidiCanvas("#demo-grid", {
  midi: "./media/piano-generated.mid",
  title: "Model sample #042",
  layout: "tracks+pianoroll",
  beatGrid: { beats, downbeats },
  transport: {
    items: ["play", "stop", "time", "position", "tempo", "spacer", "follow", "fit"],
    position: "top",
    tempoSource: "beats",
  },
  trackColors: palettes[0],
  tracks: { laneHeight: 56 },
  pianoRoll: { height: 260 },
});
all.push(gridDemo);
function segment(id: string, attr: string, fn: (v: string) => void) {
  document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
      fn(b.dataset[attr]!);
    };
  });
}
(document.getElementById("gc-ruler") as HTMLInputElement).onchange = (e) => gridDemo.setShowRuler((e.target as HTMLInputElement).checked);
(document.getElementById("gc-grid") as HTMLInputElement).onchange = (e) => gridDemo.setShowGrid((e.target as HTMLInputElement).checked);
segment("gc-unit", "unit", (v) => gridDemo.updateViews({ timeUnit: v as "beats" | "bars" | "seconds" }));
segment("gc-tempo", "tempo", (v) => (gridDemo.transport!.tempoSource = v as "beats" | "midi"));
segment("gc-detail", "detail", (v) => gridDemo.updateViews({ gridDetail: v as "bar" | "beat" | "sub" }));
segment("gc-palette", "pal", (v) => {
  for (const t of gridDemo.player.tracks) gridDemo.setTrackColor(t.id, undefined); // drop picker overrides
  gridDemo.updateViews({ trackColors: palettes[+v] });
});

// Results grid — many compact players sharing one engine.
const samples = [
  { url: "./media/piano-generated.mid", label: "#042 · ours", tag: "4/4 · 96 BPM", colorBy: "velocity" as const },
  { url: "./media/piano-waltz.mid", label: "#117 · ours", tag: "3/4 · 132 BPM", colorBy: "velocity" as const },
  { url: "./media/piano-generated.mid", label: "#042 · by track", tag: "track colors", colorBy: "track" as const },
  { url: "./media/band.mid", label: "band · baseline", tag: "5 tracks", colorBy: "track" as const },
];
const grid = document.getElementById("results-grid")!;
for (const s of samples) {
  const card = document.createElement("div");
  card.className = "result-card";
  card.innerHTML = `<div class="result-meta"><b>${s.label}</b><span class="pill">${s.tag}</span></div>`;
  const cell = document.createElement("div");
  card.append(cell);
  grid.append(card);
  all.push(
    createMidiCanvas(cell, {
      midi: s.url,
      title: s.label,
      layout: "pianoroll",
      transport: ["play", "time", "spacer", "status"],
      pianoRoll: { height: 150, colorBy: s.colorBy, showLegend: false, keyboardWidth: 36, keyLabels: "none", rulerHeight: 24, noteOutline: false },
    }),
  );
}

// Playground — interactive options explorer. Starts empty: drop files or use the demo MIDI.
type PgSource = File[] | "demo";
let lastSource: PgSource | null = null;
const splitEl = document.getElementById("split-channel") as HTMLInputElement;
const stage = document.getElementById("pg-stage")!;
const hintRO = new ResizeObserver(() => placeHint());
const playground = createPlayground({
  panel: document.getElementById("pg-panel")!,
  host: document.getElementById("demo-play")!,
  code: document.getElementById("pg-code")!,
  theme: () => currentTheme,
  onMount: (mc, prev) => {
    const i = prev ? all.indexOf(prev) : -1;
    if (i >= 0) all.splice(i, 1);
    all.push(mc);
    // follow header drags, layout changes and window resizes
    hintRO.disconnect();
    hintRO.observe(stage);
    stage.querySelectorAll(".mc-ruler-wrap, .mc-empty").forEach((el) => hintRO.observe(el));
    placeHint();
  },
});
// The hint covers the timeline area: right of the track headers / keyboard, below the ruler.
function placeHint() {
  const s = stage.getBoundingClientRect();
  const ruler = [...stage.querySelectorAll<HTMLElement>(".mc-ruler-wrap")].find((el) => el.offsetHeight > 0);
  const area = ruler ?? stage.querySelector<HTMLElement>(".mc-empty, .mc-pr-grid");
  const r = area?.getBoundingClientRect();
  stage.style.setProperty("--pg-hint-left", (r ? r.left - s.left : 0) + "px");
  stage.style.setProperty("--pg-hint-top", (r ? (ruler ? r.bottom : r.top) - s.top : 0) + "px");
}
const loadPlayground = (source: PgSource) => {
  lastSource = source;
  stage.classList.remove("empty");
  document.querySelector(".pg-src .pg-split-slot")!.append(splitEl.parentElement!);
  document.getElementById("pg-src-name")!.textContent =
    source === "demo" ? "band.mid (demo)" : source.map((f) => f.name).join(", ");
  void playground.load(source === "demo" ? [] : source, splitEl.checked);
};

const input = document.getElementById("file-input") as HTMLInputElement;
document.querySelectorAll<HTMLButtonElement>("#playground [data-act]").forEach((b) => {
  b.onclick = () => (b.dataset.act === "demo" ? loadPlayground("demo") : input.click());
});
input.onchange = () => {
  if (input.files?.length) loadPlayground([...input.files]);
  input.value = "";
};
let dragDepth = 0;
stage.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  placeHint();
  stage.classList.add("over");
});
stage.addEventListener("dragover", (e) => e.preventDefault());
stage.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    stage.classList.remove("over");
  }
});
stage.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  stage.classList.remove("over");
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) loadPlayground(files);
});
splitEl.addEventListener("change", () => lastSource && loadPlayground(lastSource));

// Theme switch.
document.querySelectorAll<HTMLButtonElement>("#theme-seg button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#theme-seg button").forEach((x) => x.classList.toggle("on", x === b));
    currentTheme = b.dataset.theme as "dark" | "light";
    document.documentElement.dataset.theme = currentTheme;
    for (const mc of all) mc.setTheme(currentTheme);
  };
});

// Highlight the section link for whatever is currently under the sticky bar.
{
  const links = [...document.querySelectorAll<HTMLAnchorElement>(".toc a")];
  const sections = links.map((a) => document.querySelector<HTMLElement>(a.hash)!);
  const toc = document.querySelector<HTMLElement>(".toc")!;
  let current = -2;
  const update = () => {
    const y = 80;
    let idx = -1;
    sections.forEach((s, i) => { if (s.getBoundingClientRect().top <= y) idx = i; });
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 2) idx = sections.length - 1;
    if (idx === current) return;
    current = idx;
    links.forEach((a, i) => a.classList.toggle("on", i === idx));
    // Keep the active link visible when the nav overflows horizontally (narrow screens).
    const a = links[idx];
    if (a && toc.scrollWidth > toc.clientWidth) {
      toc.scrollTo({ left: a.offsetLeft - toc.offsetLeft - 16, behavior: "smooth" });
    }
  };
  window.addEventListener("scroll", update, { passive: true });
  update();
}

// Widen the playground once it fills most of the screen.
{
  const pg = document.getElementById("playground")!;
  const update = () => {
    // page width without the scrollbar (100vw includes it)
    document.body.style.setProperty("--page-w", document.documentElement.clientWidth + "px");
    document.body.classList.toggle("pg-wide", pg.getBoundingClientRect().top < window.innerHeight * 0.4);
  };
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  update();
}

highlightAll();

// Expose for console tinkering.
Object.assign(window, { midicanvas: { all, engine } });
