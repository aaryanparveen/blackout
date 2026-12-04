import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // relative paths, so the build works on GitHub Pages or any static host
  // the viewer imports blackout/src/forecast.mjs from outside web/
  server: { port: 5178, strictPort: true, fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 900 },
});
