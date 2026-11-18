import { defineConfig } from "vite";

// Standalone build: every dependency bundled, no bare imports, so it works from a plain
// <script type="module"> without a bundler or import map (static pages).
// Lazy chunks (AudioWorklet processor, MP3 encoder) sit next to the entry and load relative to it,
// so copy the whole dist/standalone/ folder.
export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "midicanvas.standalone.js",
    },
    outDir: "dist/standalone",
    sourcemap: true,
    minify: true,
    // lib mode keeps whitespace in ES output; minify fully since nobody re-bundles this file.
    rolldownOptions: { output: { minify: true } },
    emptyOutDir: true,
  },
});
