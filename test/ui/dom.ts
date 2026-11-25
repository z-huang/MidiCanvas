// Shared helpers for UI tests running under happy-dom (no real layout): fake element sizes, frame flushing and
// small players built from plain notes.
import { Player } from "../../src/core/player";
import type { NoteTrackInput } from "../../src/core/notes";
import { installFakeCanvas } from "../support/fake-canvas";

const sizes = new WeakMap<Element, { w?: number; h?: number }>();

/** Give an element a layout size (clientWidth / clientHeight / getBoundingClientRect). */
export function setSize(el: Element, w?: number, h?: number): void {
  sizes.set(el, { ...sizes.get(el), ...(w !== undefined ? { w } : {}), ...(h !== undefined ? { h } : {}) });
}

const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);

/**
 * Fake layout: clientWidth / clientHeight come from {@link setSize}, else from an inline `style.width` / `height`
 * in px, else 0. getBoundingClientRect is at (0, 0) with that size. Also installs the fake canvas context.
 * Returns a restore function.
 */
export function installFakeLayout(): () => void {
  const proto = HTMLElement.prototype;
  const saved = (["clientWidth", "clientHeight", "getBoundingClientRect"] as const).map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);
  const w = (el: HTMLElement) => sizes.get(el)?.w ?? px(el.style.width);
  const hh = (el: HTMLElement) => sizes.get(el)?.h ?? px(el.style.height);
  Object.defineProperty(proto, "clientWidth", { configurable: true, get(this: HTMLElement) { return w(this); } });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get(this: HTMLElement) { return hh(this); } });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      const width = w(this), height = hh(this);
      return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON() {} } as DOMRect;
    },
  });
  const restoreCanvas = installFakeCanvas();
  return () => {
    restoreCanvas();
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(proto, k, d);
      else delete (proto as unknown as Record<string, unknown>)[k];
    }
  };
}

/** Wait for queued microtasks and the next animation frame (views redraw in requestAnimationFrame). */
export async function frame(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  await Promise.resolve();
}

/** A player loaded with plain note lanes (no audio engine is started). */
export async function loadedPlayer(tracks: NoteTrackInput[], opts: { bpm?: number; title?: string } = {}): Promise<Player> {
  const p = new Player({ mediaSession: false });
  await p.load({ notes: tracks, bpm: opts.bpm, title: opts.title });
  return p;
}

/** A simple two-lane song: a piano melody and a drum lane, 2 bars at 120 bpm (4 s). */
export function twoLaneSong(): NoteTrackInput[] {
  return [
    { name: "Piano", program: 0, notes: [{ pitch: 60, start: 0, end: 1 }, { pitch: 64, start: 1, end: 2 }, { pitch: 67, start: 2, end: 4 }] },
    { name: "Drums", isDrum: true, notes: [{ pitch: 36, start: 0, duration: 0.1 }, { pitch: 38, start: 1, duration: 0.1 }, { pitch: 42, start: 3.5, duration: 0.1 }] },
  ];
}

/** Dispatch a pointer event (happy-dom's PointerEvent, with clientX / button / pointerId). */
export function pointer(el: EventTarget, type: string, init: PointerEventInit = {}): void {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "mouse", ...init }));
}

/** Dispatch a keydown on an element. */
export function key(el: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(ev);
  return ev;
}
