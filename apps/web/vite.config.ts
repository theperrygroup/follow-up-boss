/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  // Vitest + Vite 5.4 still surface deprecated esbuild-merge warnings from @vitejs/plugin-react's
  // non-Rolldown path; `vite build` is clean. Keep test runs readable (AUD-008).
  logLevel: process.env.VITEST ? "error" : "info",
  plugins: [react()],
  resolve: {
    alias: {
      "@fub-isa/shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
  server: {
    // Listen on all loopback interfaces. Default Vite can bind IPv6-only (::1),
    // so http://127.0.0.1:5173 would fail while http://localhost:5173 worked —
    // SPA + /api proxy break for anyone using numeric loopback.
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
