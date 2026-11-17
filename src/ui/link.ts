import type { MidiTrackData } from "../core/midi";
import type { PianoRollView } from "./pianoroll";

/** A piano roll, or a widget that may have one (e.g. `MidiCanvas`; widgets without one are skipped). */
export type HighlightTarget = PianoRollView | { readonly pianoRoll: PianoRollView | null };

export interface LinkHighlightOptions {
  /**
   * Which track in another view is "the same" as the emphasized one. `"name"` (track name, e.g. "Drums"),
   * `"id"` (`midi-<lane>`), or a function. Default "name".
   */
  match?: "name" | "id" | ((a: MidiTrackData, b: MidiTrackData) => boolean);
  /** A view without a matching track: `"dim"` fades all its tracks (shows it is missing there), `"none"` leaves it. Default "dim". */
  missing?: "dim" | "none";
}

/** Returned by {@link linkHighlight}. */
export interface HighlightLink {
  /** Stop linking. Current emphasis is left as is. */
  destroy(): void;
}

/** Id given to a view that has no matching track (matches nothing, so every track fades). */
const NO_MATCH = "\u0000missing";

const viewOf = (t: HighlightTarget): PianoRollView | null => ("pianoRoll" in t ? t.pianoRoll : t);

/**
 * Link track emphasis across piano rolls: hovering a legend chip (`legendHoverHighlight`, on by default) or calling
 * `highlightTrack()` in one emphasizes the matching track in all others. Pairs well with {@link syncTime}.
 *
 * ```ts
 * linkHighlight(gen, gt);   // hover "Drums" in either: drums stand out in both
 * ```
 */
export function linkHighlight(...args: (HighlightTarget | LinkHighlightOptions)[]): HighlightLink {
  const last = args[args.length - 1];
  const opts: LinkHighlightOptions = last && !isTarget(last) ? (args.pop() as LinkHighlightOptions) : {};
  const views = (args as HighlightTarget[]).map(viewOf).filter((v): v is PianoRollView => !!v);
  const match = opts.match ?? "name";
  const same = typeof match === "function" ? match : match === "id" ? (a: MidiTrackData, b: MidiTrackData) => a.id === b.id : (a: MidiTrackData, b: MidiTrackData) => a.name === b.name;
  const dim = (opts.missing ?? "dim") === "dim";
  let busy = false;

  const offs = views.map((from) =>
    from.onHighlightChange((id, track) => {
      if (busy) return;
      if (id && !track) return; // a NO_MATCH set by us, or an id not shown there: nothing to relay
      busy = true;
      try {
        for (const to of views) {
          if (to === from) continue;
          if (!track) {
            to.highlightTrack(null);
            continue;
          }
          const hit = to.player.tracks.find((t) => t.kind === "midi" && same(track, t as MidiTrackData));
          to.highlightTrack(hit ? hit.id : dim ? NO_MATCH : null);
        }
      } finally {
        busy = false;
      }
    }),
  );
  return { destroy: () => offs.forEach((off) => off()) };
}

function isTarget(x: unknown): x is HighlightTarget {
  return typeof x === "object" && x !== null && ("pianoRoll" in x || "highlightTrack" in x);
}
