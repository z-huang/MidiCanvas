import { defineConfig } from "vite";

// Library build. spessasynth_* stay external so the consumer's bundler dedupes them.
// The AudioWorklet processor is emitted as a lazily-loaded chunk (see src/core/worklet.ts).
export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "midicanvas.js",
    },
    rollupOptions: {
      external: (id) => id === "spessasynth_lib" || id === "spessasynth_core" || id === "@breezystack/lamejs",
    },
    sourcemap: true,
    emptyOutDir: true,
  },
});
