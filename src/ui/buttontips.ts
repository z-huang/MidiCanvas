/**
 * Styled hover tooltips for the buttons in a widget, in place of the browser's slow, plain `title` tooltip. The
 * text comes from the button's `title`; a trailing "(…)" is its shortcut, shown as a key cap:
 * "Play / pause (space)" → "Play / pause [space]". See {@link MidiLaneOptions.buttonTooltips}.
 */
import { h } from "./canvas";

/** Hover this long before the first tooltip shows (ms). */
const DELAY_MS = 450;
/** Moving to another button within this long after a tooltip hid shows the next one at once (ms). */
const WARM_MS = 400;
const GAP_PX = 6;

/** Split "Label (shortcut)" into its parts. */
export function parseTip(title: string): { label: string; key?: string } {
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(title.trim());
  return m && m[1] ? { label: m[1], key: m[2] } : { label: title.trim() };
}

/** Show tooltips for every `button[title]` inside `root` (including ones added later). Returns an unbind function. */
export function bindButtonTips(root: HTMLElement): () => void {
  const tip = h("div", { class: "ml-tooltip ml-btn-tip", attrs: { role: "tooltip" }, style: { display: "none" } });
  root.append(tip); // position: fixed, so the root's overflow doesn't clip it; inside it for the theme variables
  let target: HTMLElement | null = null;
  let timer = 0;
  let hiddenAt = -Infinity;

  /** Move the title aside while hovered, so the browser doesn't show its own tooltip as well. */
  const restoreTitle = (el: HTMLElement) => {
    if (el.dataset.mlTip !== undefined && !el.getAttribute("title")) el.setAttribute("title", el.dataset.mlTip);
    delete el.dataset.mlTip;
  };

  const show = () => {
    if (!target?.isConnected) return;
    const { label, key } = parseTip(target.dataset.mlTip ?? "");
    if (!label) return;
    tip.replaceChildren(label);
    if (key) tip.append(h("kbd", { text: key }));
    tip.style.display = "";
    const b = target.getBoundingClientRect();
    const w = tip.offsetWidth, ht = tip.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const x = Math.max(4, Math.min(vw - w - 4, b.left + b.width / 2 - w / 2));
    const below = b.bottom + GAP_PX + ht <= vh - 4;
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(below ? b.bottom + GAP_PX : b.top - GAP_PX - ht)}px)`;
  };

  const hide = () => {
    clearTimeout(timer);
    if (tip.style.display !== "none") hiddenAt = performance.now();
    tip.style.display = "none";
    if (target) restoreTitle(target);
    target = null;
  };

  const onOver = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    const el = (ev.target as Element | null)?.closest?.<HTMLElement>("button[title], button[data-ml-tip]");
    if (!el || !root.contains(el) || el === target) return;
    const warm = tip.style.display !== "none" || performance.now() - hiddenAt < WARM_MS;
    hide();
    target = el;
    el.dataset.mlTip = el.getAttribute("title") ?? el.dataset.mlTip ?? "";
    el.removeAttribute("title");
    if (warm) show();
    else timer = window.setTimeout(show, DELAY_MS);
  };
  const onOut = (ev: PointerEvent) => {
    if (target && !target.contains(ev.relatedTarget as Node | null)) hide();
  };
  const onDown = () => {
    // a click usually changes what the button means (play → pause): hide, and don't re-show right away
    hide();
    hiddenAt = -Infinity;
  };

  root.addEventListener("pointerover", onOver);
  root.addEventListener("pointerout", onOut);
  root.addEventListener("pointerdown", onDown, true);
  window.addEventListener("blur", hide);
  return () => {
    hide();
    root.removeEventListener("pointerover", onOver);
    root.removeEventListener("pointerout", onOut);
    root.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("blur", hide);
    tip.remove();
  };
}
