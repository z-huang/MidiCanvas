// @vitest-environment happy-dom
// Shortcuts with an input method on (Chinese, Japanese, …) or a non-Latin layout: ev.key isn't "f" there, so they
// did nothing. shortcutKey falls back to the physical key.
import { describe, expect, test } from "vitest";
import { shortcutKey } from "../../src/ui/keys";

const k = (key: string, code: string) => shortcutKey(new KeyboardEvent("keydown", { key, code }));

describe("shortcutKey", () => {
  test("ASCII and named keys pass through (AZERTY / Dvorak keep their letters)", () => {
    expect(k("f", "KeyF")).toBe("f");
    expect(k("F", "KeyF")).toBe("F");
    expect(k("z", "KeyW")).toBe("z"); // AZERTY: the key labelled Z
    expect(k("+", "Equal")).toBe("+");
    expect(k(" ", "Space")).toBe(" ");
    expect(k("Escape", "Escape")).toBe("Escape");
    expect(k("ArrowLeft", "ArrowLeft")).toBe("ArrowLeft");
  });

  test("IME on: 'Process' → the physical key", () => {
    expect(k("Process", "KeyF")).toBe("f");
    expect(k("Process", "Digit1")).toBe("1");
    expect(k("Process", "Space")).toBe(" ");
    expect(k("Process", "Equal")).toBe("=");
    expect(k("Process", "Minus")).toBe("-");
    expect(k("Process", "Enter")).toBe("Enter");
    expect(k("Process", "ArrowRight")).toBe("ArrowRight");
  });

  test("the IME's own or a non-Latin character → the physical key", () => {
    expect(k("ㄑ", "KeyF")).toBe("f"); // Zhuyin
    expect(k("а", "KeyF")).toBe("f"); // Cyrillic
    expect(k("＋", "Equal")).toBe("="); // full-width
    expect(k("ｚ", "KeyZ")).toBe("z");
    expect(k("１", "Numpad1")).toBe("1");
  });
});
