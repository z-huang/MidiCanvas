import { describe, expect, test } from "vitest";
import { GM_DRUM_NAMES, GM_PROGRAM_NAMES, isBlackKey, noteName } from "../../src/core/gm";

describe("GM names", () => {
  test("128 unique program names in GM order", () => {
    expect(GM_PROGRAM_NAMES).toHaveLength(128);
    expect(new Set(GM_PROGRAM_NAMES).size).toBe(128);
    expect(GM_PROGRAM_NAMES[0]).toBe("Acoustic Grand Piano");
    expect(GM_PROGRAM_NAMES[24]).toBe("Nylon Guitar");
    expect(GM_PROGRAM_NAMES[33]).toBe("Finger Bass");
    expect(GM_PROGRAM_NAMES[40]).toBe("Violin");
    expect(GM_PROGRAM_NAMES[56]).toBe("Trumpet");
    expect(GM_PROGRAM_NAMES[73]).toBe("Flute");
    expect(GM_PROGRAM_NAMES[127]).toBe("Gunshot");
  });

  test("drum names cover keys 35-81", () => {
    for (let k = 35; k <= 81; k++) expect(GM_DRUM_NAMES[k]).toBeTypeOf("string");
    expect(GM_DRUM_NAMES[34]).toBeUndefined();
    expect(GM_DRUM_NAMES[82]).toBeUndefined();
    expect(GM_DRUM_NAMES[36]).toBe("Kick");
    expect(GM_DRUM_NAMES[38]).toBe("Snare");
    expect(GM_DRUM_NAMES[42]).toBe("Closed Hi-hat");
  });
});

describe("noteName", () => {
  test("middle C is C4 by default, C3 with middleCOctave 3", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(60, 3)).toBe("C3");
    expect(noteName(69)).toBe("A4");
    expect(noteName(61)).toBe("C#4");
    expect(noteName(71)).toBe("B4");
    expect(noteName(72)).toBe("C5");
  });

  test("range ends", () => {
    expect(noteName(0)).toBe("C-1");
    expect(noteName(11)).toBe("B-1");
    expect(noteName(127)).toBe("G9");
    expect(noteName(0, 3)).toBe("C-2");
  });
});

test("isBlackKey", () => {
  const black = Array.from({ length: 12 }, (_, i) => isBlackKey(60 + i));
  expect(black).toEqual([false, true, false, true, false, false, true, false, true, false, true, false]);
  expect(isBlackKey(1)).toBe(true);
  expect(isBlackKey(127)).toBe(false); // G9
});
