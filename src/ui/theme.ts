/** A track color: `base` = clip header / strip, `light` = notes & waveform inside the clip. */
export interface TrackColor {
  base: string;
  light: string;
}

/**
 * Every visual token. Pass a partial object (`theme: { accent: "#f00" }`) to override,
 * or a preset name. All tokens are also exposed as CSS custom properties
 * (`--mc-<kebab-name>`) on the root element, so plain CSS can restyle the DOM parts.
 */
export interface Theme {
  /** Outer background. */
  background: string;
  /** Header column / toolbar background. */
  panel: string;
  /** Lane background (timeline area). */
  lane: string;
  /** Alternate lane background (piano roll black-key rows). */
  laneAlt: string;
  /** Selected header background. */
  selected: string;
  /** Borders / separators. */
  border: string;
  /** Primary text. */
  text: string;
  /** Secondary text. */
  textDim: string;
  /** Buttons, focused things. */
  accent: string;
  /** Bar lines. */
  gridBar: string;
  /** Beat lines. */
  gridBeat: string;
  /** Subdivision lines. */
  gridSub: string;
  /** Playhead line. */
  playhead: string;
  /** Ruler text. */
  rulerText: string;
  /** Piano white key. */
  keyWhite: string;
  /** Piano black key. */
  keyBlack: string;
  /** Pressed key overlay (during playback). */
  keyActive: string;
  /** Muted button "on" color. */
  mute: string;
  /** Solo button "on" color. */
  solo: string;
  /** Font family. */
  font: string;
  /** Base font size in px. */
  fontSize: number;
  /** Corner radius for clips/buttons in px. */
  radius: number;
  /** Clip body darkness: how much of the track color is mixed into `lane` (0-1). */
  clipTint: number;
  /** Opacity applied to muted tracks' content (0-1). */
  mutedOpacity: number;
  /** Track palette (cycled). */
  palette: TrackColor[];
}

/** Default palette, modelled after the reference screenshot. */
export const DEFAULT_PALETTE: TrackColor[] = [
  { base: "#6f8fd0", light: "#a9c1f5" }, // blue
  { base: "#a8735a", light: "#f2b892" }, // orange
  { base: "#76619f", light: "#c7a9f2" }, // purple
  { base: "#5e8c5a", light: "#a6dc92" }, // green
  { base: "#8a7a58", light: "#eedba8" }, // sand
  { base: "#9a4b5f", light: "#f0a3b6" }, // rose
  { base: "#4f8d93", light: "#94dde3" }, // teal
  { base: "#9a8a3c", light: "#ebe08a" }, // olive
  { base: "#7d5b8e", light: "#e2a8f0" }, // magenta
  { base: "#5a7398", light: "#a3c4ee" }, // steel
];

export const darkTheme: Theme = {
  background: "#141414",
  panel: "#1c1c1c",
  lane: "#181818",
  laneAlt: "#1d1d1d",
  selected: "#262626",
  border: "#2a2a2a",
  text: "#e8e8e8",
  textDim: "#8a8a8a",
  accent: "#8fb0ff",
  gridBar: "rgba(255,255,255,0.13)",
  gridBeat: "rgba(255,255,255,0.06)",
  gridSub: "rgba(255,255,255,0.025)",
  playhead: "#f5f5f5",
  rulerText: "#cfcfcf",
  keyWhite: "#e4e2dc",
  keyBlack: "#1a1a1a",
  keyActive: "#8fb0ff",
  mute: "#e0a74a",
  solo: "#6cc3ff",
  font: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
  fontSize: 13,
  radius: 6,
  clipTint: 0.22,
  mutedOpacity: 0.35,
  palette: DEFAULT_PALETTE,
};

export const lightTheme: Theme = {
  ...darkTheme,
  background: "#f4f4f2",
  panel: "#ececea",
  lane: "#fafaf9",
  laneAlt: "#f1f1ef",
  selected: "#e2e2df",
  border: "#dcdcd8",
  text: "#1d1d1d",
  textDim: "#6e6e6e",
  accent: "#3d6be0",
  gridBar: "rgba(0,0,0,0.14)",
  gridBeat: "rgba(0,0,0,0.06)",
  gridSub: "rgba(0,0,0,0.025)",
  playhead: "#1d1d1d",
  rulerText: "#444",
  keyWhite: "#ffffff",
  keyBlack: "#2b2b2b",
  keyActive: "#3d6be0",
  clipTint: 0.16,
  palette: DEFAULT_PALETTE.map((c) => ({ base: c.base, light: c.base })),
};

/** Built-in theme presets. */
export const themes = { dark: darkTheme, light: lightTheme };

export type ThemeInput = keyof typeof themes | (Partial<Theme> & { extends?: keyof typeof themes });

/** Resolve a preset name / partial theme into a full {@link Theme}. */
export function resolveTheme(input?: ThemeInput): Theme {
  if (!input) return darkTheme;
  if (typeof input === "string") return themes[input] ?? darkTheme;
  const base = themes[input.extends ?? "dark"];
  const { extends: _ignored, ...rest } = input;
  return { ...base, ...rest };
}

/** Write theme tokens as CSS custom properties onto an element. */
export function applyThemeVars(el: HTMLElement, theme: Theme): void {
  for (const [k, v] of Object.entries(theme)) {
    if (k === "palette") continue;
    const name = "--mc-" + k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
    el.style.setProperty(name, typeof v === "number" && k !== "clipTint" && k !== "mutedOpacity" ? `${v}px` : String(v));
  }
}

/** Mix two colors (any CSS color the canvas understands as hex/rgb). `t` = amount of `b`. */
export function mix(a: string, b: string, t: number): string {
  const ca = parseColor(a), cb = parseColor(b);
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/** Apply alpha to a hex/rgb color. */
export function alpha(c: string, a: number): string {
  const [r, g, b] = parseColor(c);
  return `rgba(${r},${g},${b},${a})`;
}

const colorCache = new Map<string, [number, number, number]>();
let colorCtx: CanvasRenderingContext2D | null = null;
/** Parse any CSS color to [r,g,b] (uses a 1×1 canvas for named colors etc.). */
export function parseColor(c: string): [number, number, number] {
  const hit = colorCache.get(c);
  if (hit) return hit;
  let out: [number, number, number] = [128, 128, 128];
  const hex = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((x) => x + x).join("");
    out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  } else {
    const rgb = /rgba?\(([^)]+)\)/.exec(c);
    if (rgb) {
      const p = rgb[1].split(/[ ,/]+/).map(parseFloat);
      out = [p[0], p[1], p[2]];
    } else if (typeof document !== "undefined") {
      colorCtx ??= document.createElement("canvas").getContext("2d");
      if (colorCtx) {
        colorCtx.fillStyle = "#808080";
        colorCtx.fillStyle = c;
        return (colorCache.set(c, parseColor(colorCtx.fillStyle)), colorCache.get(c)!);
      }
    }
  }
  colorCache.set(c, out);
  return out;
}

/**
 * Turn a single CSS color into a {@link TrackColor} (lighter variant for notes).
 */
export function toTrackColor(c: string | TrackColor, theme: Theme): TrackColor {
  if (typeof c !== "string") return c;
  const isDark = parseColor(theme.lane).reduce((s, v) => s + v, 0) < 384;
  return { base: c, light: isDark ? mix(c, "#ffffff", 0.45) : c };
}
