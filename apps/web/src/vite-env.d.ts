/**
 * @file apps/web/src/vite-env.d.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** Optional FUB web app origin for “Open in FUB” links (default: single-tenant production host). */
  readonly VITE_FUB_APP_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
