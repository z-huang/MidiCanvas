// Emitter: the typed event emitter behind Player / AudioEngine.
import { describe, expect, test, vi } from "vitest";
import { Emitter } from "../../src/core/emitter";

class E extends Emitter<{ a: number; b: string }> {
  fire<K extends "a" | "b">(k: K, p: { a: number; b: string }[K]) {
    this.emit(k, p);
  }
  clear() {
    this.removeAllListeners();
  }
}

describe("Emitter", () => {
  test("on / unsubscribe / off, per event", () => {
    const e = new E();
    const got: unknown[] = [];
    const off = e.on("a", (n) => got.push(n));
    const fb = (s: string) => got.push(s);
    e.on("b", fb);
    e.fire("a", 1);
    e.fire("b", "x");
    off();
    e.off("b", fb);
    e.fire("a", 2);
    e.fire("b", "y");
    expect(got).toEqual([1, "x"]);
  });

  test("once fires a single time; its unsubscribe works before it fires", () => {
    const e = new E();
    const got: number[] = [];
    e.once("a", (n) => got.push(n));
    const off = e.once("a", (n) => got.push(n * 10));
    off();
    e.fire("a", 1);
    e.fire("a", 2);
    expect(got).toEqual([1]);
  });

  test("the same function added twice is called once (set semantics)", () => {
    const e = new E();
    const fn = vi.fn();
    e.on("a", fn);
    e.on("a", fn);
    e.fire("a", 1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test("a throwing listener is logged and doesn't stop the others", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const e = new E();
      const after = vi.fn();
      e.on("a", () => {
        throw new Error("boom");
      });
      e.on("a", after);
      expect(() => e.fire("a", 1)).not.toThrow();
      expect(after).toHaveBeenCalledWith(1);
      expect(err).toHaveBeenCalledWith(expect.stringContaining('"a"'), expect.any(Error));
    } finally {
      err.mockRestore();
    }
  });

  test("listeners added or removed during an emit don't affect that emit", () => {
    const e = new E();
    const got: string[] = [];
    const second = () => got.push("second");
    e.on("a", () => {
      got.push("first");
      e.off("a", second);
      e.on("a", () => got.push("late"));
    });
    e.on("a", second);
    e.fire("a", 1);
    expect(got).toEqual(["first", "second"]);
    got.length = 0;
    e.fire("a", 2);
    expect(got).toEqual(["first", "late"]);
  });

  test("removeAllListeners", () => {
    const e = new E();
    const fn = vi.fn();
    e.on("a", fn);
    e.clear();
    e.fire("a", 1);
    expect(fn).not.toHaveBeenCalled();
  });
});
