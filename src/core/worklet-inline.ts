// Bundled copy of SpessaSynth's AudioWorklet processor. Loaded lazily (separate chunk)
// only when the user does not provide `workletUrl`.
// Built from vendor/ (upstream spessasynth_lib + spessasynth_core source with patches/ applied), not the npm copy:
// see vendor/README.md.
import processorSource from "../../vendor/spessasynth_lib/dist/spessasynth_processor.min.js?raw";

let blobUrl: string | null = null;

/** Returns a blob: URL for the inlined processor. */
export function getInlineWorkletUrl(): string {
  blobUrl ??= URL.createObjectURL(new Blob([processorSource], { type: "text/javascript" }));
  return blobUrl;
}
