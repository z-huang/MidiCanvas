// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { formatTime, h, HiDPICanvas, icons, roundRect } from "../../src/ui/canvas";
import { createFakeContext, fakeContextOf, installFakeCanvas } from "../support/fake-canvas";

describe("formatTime", () => {
  test("m:ss.t with tenths by default, m:ss without", () => {
    expect(formatTime(0)).toBe("0:00.0");
    expect(formatTime(5.25)).toBe("0:05.3");
    expect(formatTime(65.4)).toBe("1:05.4");
    expect(formatTime(65.9, false)).toBe("1:05");
    expect(formatTime(600, false)).toBe("10:00");
  });

  test("no hours field: minutes keep counting", () => {
    expect(formatTime(3725, false)).toBe("62:05");
    expect(formatTime(3725.5)).toBe("62:05.5");
  });

  test("negative times clamp to 0", () => {
    expect(formatTime(-3)).toBe("0:00.0");
    expect(formatTime(-0.01, false)).toBe("0:00");
  });

  // Regression (fixed with these tests): rounding the tenths could produce 60 seconds ("0:60.0").
  test("rounding up to a full minute carries into the minutes", () => {
    expect(formatTime(59.96)).toBe("1:00.0");
    expect(formatTime(119.99)).toBe("2:00.0");
    expect(formatTime(59.94)).toBe("0:59.9");
    expect(formatTime(59.99, false)).toBe("0:59"); // whole seconds are floored, never 60
  });
});

describe("h()", () => {
  test("builds an element with class, text, title, attrs, style and children", () => {
    const child = document.createElement("i");
    const el = h("button", { class: "a b", text: "Go", title: "tip", attrs: { "data-x": "1", type: "button" }, style: { color: "red" } }, [child, "tail", null, undefined, false]);
    expect(el.tagName).toBe("BUTTON");
    expect(el.className).toBe("a b");
    expect(el.title).toBe("tip");
    expect(el.getAttribute("data-x")).toBe("1");
    expect(el.getAttribute("type")).toBe("button");
    expect(el.style.color).toBe("red");
    expect(el.childNodes.length).toBe(3); // text "Go", <i>, "tail"; falsy children skipped
    expect(el.textContent).toBe("Gotail");
    expect(el.children[0]).toBe(child);
  });

  test("empty text is set (not skipped); no props → bare element", () => {
    expect(h("div", { text: "" }).textContent).toBe("");
    const bare = h("span");
    expect(bare.className).toBe("");
    expect(bare.hasAttribute("title")).toBe(false);
  });
});

describe("HiDPICanvas", () => {
  let restore: () => void;
  beforeAll(() => (restore = installFakeCanvas()));
  afterAll(() => restore());

  test("resize sets backing size by devicePixelRatio and CSS size in px", () => {
    const prev = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
    try {
      const c = new HiDPICanvas("k");
      expect(c.el.className).toBe("k");
      expect(c.resize(100.4, 50)).toBe(true);
      expect([c.el.width, c.el.height]).toEqual([200, 100]);
      expect([c.el.style.width, c.el.style.height]).toEqual(["100px", "50px"]);
      expect([c.width, c.height]).toEqual([100, 50]);
      expect(c.resize(100, 50)).toBe(false);
      expect(fakeContextOf(c.el).callsOf("setTransform").at(-1)!.args).toEqual([2, 0, 0, 2, 0, 0]);
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: prev });
    }
  });

  test("negative sizes (resize to 0 / hidden containers) clamp to 0", () => {
    const c = new HiDPICanvas();
    c.resize(-260, -1);
    expect([c.width, c.height, c.el.width, c.el.height]).toEqual([0, 0, 0, 0]);
  });
});

describe("roundRect", () => {
  test("clamps the radius to half the smaller side", () => {
    const ctx = createFakeContext();
    roundRect(ctx, 0, 0, 10, 4, 100);
    const radii = ctx.callsOf("arcTo").map((c) => c.args[4]);
    expect(radii).toEqual([2, 2, 2, 2]);
    expect(ctx.callsOf("closePath")).toHaveLength(1);
  });

  test("per-corner radii, negatives become 0", () => {
    const ctx = createFakeContext();
    roundRect(ctx, 0, 0, 20, 20, [3, 0, -5, 1]);
    expect(ctx.callsOf("arcTo").map((c) => c.args[4])).toEqual([0, 0, 1, 3]); // tr, br, bl, tl order of drawing
  });
});

test("icons are inline SVG using currentColor", () => {
  for (const svg of Object.values(icons)) {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("currentColor");
  }
});
