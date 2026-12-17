// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";
import { alpha, applyThemeVars, darkTheme, DEFAULT_PALETTE, fontPx, LIGHT_PALETTE, lightTheme, mix, parseColor, resolveTheme, themes, toTrackColor } from "../../src/ui/theme";
import { STYLESHEET } from "../../src/ui/styles";
import { trackColorOf } from "../../src/ui/view";
import type { Track } from "../../src/core/player";

describe("resolveTheme", () => {
  test("default and preset names", () => {
    expect(resolveTheme()).toBe(darkTheme);
    expect(resolveTheme("dark")).toBe(darkTheme);
    expect(resolveTheme("light")).toBe(lightTheme);
    expect(themes).toEqual({ dark: darkTheme, light: lightTheme });
  });

  test("an unknown preset name falls back to dark", () => {
    expect(resolveTheme("neon" as never)).toBe(darkTheme);
  });

  test("partial overrides extend dark by default, or the preset named in `extends`", () => {
    const t = resolveTheme({ accent: "#f00" });
    expect(t.accent).toBe("#f00");
    expect(t.background).toBe(darkTheme.background);
    const l = resolveTheme({ extends: "light", radius: 2 });
    expect(l.background).toBe(lightTheme.background);
    expect(l.radius).toBe(2);
    expect("extends" in l).toBe(false);
    expect(darkTheme.accent).not.toBe("#f00"); // presets are not mutated
  });

  test("the light preset has its own palette: one color per track (strip = notes), same length as the dark one", () => {
    expect(lightTheme.palette).toBe(LIGHT_PALETTE);
    expect(LIGHT_PALETTE).toHaveLength(DEFAULT_PALETTE.length);
    expect(LIGHT_PALETTE.every((c) => c.light === c.base)).toBe(true);
  });

  // Relative luminance (WCAG), for the contrast guards below.
  const lum = (c: string) => {
    const [r, g, b] = parseColor(c).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  test("light palette colors keep >= 3:1 contrast on the light lane (no washed-out tracks)", () => {
    for (const c of LIGHT_PALETTE) expect(contrast(c.base, lightTheme.lane), c.base).toBeGreaterThanOrEqual(3);
  });

  test("the selected header stands out from the panel in both presets (dark used to be nearly invisible)", () => {
    for (const t of [darkTheme, lightTheme]) expect(contrast(t.selected, t.panel)).toBeGreaterThanOrEqual(1.18);
  });
});

describe("applyThemeVars", () => {
  test("writes every token except the palette as --ml-kebab-case, px for sizes", () => {
    const el = document.createElement("div");
    applyThemeVars(el, darkTheme);
    expect(el.style.getPropertyValue("--ml-background")).toBe(darkTheme.background);
    expect(el.style.getPropertyValue("--ml-text-dim")).toBe(darkTheme.textDim);
    expect(el.style.getPropertyValue("--ml-font-size")).toBe("13px");
    expect(el.style.getPropertyValue("--ml-radius")).toBe("6px");
    expect(el.style.getPropertyValue("--ml-clip-tint")).toBe("0.22"); // unitless ratios
    expect(el.style.getPropertyValue("--ml-muted-opacity")).toBe("0.35");
    expect(el.style.getPropertyValue("--ml-palette")).toBe("");
  });

  test("color tokens for hover, control fill, errors and the tooltip are exposed", () => {
    const el = document.createElement("div");
    applyThemeVars(el, lightTheme);
    expect(el.style.getPropertyValue("--ml-hover")).toBe(lightTheme.hover);
    expect(el.style.getPropertyValue("--ml-control")).toBe(lightTheme.control);
    expect(el.style.getPropertyValue("--ml-danger")).toBe(lightTheme.danger);
    expect(el.style.getPropertyValue("--ml-tooltip")).toBe(lightTheme.tooltip);
    expect(el.style.getPropertyValue("--ml-tooltip-text")).toBe(lightTheme.tooltipText);
  });

  test("re-applying another theme replaces the values (runtime theme switch)", () => {
    const el = document.createElement("div");
    applyThemeVars(el, darkTheme);
    applyThemeVars(el, lightTheme);
    expect(el.style.getPropertyValue("--ml-background")).toBe(lightTheme.background);
  });
});

describe("scales", () => {
  test("fontPx: three type steps from fontSize, whole px", () => {
    expect([fontPx(darkTheme, "sm"), fontPx(darkTheme, "md"), fontPx(darkTheme, "lg")]).toEqual([12, 13, 14]);
    expect(fontPx(resolveTheme({ fontSize: 20 }), "sm")).toBe(18);
  });

  test("the stylesheet uses only the radius / type scale and theme colors (no ad-hoc values)", () => {
    // radii: tokens, pills (999px / 50%) or the thin strip / pan mark; never another fixed px value
    const radii = [...STYLESHEET.matchAll(/border-radius:([^;}]+)/g)].map((m) => m[1]);
    for (const r of radii) expect(r, r).toMatch(/var\(--ml-radius|calc\(var\(--ml-radius|^999px$|^50%$|^[12]px$/);
    const sizes = [...STYLESHEET.matchAll(/font-size:([^;}]+)/g)].map((m) => m[1]);
    for (const f of sizes) expect(f, f).toMatch(/^var\(--ml-font-size/);
    expect(STYLESHEET).not.toMatch(/rgba\(127,127,127/);
    expect(STYLESHEET).not.toContain("#ff8a80");
  });
});

describe("color helpers", () => {
  test("parseColor reads #rgb, #rrggbb, #rrggbbaa, rgb() and rgba()", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255]);
    expect(parseColor("#1a2b3c")).toEqual([26, 43, 60]);
    expect(parseColor("#1a2b3c80")).toEqual([26, 43, 60]);
    expect(parseColor(" #ABC ")).toEqual([170, 187, 204]);
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
    expect(parseColor("rgba(10,20,30,0.5)")).toEqual([10, 20, 30]);
    expect(parseColor("rgb(10 20 30 / 50%)")).toEqual([10, 20, 30]);
  });

  test("parseColor falls back to mid gray for what it can't read without a canvas", () => {
    expect(parseColor("not-a-color")).toEqual([128, 128, 128]);
  });

  test("mix blends linearly, t = amount of b", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("rgb(0,0,0)");
    expect(mix("#000000", "#ffffff", 1)).toBe("rgb(255,255,255)");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("rgb(128,128,128)");
    expect(mix("rgb(100,0,0)", "#0000ff", 0.25)).toBe("rgb(75,0,64)");
  });

  test("alpha", () => {
    expect(alpha("#ff8000", 0.5)).toBe("rgba(255,128,0,0.5)");
    expect(alpha("rgb(1,2,3)", 0)).toBe("rgba(1,2,3,0)");
  });

  test("toTrackColor: lighter notes on dark lanes, same color on light lanes, pairs pass through", () => {
    expect(toTrackColor("#000000", darkTheme)).toEqual({ base: "#000000", light: "rgb(115,115,115)" });
    expect(toTrackColor("#123456", lightTheme)).toEqual({ base: "#123456", light: "#123456" });
    const pair = { base: "#111", light: "#eee" };
    expect(toTrackColor(pair, darkTheme)).toBe(pair);
  });
});

describe("trackColorOf precedence: function → track.color → trackColors → palette", () => {
  const track = (over: Partial<Track> = {}) => ({ kind: "midi", id: "midi-1", name: "Bass", ...over }) as Track;
  const theme = lightTheme; // light: toTrackColor keeps strings as-is, easy to compare

  test("palette by index (cycled)", () => {
    expect(trackColorOf(track(), 1, theme)).toEqual(theme.palette[1]);
    expect(trackColorOf(track(), theme.palette.length + 2, theme)).toEqual(theme.palette[2]);
  });

  test("trackColors array by index; map by id, then name", () => {
    expect(trackColorOf(track(), 1, theme, undefined, [null, "#a00"]).base).toBe("#a00");
    expect(trackColorOf(track(), 0, theme, undefined, [undefined]).base).toBe(theme.palette[0].base);
    expect(trackColorOf(track(), 1, theme, undefined, { Bass: "#0b0" }).base).toBe("#0b0");
    expect(trackColorOf(track(), 1, theme, undefined, { Bass: "#0b0", "midi-1": "#00c" }).base).toBe("#00c");
  });

  test("track.color beats trackColors", () => {
    expect(trackColorOf(track({ color: "#ddd" }), 1, theme, undefined, { "midi-1": "#00c" }).base).toBe("#ddd");
  });

  test("the function beats everything; returning undefined falls through", () => {
    const fn = (t: Track, i: number) => (t.name === "Bass" ? `#00${i}` : undefined);
    expect(trackColorOf(track({ color: "#ddd" }), 1, theme, fn, { "midi-1": "#00c" }).base).toBe("#001");
    expect(trackColorOf(track({ name: "Lead", color: "#ddd" }), 1, theme, fn).base).toBe("#ddd");
  });

  test("the function receives the theme; pairs are kept", () => {
    const pair = { base: "#100", light: "#f00" };
    let seen: unknown;
    expect(trackColorOf(track(), 0, darkTheme, (_t, _i, th) => ((seen = th), pair))).toBe(pair);
    expect(seen).toBe(darkTheme);
  });
});

// The fader knob used keyWhite (#e4e2dc in dark), the brightest thing in a dark track header. It has its own token now.
describe("knob token", () => {
  const lum = (c: string) => { const [r, g, b] = parseColor(c)!; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  test("dark: dimmer than the text and the white keys; light: white; the knob CSS uses it", () => {
    expect(lum(darkTheme.knob)).toBeLessThan(lum(darkTheme.text) * 0.75);
    expect(lum(darkTheme.knob)).toBeLessThan(lum(darkTheme.keyWhite));
    expect(lightTheme.knob).toBe("#ffffff");
    expect(STYLESHEET).toMatch(/\.ml-fader-knob\{[^}]*background:var\(--ml-knob\)/);
    expect(resolveTheme({ extends: "dark", knob: "#555555" }).knob).toBe("#555555");
  });
});
