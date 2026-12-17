// @vitest-environment happy-dom
// buttonTooltips: styled hover tooltips with the shortcut as a key cap, in place of the browser's title tooltip.
import { afterEach, describe, expect, test, vi } from "vitest";
import { bindButtonTips, parseTip } from "../../src/ui/buttontips";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("parseTip", () => {
  test("a trailing (…) is the shortcut", () => {
    expect(parseTip("Play / pause (space)")).toEqual({ label: "Play / pause", key: "space" });
    expect(parseTip("Zoom in (⌘/ctrl + wheel)")).toEqual({ label: "Zoom in", key: "⌘/ctrl + wheel" });
    expect(parseTip("Stop")).toEqual({ label: "Stop" });
  });
});

describe("bindButtonTips", () => {
  function setup() {
    vi.useFakeTimers();
    const root = document.createElement("div");
    const play = document.createElement("button");
    play.title = "Play / pause (space)";
    const stop = document.createElement("button");
    stop.title = "Stop";
    root.append(play, stop);
    document.body.append(root);
    const unbind = bindButtonTips(root);
    const tip = root.querySelector<HTMLElement>(".ml-btn-tip")!;
    const over = (el: Element) => el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    const out = (el: Element) => el.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    return { root, play, stop, tip, over, out, unbind };
  }

  test("after a short hover: label + key cap; the native title is moved aside meanwhile and put back", () => {
    const { play, tip, over, out } = setup();
    over(play);
    expect(play.hasAttribute("title")).toBe(false); // no second, native tooltip
    expect(tip.style.display).toBe("none");
    vi.advanceTimersByTime(500);
    expect(tip.style.display).toBe("");
    expect(tip.firstChild!.textContent).toBe("Play / pause");
    expect(tip.querySelector("kbd")!.textContent).toBe("space");
    out(play);
    expect(tip.style.display).toBe("none");
    expect(play.title).toBe("Play / pause (space)");
  });

  test("moving straight to the next button shows its tooltip at once; no key cap without a shortcut", () => {
    const { play, stop, tip, over, out } = setup();
    over(play);
    vi.advanceTimersByTime(500);
    out(play);
    over(stop);
    expect(tip.style.display).toBe("");
    expect(tip.textContent).toBe("Stop");
    expect(tip.querySelector("kbd")).toBeNull();
  });

  test("a click hides it; touch shows none; unbind removes it", () => {
    const { root, play, tip, over, unbind } = setup();
    over(play);
    vi.advanceTimersByTime(500);
    play.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(tip.style.display).toBe("none");
    play.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
    vi.advanceTimersByTime(500);
    expect(tip.style.display).toBe("none");
    unbind();
    expect(root.querySelector(".ml-btn-tip")).toBeNull();
  });
});
