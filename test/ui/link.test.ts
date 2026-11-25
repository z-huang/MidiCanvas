// @vitest-environment happy-dom
// linkHighlight: emphasizing a track in one piano roll emphasizes the matching track in the others (595657d).
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { linkHighlight } from "../../src/ui/link";
import { PianoRollView } from "../../src/ui/pianoroll";
import { installFakeLayout, loadedPlayer } from "./dom";

let restore: () => void;
beforeAll(() => (restore = installFakeLayout()));
afterAll(() => restore());

let views: PianoRollView[] = [];
afterEach(() => {
  views.forEach((v) => v.destroy());
  views = [];
});

async function roll(names: string[]): Promise<PianoRollView> {
  const p = await loadedPlayer(names.map((name, i) => ({ name, isDrum: name === "Drums", notes: [{ pitch: 60 + i, start: 0, end: 1 }] })));
  const el = document.createElement("div");
  document.body.append(el);
  const v = new PianoRollView(el, { player: p });
  views.push(v);
  return v;
}

const MISSING = "\u0000missing";

describe("linkHighlight", () => {
  test("matches by name by default, in both directions", async () => {
    const a = await roll(["Piano", "Drums"]);
    const b = await roll(["Drums", "Bass"]);
    linkHighlight(a, b);
    a.highlightTrack("midi-1"); // Drums in a
    expect(b.highlightedTrackId).toBe("midi-0"); // Drums in b
    b.highlightTrack(null);
    expect(a.highlightedTrackId).toBeNull();
  });

  test("a view without a match dims all its tracks ('dim', default) or is left alone ('none')", async () => {
    const a = await roll(["Piano", "Drums"]);
    const b = await roll(["Drums", "Bass"]);
    const c = await roll(["Bass"]);
    linkHighlight(a, b);
    linkHighlight(a, c, { missing: "none" });
    a.highlightTrack("midi-0"); // Piano: in neither b nor c
    expect(b.highlightedTrackId).toBe(MISSING);
    expect(c.highlightedTrackId).toBeNull();
  });

  test("the dimmed view does not relay its placeholder back", async () => {
    const a = await roll(["Piano", "Drums"]);
    const b = await roll(["Bass"]);
    linkHighlight(a, b);
    a.highlightTrack("midi-0");
    expect(b.highlightedTrackId).toBe(MISSING);
    expect(a.highlightedTrackId).toBe("midi-0");
  });

  test("match 'id' and a custom function", async () => {
    const a = await roll(["Piano", "Drums"]);
    const b = await roll(["Keys", "Kit"]);
    const link = linkHighlight(a, b, { match: "id" });
    a.highlightTrack("midi-1");
    expect(b.highlightedTrackId).toBe("midi-1");
    link.destroy();
    a.highlightTrack(null);
    b.highlightTrack(null);
    linkHighlight(a, b, { match: (x, y) => x.isDrum === y.isDrum && x.isDrum });
    a.highlightTrack("midi-1");
    expect(b.highlightedTrackId).toBe(MISSING); // "Kit" isn't a drum lane here
  });

  test("three views stay consistent without feedback loops", async () => {
    const vs = [await roll(["Drums"]), await roll(["Piano", "Drums"]), await roll(["Bass", "Piano", "Drums"])];
    const spies = vs.map((v) => {
      const fn = vi.fn();
      v.onHighlightChange(fn);
      return fn;
    });
    linkHighlight(...vs);
    vs[2].highlightTrack("midi-2");
    expect(vs.map((v) => v.highlightedTrackId)).toEqual(["midi-0", "midi-1", "midi-2"]);
    expect(spies.map((s) => s.mock.calls.length)).toEqual([1, 1, 1]);
  });

  test("widgets without a piano roll are skipped; destroy stops linking", async () => {
    const a = await roll(["Drums"]);
    const b = await roll(["Drums"]);
    const link = linkHighlight(a, { pianoRoll: null }, { pianoRoll: b });
    a.highlightTrack("midi-0");
    expect(b.highlightedTrackId).toBe("midi-0");
    a.highlightTrack(null);
    link.destroy();
    a.highlightTrack("midi-0");
    expect(b.highlightedTrackId).toBeNull();
  });
});
