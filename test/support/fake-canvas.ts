// A recording stand-in for CanvasRenderingContext2D, for DOM tests (happy-dom has no canvas 2D context).
// Tests check drawing *decisions* (which labels / shapes are drawn), not pixels.

/** One recorded call (method name + arguments) with a snapshot of the styles in effect. */
export interface CanvasCall {
  method: string;
  args: unknown[];
  fillStyle: unknown;
  strokeStyle: unknown;
  font: string;
  globalAlpha: number;
}

export interface FakeContext2D {
  /** Everything drawn since the last {@link FakeContext2D.reset}. */
  calls: CanvasCall[];
  /** Forget the recorded calls. */
  reset(): void;
  /** Recorded calls of one method. */
  callsOf(method: string): CanvasCall[];
  /** Text passed to fillText, in order. */
  texts(): string[];
}

/** Width (px) per character reported by measureText. */
export const CHAR_WIDTH = 6;

/** Create a fake 2D context. Unknown methods are recorded as no-ops; style properties are settable. */
export function createFakeContext(canvas: HTMLCanvasElement | null = null): CanvasRenderingContext2D & FakeContext2D {
  const state: Record<string | symbol, unknown> = {
    canvas,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    font: "10px sans-serif",
    globalAlpha: 1,
    lineWidth: 1,
    textAlign: "start",
    textBaseline: "alphabetic",
    shadowBlur: 0,
    shadowColor: "transparent",
  };
  const calls: CanvasCall[] = [];
  const record = (method: string, args: unknown[]) =>
    calls.push({ method, args, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, font: String(state.font), globalAlpha: Number(state.globalAlpha) });
  const special: Record<string, (...args: unknown[]) => unknown> = {
    measureText: (text) => ({ width: String(text).length * CHAR_WIDTH }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    reset: () => void (calls.length = 0),
    callsOf: (m) => calls.filter((c) => c.method === m),
    texts: () => calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0])),
  };
  return new Proxy(state, {
    get(target, prop) {
      if (prop === "calls") return calls;
      if (typeof prop === "string" && prop in special) {
        return (...args: unknown[]) => {
          if (prop !== "callsOf" && prop !== "texts" && prop !== "reset") record(prop, args);
          return special[prop](...args);
        };
      }
      if (prop in target) return target[prop];
      if (typeof prop !== "string" || prop === "then") return undefined;
      return (...args: unknown[]) => void record(prop, args);
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & FakeContext2D;
}

const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D & FakeContext2D>();

/** The fake context of a canvas (after {@link installFakeCanvas}). */
export function fakeContextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D & FakeContext2D {
  const ctx = contexts.get(canvas);
  if (!ctx) throw new Error("no fake context for this canvas (call getContext first)");
  return ctx;
}

/**
 * Make `HTMLCanvasElement.prototype.getContext("2d")` return a recording fake context (one per canvas).
 * Returns a function that restores the original.
 */
export function installFakeCanvas(): () => void {
  const proto = HTMLCanvasElement.prototype;
  const original = proto.getContext;
  proto.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== "2d") return null;
    let ctx = contexts.get(this);
    if (!ctx) contexts.set(this, (ctx = createFakeContext(this)));
    return ctx;
  } as typeof proto.getContext;
  return () => {
    proto.getContext = original;
  };
}
