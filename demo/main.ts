import { createMidiCanvas, type MidiCanvas } from "../src/index";
import { highlightAll } from "./highlight";
import { setupEngine, setupThemeSwitch } from "./shared";

const engine = setupEngine();
const all: MidiCanvas[] = [];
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

// 4 — falling notes (Synthesia style)
all.push(
  createMidiCanvas("#demo-falling", {
    midi: "./media/piano-generated.mid",
    title: "Model sample #042",
    layout: "falling",
    falling: { height: 420, lookahead: 3 },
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
    items: ["play", "stop", "time", "position", "tempo", "spacer", "status", "follow", "fit", "download"],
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

// Theme switch (the choice is shared with the playground page).
const theme = setupThemeSwitch(all);
if (theme !== "dark") for (const mc of all) mc.setTheme(theme);

// Highlight the section link for whatever is currently under the sticky bar.
{
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.toc a[href^="#"]')];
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

highlightAll();

// Expose for console tinkering.
Object.assign(window, { midicanvas: { all, engine } });
