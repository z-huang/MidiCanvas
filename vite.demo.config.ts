import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: "demo",
  base: "./",
  publicDir: "public",
  build: {
    outDir: "../dist-demo",
    emptyOutDir: true,
    // two pages: the examples and the options playground
    rollupOptions: { input: { main: resolve(import.meta.dirname, "demo/index.html"), playground: resolve(import.meta.dirname, "demo/playground.html") } },
  },
  server: { port: 5173 },
});
