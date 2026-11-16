import { defineConfig } from "vite";

export default defineConfig({
  root: "demo",
  base: "./",
  publicDir: "public",
  build: { outDir: "../dist-demo", emptyOutDir: true },
  server: { port: 5173 },
});
