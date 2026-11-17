import { AudioEngine, Player, createMidiCanvas, type MidiCanvas } from "midicanvas";

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

type Layout = "tracks" | "pianoroll";
interface Config { layout: Layout; theme: "auto" | "dark" | "light"; soundFont: string }
interface State { layout?: Layout }

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "tracks", label: "Tracks" },
  { id: "pianoroll", label: "Piano roll" },
];

const app = document.getElementById("app")!;
const msg = document.getElementById("msg")!;

let config: Config | null = null;
let file: { name: string; bytes: Uint8Array } | null = null;
let mc: MidiCanvas | null = null;
/** One player for the editor: survives layout switches, so position and playback carry over. */
let player: Player | null = null;
/** Layout picked with the toggle in this editor (kept across webview reloads); else the setting. */
let chosenLayout = ((vscode.getState() as State | undefined)?.layout) ?? null;

function vsTheme(): "dark" | "light" {
  const cls = document.body.classList;
  return cls.contains("vscode-light") || cls.contains("vscode-high-contrast-light") ? "light" : "dark";
}
const themeOf = (c: Config) => (c.theme === "auto" ? vsTheme() : c.theme);
const normalizeLayout = (l: string | undefined): Layout => (l === "pianoroll" ? "pianoroll" : "tracks");
const currentLayout = (): Layout => chosenLayout ?? normalizeLayout(config?.layout);

function showError(text: string) {
  msg.textContent = text;
  msg.style.display = "";
  vscode.postMessage({ type: "error", message: text });
}

function getPlayer(c: Config): Player {
  if (!player) {
    AudioEngine.configureShared({ soundFont: c.soundFont, preload: true });
    player = new Player({ mediaSession: false });
    player.on("error", ({ error }) => showError(error instanceof Error ? error.message : String(error)));
  }
  return player;
}

async function loadFile() {
  if (!config || !file) return;
  const p = getPlayer(config);
  try {
    await p.load({ midi: file.bytes.slice().buffer, title: file.name });
    msg.style.display = "none";
  } catch (e) {
    showError(`Cannot parse MIDI: ${(e as Error)?.message ?? e}`);
  }
  if (!mc) build();
  else fit();
}

function layoutSwitch(active: Layout): HTMLElement {
  const wrap = document.createElement("div");
  wrap.style.display = "inline-flex";
  wrap.style.gap = "2px";
  for (const { id, label } of LAYOUTS) {
    const b = document.createElement("button");
    b.className = "mc-btn" + (id === active ? " mc-on" : "");
    b.textContent = label;
    b.title = `Show ${label.toLowerCase()}`;
    b.addEventListener("click", () => setLayout(id));
    wrap.append(b);
  }
  return wrap;
}

function setLayout(layout: Layout) {
  if (layout === currentLayout()) return;
  chosenLayout = layout;
  vscode.setState({ layout } satisfies State);
  build();
}

/** (Re)create the widget around the shared player. */
function build() {
  if (!config || !player) return;
  const layout = currentLayout();
  mc?.destroy();
  app.replaceChildren();
  mc = createMidiCanvas(app, {
    player,
    layout,
    theme: themeOf(config),
    pianoRoll: { velocityOpacity: true, legendHoverHighlight: true },
    transport: {
      position: "top",
      items: ["play", "stop", "time", "position", "tempo", "spacer", "status", "metronome", "follow", "fit", layoutSwitch(layout)],
    },
  });
  mc.root.focus({ preventScroll: true }); // keep keyboard shortcuts working after a switch
  requestAnimationFrame(fit);
}

/** Size the views so the widget fills the whole webview. */
function fit() {
  if (!mc) return;
  document.body.style.background = getComputedStyle(mc.root).backgroundColor;
  const H = window.innerHeight;
  const free = () => H - mc!.root.offsetHeight;
  const bodyH = (sel: string) => (mc!.root.querySelector(sel) as HTMLElement | null)?.offsetHeight ?? 0;
  if (mc.pianoRoll) {
    mc.pianoRoll.update({ height: Math.max(160, bodyH(".mc-pr-body") + free()) });
  } else if (mc.arrangement) {
    mc.arrangement.update({ maxHeight: Math.max(100, bodyH(".mc-arr-body") + free()) });
  }
}

let resizeFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(fit);
});

window.addEventListener("message", (e) => {
  const data = e.data;
  if (data?.type === "config") {
    const prev = config;
    config = data as Config;
    if (!prev) return void loadFile();
    if (!mc) return;
    // A changed layout setting applies unless this editor's toggle overrides it.
    if (!chosenLayout && normalizeLayout(prev.layout) !== normalizeLayout(config.layout)) build();
    else {
      mc.setTheme(themeOf(config));
      fit();
    }
  } else if (data?.type === "file") {
    const bin = atob(data.base64 ?? "");
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.length === 0) return showError(`${data.name} is empty`);
    file = { name: data.name, bytes };
    void loadFile();
  } else if (data?.type === "error") {
    showError(data.message);
  }
});

// Follow VS Code theme switches (the body class changes).
new MutationObserver(() => {
  if (mc && config?.theme === "auto") {
    mc.setTheme(vsTheme());
    fit();
  }
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

vscode.postMessage({ type: "ready" });
