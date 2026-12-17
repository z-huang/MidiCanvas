import { AudioEngine, Player, createMidiLane, mix, shortcutKey, type ClipMode, type MidiLane, type ThemeInput } from "midilane";

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

interface Config { theme: "auto" | "dark" | "light"; clipMode: ClipMode; soundFont: string }
/** Per-editor state kept across webview reloads. */
interface State { rollHeight?: number }

const SVG = (body: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const app = document.getElementById("app")!;
const msg = document.getElementById("msg")!;

let config: Config | null = null;
let file: { name: string; bytes: Uint8Array } | null = null;
let ml: MidiLane | null = null;
let player: Player | null = null;
let state: State = (vscode.getState() as State | undefined) ?? {};

function vsTheme(): "dark" | "light" {
  const cls = document.body.classList;
  return cls.contains("vscode-light") || cls.contains("vscode-high-contrast-light") ? "light" : "dark";
}
/** VS Code's own color variable (injected on <html>), or "" when absent. */
const vsColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--vscode-${name}`).trim();

/**
 * "auto": the preset matching VS Code's theme kind, with the editor background for every surface (outer area,
 * transport / ruler / track headers, lanes) so the widget blends into the editor. An explicit "dark"/"light" setting uses the plain preset.
 */
function themeOf(c: Config): ThemeInput {
  if (c.theme !== "auto") return c.theme;
  const kind = vsTheme();
  const bg = vsColor("editor-background");
  if (!bg) return kind;
  const fg = vsColor("editor-foreground") || (kind === "dark" ? "#ffffff" : "#000000");
  return {
    extends: kind,
    background: bg,
    panel: bg,
    lane: bg,
    laneAlt: mix(bg, fg, 0.035),
    selected: mix(bg, fg, 0.08),
    border: vsColor("editorGroup-border") || vsColor("panel-border") || mix(bg, fg, 0.12),
  };
}
const CLIP_MODES: ClipMode[] = ["segments", "single", "full", "none"];
const clipModeOf = (c: Config): ClipMode => (CLIP_MODES.includes(c.clipMode) ? c.clipMode : "none");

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
  if (!ml) build();
  else fit();
}

/** Fitted to the whole song (as opposed to zoomed in). */
const isFull = () => !!ml && Number.isFinite(ml.viewport.revealEnd);

/** Full ⇄ comfortable zoom (button at the top right and the Z key). */
function toggleZoom() {
  if (!ml) return;
  if (isFull()) ml.viewport.zoomComfort(player?.currentTime ?? 0, true);
  else ml.viewport.fit(true, true);
}

/** Comfortable / full zoom as an icon group. */
const ZOOMS: { full: boolean; label: string; icon: string }[] = [
  // magnifier with a plus: zoomed in around the playhead
  { full: false, label: "Zoom in at the playhead (Z)", icon: SVG('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>') },
  // corner brackets: the whole song fits
  { full: true, label: "Whole song (Z)", icon: SVG('<path d="M3 9V5a2 2 0 0 1 2-2h4M21 9V5a2 2 0 0 0-2-2h-4M3 15v4a2 2 0 0 0 2 2h4M21 15v4a2 2 0 0 1-2 2h-4"/>') },
];
const zoomBtn = document.createElement("div");
zoomBtn.className = "ml-seg";
zoomBtn.setAttribute("role", "group");
zoomBtn.setAttribute("aria-label", "Zoom");
const zoomBtns = ZOOMS.map(({ full, label, icon }) => {
  const b = document.createElement("button");
  b.innerHTML = icon;
  b.style.cssText = "display:inline-flex;align-items:center;padding:4px 8px";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("click", () => { if (isFull() !== full) toggleZoom(); });
  zoomBtn.append(b);
  return { b, full };
});
function syncZoomBtn() {
  const full = isFull();
  for (const { b, full: f } of zoomBtns) {
    b.classList.toggle("ml-on", f === full);
    b.setAttribute("aria-pressed", String(f === full));
  }
}
let unsubZoom: (() => void) | null = null;

document.addEventListener("keydown", (e) => {
  // shortcutKey: still "z" with a Chinese IME on or a non-Latin layout
  const k = shortcutKey(e);
  if (k !== "z" && k !== "Z") return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  e.preventDefault();
  toggleZoom();
});

/**
 * Create the widget around the player: track rows on top; clicking a track opens its piano roll below
 * (GarageBand style; E or the close button hides it), resizable by dragging its top edge.
 */
function build() {
  if (!config || !player) return;
  ml?.destroy();
  app.replaceChildren();
  ml = createMidiLane(app, {
    player,
    layout: "tracks+pianoroll",
    buttonTooltips: true,
    detailOpen: "onSelect",
    detailBar: false,
    resizableDetail: true,
    detailAnimationMs: DETAIL_ANIMATION_MS,
    onDetailToggle: () => fitFor(DETAIL_ANIMATION_MS + 50), // the track rows follow the roll as it eases open / closed
    onDetailResize: (height) => {
      state = { ...state, rollHeight: height };
      vscode.setState(state);
      fit();
    },
    theme: themeOf(config),
    // the track sidebar stays open (no drag-to-close, no edge handle) and its corner stays empty (no file name)
    sidebarEdgeHandle: false,
    tracks: { clipMode: clipModeOf(config), meter: "fader", collapsibleHeader: false, corner: null },
    pianoRoll: { velocityOpacity: true, height: state.rollHeight ?? 280 },
    transport: {
      position: "top",
      items: ["play", "stop", "time", "position", "tempo", "spacer", "status", "metronome", "follow", zoomBtn],
    },
  });
  // Fill the webview: the track rows take the room left, the piano roll sits at the bottom.
  // no focus ring: the widget is the whole page and keeps focus for its shortcuts
  Object.assign(ml.root.style, { display: "flex", flexDirection: "column", minHeight: "100vh", boxShadow: "none" });
  const rollSection = ml.pianoRoll?.root.parentElement;
  if (rollSection) rollSection.style.marginTop = "auto";
  unsubZoom?.();
  unsubZoom = ml.viewport.on("change", syncZoomBtn);
  syncZoomBtn();
  ml.root.focus({ preventScroll: true }); // keyboard shortcuts work right away
  requestAnimationFrame(fit);
}

const DETAIL_ANIMATION_MS = 220;
let fitFrame = 0;
/** Re-fit every frame for `ms` (while the piano roll animates). */
function fitFor(ms: number) {
  cancelAnimationFrame(fitFrame);
  const end = performance.now() + ms;
  const loop = () => {
    fit();
    if (performance.now() < end) fitFrame = requestAnimationFrame(loop);
  };
  fitFrame = requestAnimationFrame(loop);
}

/** Size the track rows to the room the transport and the piano roll leave. */
function fit() {
  if (!ml?.arrangement) return;
  document.body.style.background = getComputedStyle(ml.root).backgroundColor;
  const H = window.innerHeight;
  const arrSection = ml.arrangement.root.parentElement!;
  const arrBody = (ml.root.querySelector(".ml-arr-body") as HTMLElement | null)?.offsetHeight ?? 0;
  let others = 2; // root border
  for (const el of ml.root.children) if (el !== arrSection) others += (el as HTMLElement).offsetHeight;
  const arrChrome = arrSection.offsetHeight - arrBody; // ruler row, borders
  ml.arrangement.update({ maxHeight: Math.max(60, H - others - arrChrome) });
  // keep some track rows visible when the roll is dragged up
  ml.options.maxDetailHeight = Math.max(120, H - 260);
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
    if (!ml) return;
    ml.setTheme(themeOf(config));
    if (clipModeOf(prev) !== clipModeOf(config)) ml.arrangement?.update({ clipMode: clipModeOf(config) });
    fit();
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

// Follow VS Code theme switches (the body class and the --vscode-* variables on <html> change).
let themeFrame = 0;
const themeObserver = new MutationObserver(() => {
  cancelAnimationFrame(themeFrame);
  themeFrame = requestAnimationFrame(() => {
    if (ml && config?.theme === "auto") {
      ml.setTheme(themeOf(config));
      fit();
    }
  });
});
themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

vscode.postMessage({ type: "ready" });
