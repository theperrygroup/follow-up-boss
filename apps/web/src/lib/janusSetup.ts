/**
 * @file apps/web/src/lib/janusSetup.ts
 * @purpose Janus extension onboarding URLs and copy for the Manage Janus admin page.
 * @connections apps/web/src/components/janus/JanusSetupCard.tsx
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

export const JANUS_SYNC_PATH = "/api/janus/sync";

export const JANUS_WORKERS_DEV_SYNC_URL =
  "https://fub-isa-api.tpg-cloudflare.workers.dev/api/janus/sync";

export const JANUS_PAGES_PREVIEW_SYNC_URL =
  "https://fub-isa-web.pages.dev/api/janus/sync";

/**
 * Primary webhook URL for operators: same-origin so it works on the SPA
 * custom domain and Pages preview (both proxy `/api/*` to the Worker).
 */
export function janusSyncUrlForOrigin(origin: string): string {
  const trimmed = origin.replace(/\/$/, "");
  return `${trimmed}${JANUS_SYNC_PATH}`;
}

/** All copy targets shown on the setup card. */
export function janusWebhookUrls(origin: string): {
  primary: string;
  workersDev: string;
  pagesPreview: string;
} {
  return {
    primary: janusSyncUrlForOrigin(origin),
    workersDev: JANUS_WORKERS_DEV_SYNC_URL,
    pagesPreview: JANUS_PAGES_PREVIEW_SYNC_URL,
  };
}
