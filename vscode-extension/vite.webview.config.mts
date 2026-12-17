import { defineConfig } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Bundles the webview (MidiLane from ../src + spessasynth + the inlined worklet) into one script.
export default defineConfig({
  resolve: { alias: { midilane: resolve(__dirname, "../src/index.ts") } },
  build: {
    outDir: "media",
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, "webview/main.ts"),
      formats: ["iife"],
      name: "MidiLaneWebview",
      fileName: () => "webview.js",
    },
  },
});
