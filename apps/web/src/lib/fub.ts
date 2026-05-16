/**
 * @file apps/web/src/lib/fub.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

const DEFAULT_FUB_APP_BASE = "https://theperry2.followupboss.com";

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Base URL for FUB web UI (lead profile). Override with `VITE_FUB_APP_BASE` for other accounts.
 */
const FUB_APP_BASE = trimTrailingSlash(
  import.meta.env.VITE_FUB_APP_BASE?.trim() || DEFAULT_FUB_APP_BASE,
);

export function fubLeadUrl(fubPersonId: number): string {
  return `${FUB_APP_BASE}/2/people/view/${fubPersonId}`;
}
