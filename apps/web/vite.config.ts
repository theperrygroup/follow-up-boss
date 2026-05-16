/// <reference types="vitest/config" />
/**
 * @file apps/web/vite.config.ts
 * @purpose Vite + Vitest configuration for the ISA dashboard SPA (aliases, build, test).
 * @connections packages/shared, apps/web/src, Cloudflare Pages deploy
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  // Vitest + Vite 6: keep test stderr readable (AUD-008).
  logLevel: process.env.VITEST ? "error" : "info",
  plugins: [react()],
  resolve: {
    alias: {
      "@fub-isa/shared": path.resolve(import.meta.dirname, "../../packages/shared/src"),
      // react-router 7 depends on `cookie`; Vite 6's resolver rejects its CJS-only
      // package.json (no `exports`). Pin the entry file explicitly.
      cookie: path.resolve(import.meta.dirname, "../../node_modules/cookie/dist/index.js"),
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
