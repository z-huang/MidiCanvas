// Setup shared by the demo pages: one audio engine, the theme switch, and status text.
import { AudioEngine, type MidiCanvas } from "../src/index";

export type DemoTheme = "dark" | "light";

const THEME_KEY = "midicanvas-demo-theme";

/** Theme chosen on any demo page (persisted so it carries across pages). */
export function savedTheme(): DemoTheme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** One engine per page, using the locally served soundfont; mirrors its status into #engine-status. */
export function setupEngine(): AudioEngine {
  const engine = AudioEngine.configureShared({ soundFont: "./soundfonts/GeneralUserGS.sf3" });
  const statusEl = document.getElementById("engine-status");
  engine.on("status", ({ status, message }) => {
    if (!statusEl) return;
    statusEl.dataset.status = status;
    statusEl.textContent = status === "ready" ? "Synth ready" : status === "error" ? `Error: ${message}` : message ?? status;
  });
  return engine;
}

/** Wires the #theme-seg buttons; `all` is read on every switch, so widgets added later are themed too. */
export function setupThemeSwitch(all: MidiCanvas[], onChange?: (t: DemoTheme) => void): DemoTheme {
  const apply = (t: DemoTheme) => {
    document.documentElement.dataset.theme = t;
    document.querySelectorAll<HTMLButtonElement>("#theme-seg button").forEach((x) => x.classList.toggle("on", x.dataset.theme === t));
  };
  const initial = savedTheme();
  apply(initial);
  document.querySelectorAll<HTMLButtonElement>("#theme-seg button").forEach((b) => {
    b.onclick = () => {
      const t = b.dataset.theme as DemoTheme;
      apply(t);
      try {
        localStorage.setItem(THEME_KEY, t);
      } catch {
        /* private mode: theme just won't persist */
      }
      for (const mc of all) mc.setTheme(t);
      onChange?.(t);
    };
  });
  return initial;
}
