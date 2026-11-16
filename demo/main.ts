import { AudioEngine, createMidiCanvas, type LayoutName, type MidiCanvas, type ThemeInput } from "../src/index";

// One engine for the whole page, using the locally served soundfont.
const engine = AudioEngine.configureShared({ soundFont: "./soundfonts/GeneralUserGS.sf3" });
const statusEl = document.getElementById("engine-status")!;
engine.on("status", ({ status, message }) => {
  statusEl.textContent = status === "ready" ? "Synth ready" : status === "error" ? `Error: ${message}` : message ?? status;
});

const all: MidiCanvas[] = [];
const BAR3 = (2 * 4 * 60) / 112; // 2 bars at 112 BPM

// 1 — multi-track MIDI
all.push(createMidiCanvas("#demo-1", { midi: "./media/band.mid", title: "Band demo", layout: "tracks" }));

// 2 — MIDI + audio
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

// 3 — combined piano roll
all.push(
  createMidiCanvas("#demo-3", {
    midi: "./media/piano-generated.mid",
    title: "Model sample #042",
    layout: "pianoroll",
    pianoRoll: { height: 360, velocityOpacity: true, legendHoverHighlight: true },
  }),
);

// 4 — tracks + detail (reference screenshot layout)
all.push(
  createMidiCanvas("#demo-4", {
    midi: "./media/band.mid",
    title: "Band demo",
    audio: [{ src: "./media/vocal-take.wav", name: "Vocal take", offset: BAR3 }],
    layout: "tracks+pianoroll",
    tracks: { laneHeight: 58, maxHeight: 300 },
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

// Playground — drop your own files.
let playground: MidiCanvas | null = null;
let layout: LayoutName = "tracks";
let lastFiles: File[] = [];
const isMidi = (f: File) => /\.(mid|midi|kar|rmi)$/i.test(f.name);

function mountPlayground(files: File[]) {
  lastFiles = files;
  playground?.destroy();
  const idx = all.indexOf(playground!);
  if (idx >= 0) all.splice(idx, 1);
  const midi = files.find(isMidi);
  const audio = files.filter((f) => !isMidi(f)).map((f) => ({ src: f, name: f.name.replace(/\.[^.]+$/, "") }));
  playground = createMidiCanvas("#demo-play", {
    midi: midi ?? (audio.length ? undefined : "./media/band.mid"),
    audio,
    title: midi?.name.replace(/\.[^.]+$/, "") ?? (audio.length ? "Audio" : "Band demo"),
    layout,
    theme: currentTheme,
    parse: { splitBy: (document.getElementById("split-channel") as HTMLInputElement).checked ? "channel" : "auto" },
    tracks: { maxHeight: 420 },
  });
  all.push(playground);
}

const drop = document.getElementById("drop")!;
const input = document.getElementById("file-input") as HTMLInputElement;
document.getElementById("browse")!.onclick = () => input.click();
input.onchange = () => input.files?.length && mountPlayground([...input.files]);
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) mountPlayground(files);
});
document.querySelectorAll<HTMLButtonElement>("#layout-seg button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#layout-seg button").forEach((x) => x.classList.toggle("on", x === b));
    layout = b.dataset.layout as LayoutName;
    mountPlayground(lastFiles);
  };
});
document.getElementById("split-channel")!.addEventListener("change", () => mountPlayground(lastFiles));

// Theme switch.
let currentTheme: ThemeInput = "dark";
document.querySelectorAll<HTMLButtonElement>("#theme-seg button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#theme-seg button").forEach((x) => x.classList.toggle("on", x === b));
    currentTheme = b.dataset.theme as "dark" | "light";
    document.documentElement.dataset.theme = currentTheme;
    for (const mc of all) mc.setTheme(currentTheme);
  };
});

mountPlayground([]);

// Expose for console tinkering.
Object.assign(window, { midicanvas: { all, engine } });
