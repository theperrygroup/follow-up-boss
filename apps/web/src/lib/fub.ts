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
