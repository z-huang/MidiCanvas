// Playground page: interactive options explorer. Starts empty: drop files or use the demo MIDI.
import type { MidiCanvas } from "../src/index";
import { createPlayground } from "./playground";
import { setupEngine, setupThemeSwitch } from "./shared";

const engine = setupEngine();
const all: MidiCanvas[] = [];
let currentTheme = setupThemeSwitch(all, (t) => (currentTheme = t));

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
  document.getElementById("pg-src")!.hidden = false;
  document.querySelector(".pg-src .pg-split-slot")!.append(splitEl.parentElement!);
  document.getElementById("pg-src-name")!.textContent =
    source === "demo" ? "band.mid (demo)" : source.map((f) => f.name).join(", ");
  void playground.load(source === "demo" ? [] : source, splitEl.checked);
};

const input = document.getElementById("file-input") as HTMLInputElement;
document.querySelectorAll<HTMLButtonElement>(".pg [data-act]").forEach((b) => {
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

// Expose for console tinkering.
Object.assign(window, { midicanvas: { all, engine, playground } });
