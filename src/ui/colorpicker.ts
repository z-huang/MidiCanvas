import { applyThemeVars, parseColor, type Theme } from "./theme";
import { h } from "./canvas";

export interface ColorPopoverOptions {
  /** Initial color (any CSS color). */
  value: string;
  /** Viewport (client) coordinates to open at, usually the click position. */
  x: number;
  y: number;
  theme: Theme;
  /** Called continuously while the user picks (hex string). */
  onInput: (hex: string) => void;
  /** Called once when the popover closes. */
  onClose?: () => void;
}

let current: { close: () => void } | null = null;

/**
 * Open an in-page color popover at a screen position (clamped to the window). Unlike a native
 * `<input type="color">`, this can be positioned (macOS Chrome opens the system panel at a fixed place).
 * Closes on outside click, Escape, Enter or window resize. Returns a close function.
 */
export function openColorPopover(o: ColorPopoverOptions): () => void {
  current?.close();
  let [hue, sat, val] = rgbToHsv(...parseColor(o.value));

  const sv = h("div", { class: "mc-cp-sv" });
  const svThumb = h("div", { class: "mc-cp-thumb" });
  sv.append(svThumb);
  const hueBar = h("div", { class: "mc-cp-hue" });
  const hueThumb = h("div", { class: "mc-cp-thumb" });
  hueBar.append(hueThumb);
  const preview = h("div", { class: "mc-cp-preview" });
  const hex = h("input", { class: "mc-cp-hex", attrs: { spellcheck: "false", maxlength: "7" } }) as HTMLInputElement;
  const swatches = h(
    "div",
    { class: "mc-cp-swatches" },
    o.theme.palette.map((c) => {
      const s = h("button", { class: "mc-cp-swatch", style: { background: c.base }, title: c.base });
      s.onclick = () => {
        [hue, sat, val] = rgbToHsv(...parseColor(c.base));
        update(true);
      };
      return s;
    }),
  );
  const pop = h("div", { class: "mc-cp" }, [sv, hueBar, h("div", { class: "mc-cp-row" }, [preview, hex]), swatches]);
  applyThemeVars(pop, o.theme);

  const currentHex = () => toHex(hsvToRgb(hue, sat, val));
  function update(emit: boolean, fromInput = false): void {
    const c = currentHex();
    sv.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,${toHex(hsvToRgb(hue, 1, 1))})`;
    svThumb.style.left = sat * 100 + "%";
    svThumb.style.top = (1 - val) * 100 + "%";
    svThumb.style.background = c;
    hueThumb.style.left = (hue / 360) * 100 + "%";
    hueThumb.style.background = toHex(hsvToRgb(hue, 1, 1));
    preview.style.background = c;
    if (!fromInput) hex.value = c;
    if (emit) o.onInput(c);
  }

  function drag(el: HTMLElement, apply: (fx: number, fy: number) => void): void {
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        apply(clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height));
        update(true);
      };
      move(ev);
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
  }
  drag(sv, (fx, fy) => {
    sat = fx;
    val = 1 - fy;
  });
  drag(hueBar, (fx) => {
    hue = Math.min(fx * 360, 359.999);
  });
  hex.addEventListener("input", () => {
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.value.trim());
    if (!m) return;
    [hue, sat, val] = rgbToHsv(...parseColor("#" + m[1]));
    update(true, true);
  });

  update(false);
  document.body.append(pop);

  // Position at the click point, flipping/clamping to stay inside the window.
  const pad = 8;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = o.x + 4, top = o.y + 4;
  if (left + pw > vw - pad) left = o.x - pw - 4;
  if (top + ph > vh - pad) top = o.y - ph - 4;
  pop.style.left = Math.max(pad, Math.min(left, vw - pw - pad)) + "px";
  pop.style.top = Math.max(pad, Math.min(top, vh - ph - pad)) + "px";

  const onDown = (ev: PointerEvent) => {
    if (!pop.contains(ev.target as Node)) close();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" || ev.key === "Enter") {
      ev.stopPropagation();
      close();
    }
  };
  const onResize = () => close();
  // Defer so the click that opened us doesn't immediately close it.
  const t = setTimeout(() => document.addEventListener("pointerdown", onDown, true), 0);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onResize);

  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(t);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    pop.remove();
    if (current === handle) current = null;
    o.onClose?.();
  }
  const handle = { close };
  current = handle;
  return close;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function toHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hh = 0;
  if (d) {
    if (max === r) hh = ((g - b) / d) % 6;
    else if (max === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, max ? d / max : 0, max];
}

function hsvToRgb(hh: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + hh / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [f(5), f(3), f(1)];
}
