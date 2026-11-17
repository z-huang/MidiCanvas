import { createMidiCanvas, linkHighlight, Player, syncTime, type LayoutName, type MidiCanvas, type MidiCanvasOptions } from "../src/index";
import { GEN_BARS, GEN_BPM, GEN_SECONDS, generate } from "./generate";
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

// 5 — live generation: a toy model streams notes into a player; the widget can be re-created in another
// layout around the same player while it runs.
const genPlayer = new Player({ engine });
const genEl = document.getElementById("demo-gen")!;
let genLayout: LayoutName = "tracks+pianoroll";
let genLengthKnown = false;
const makeGen = () =>
  createMidiCanvas(genEl, {
    player: genPlayer,
    layout: genLayout,
    detailMode: "all",
    theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
    transport: ["play", "stop", "time", "position", "tempo", "spacer", "status", "follow", "fit", "download"],
    tracks: { laneHeight: 44, emptyText: "No instruments yet: press Generate", emptyHeaderText: "" },
    pianoRoll: { height: genLayout === "pianoroll" ? 380 : 260 },
    falling: { height: 420, lookahead: 4 },
  });
// No instruments and no length up front; bpm is optional too (without it rulers show seconds) but this toy
// model writes in bars, so the bar ruler is nicer.
const loadEmptyGen = (title: string) =>
  genPlayer.load({ notes: [], bpm: GEN_BPM, title, minDuration: genLengthKnown ? GEN_SECONDS : undefined });
void loadEmptyGen("Live generation");
let genMc = makeGen();
all.push(genMc);
{
  const btn = document.getElementById("gen-btn") as HTMLButtonElement;
  const status = document.getElementById("gen-status")!;
  const playAlong = document.getElementById("gen-play") as HTMLInputElement;
  const withAudio = document.getElementById("gen-audio") as HTMLInputElement;
  let ctrl: AbortController | null = null;
  segment("gen-len", "len", (v) => (genLengthKnown = v === "1")); // applies to the next Generate
  segment("gen-layout", "layout", (v) => {
    genLayout = v as LayoutName;
    const i = all.indexOf(genMc);
    genMc.destroy(); // the player is ours, so it (and a running generation) survives
    genMc = makeGen();
    all[i] = genMc;
  });
  btn.onclick = async () => {
    if (ctrl) return ctrl.abort();
    const c = (ctrl = new AbortController());
    void engine.init().catch(() => {}); // unlock audio inside the click so "play along" can start later
    const seed = Math.floor(Math.random() * 1e5);
    await loadEmptyGen(`Sample · seed ${seed}`);
    btn.textContent = "Stop";
    let started = false;
    let notes = 0;
    const t0 = performance.now();
    await generate(genPlayer, {
      seed,
      speed: () => 5, // generate 5× faster than realtime
      signal: c.signal,
      audio: withAudio.checked,
      onProgress: (s) => {
        notes = s.notes;
        const bar = Math.min(GEN_BARS, Math.floor((s.step - 1) / 16) + 1);
        const audio = s.audioSeconds ? ` · ${s.audioSeconds.toFixed(1)} s audio` : "";
        status.textContent = `Generating… bar ${bar}/${GEN_BARS} · ${s.notes} notes${audio} · ${Math.round(s.tokPerSec)} tok/s`;
        // start once ~1 bar is buffered, like a streaming audio player
        if (playAlong.checked && !started && s.step >= 16) {
          started = true;
          void genPlayer.play();
        }
      },
    });
    ctrl = null;
    btn.textContent = "Generate";
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    status.textContent = c.signal.aborted ? `Stopped · ${notes} notes kept` : `Done · ${notes} notes in ${secs} s · seed ${seed}`;
  };
}

// Beat grid. Simulated beat-tracker output for a rubato performance:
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
const gridDemo = createMidiCanvas("#demo-grid", {
  midi: "./media/piano-generated.mid",
  title: "Model sample #042",
  layout: "tracks+pianoroll",
  beatGrid: { beats, downbeats },
  transport: {
    items: ["play", "stop", "time", "position", "spacer", "status", "follow", "fit", "download"],
    position: "top",
  },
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
// "Given beats" / "MIDI tempo" switch the shared beat source (ruler, grid, bar.beat, clip edges); "Seconds" only the ruler unit.
segment("gc-unit", "unit", (v) => {
  if (v !== "seconds") gridDemo.setBeatSource(v as "beats" | "midi");
  gridDemo.updateViews({ timeUnit: v === "seconds" ? "seconds" : "auto" });
});
segment("gc-detail", "detail", (v) => gridDemo.updateViews({ gridDetail: v as "bar" | "beat" | "sub" }));

// Tempo & metronome: same performance + beat times. Grid, bar.beat, tempo display and clicks all follow
// the player's beatSource: the given beats or the MIDI tempo map.
const metroDemo = createMidiCanvas("#demo-metro", {
  midi: "./media/piano-generated.mid",
  title: "Model sample #042",
  beatGrid: { beats, downbeats },
  beatSource: "beats",
  metronome: { enabled: true },
  transport: {
    items: ["play", "stop", "time", "position", "tempo", "metronome", "spacer", "status", "fit"],
    position: "top",
  },
  tracks: { laneHeight: 44 },
});
all.push(metroDemo);
segment("mt-source", "source", (v) => metroDemo.setBeatSource(v as "beats" | "midi"));
segment("mt-click", "click", (v) => metroDemo.player.setMetronome({ enabled: v === "on" }));
segment("mt-sub", "sub", (v) => metroDemo.player.setMetronome({ subdivision: +v }));
metroDemo.player.on("metronome", ({ metronome: m }) => {
  // keep the buttons in sync with the transport toggle
  const on = m.enabled ? "on" : "off";
  document.querySelectorAll<HTMLButtonElement>("#mt-click button").forEach((x) => x.classList.toggle("on", x.dataset.click === on));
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

// 9 — A/B compare: two widgets, one viewport (zoom / scroll), linked playheads and legend hover.
{
  const host = document.getElementById("demo-compare")!;
  const opts: MidiCanvasOptions = {
    layout: "pianoroll",
    transport: ["play", "time", "title", "spacer", "follow", "fit"],
    pianoRoll: { height: 170, legendHoverHighlight: true },
  };
  const gen = createMidiCanvas(host, { ...opts, midi: "./media/drums-generated.mid", title: "Generated" });
  const gt = createMidiCanvas(host, { ...opts, midi: "./media/drums-groundtruth.mid", title: "Groundtruth", viewport: gen.viewport });
  syncTime(gen, gt);
  linkHighlight(gen, gt);
  all.push(gen, gt);
}

// Theme switch (the choice is shared with the playground page).
const theme = setupThemeSwitch(all);
if (theme !== "dark") for (const mc of all) mc.setTheme(theme);

// Highlight the sidebar link for the section at the top of the viewport.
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

// Shortcuts dialog: sidebar button, "Shortcuts" links, or the ? key.
{
  const dlg = document.getElementById("shortcuts-dlg") as HTMLDialogElement;
  const open = () => { if (!dlg.open) dlg.showModal(); };
  document.getElementById("shortcuts-btn")!.addEventListener("click", open);
  document.querySelectorAll("[data-open-shortcuts]").forEach((b) => b.addEventListener("click", open));
  dlg.querySelector("[data-close]")!.addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // backdrop
  document.addEventListener("keydown", (e) => {
    if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    dlg.open ? dlg.close() : open();
  });
}

highlightAll();

// Expose for console tinkering.
Object.assign(window, { midicanvas: { all, engine, genPlayer } });
