import { defineConfig } from "vite";
import { resolve } from "node:path";

// Bundles the webview (MidiCanvas from ../src + spessasynth + the inlined worklet) into one script.
export default defineConfig({
  resolve: { alias: { midicanvas: resolve(__dirname, "../src/index.ts") } },
  build: {
    outDir: "media",
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, "webview/main.ts"),
      formats: ["iife"],
      name: "MidiCanvasWebview",
      fileName: () => "webview.js",
    },
  },
});
