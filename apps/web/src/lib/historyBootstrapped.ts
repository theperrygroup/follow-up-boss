/**
 * @file apps/web/src/lib/historyBootstrapped.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

/**
 * `tag_event_log` backfills from `webhook_log` retention (see API
 * `WEBHOOK_LOG_RETENTION_DAYS`). Any KPI range whose `fromIso` is older than
 * that window is partly "history-bootstrapped" — keep this helper in a tiny
 * module so `Leaderboard` does not import the full `KpiStrip` UI bundle.
 */
export const HISTORY_RETENTION_DAYS = 30;

export function isHistoryBootstrapped(
  fromIso: string | undefined,
  retentionDays: number = HISTORY_RETENTION_DAYS,
  now: Date = new Date(),
): boolean {
  if (!fromIso) return false;
  const fromMs = Date.parse(fromIso);
  if (!Number.isFinite(fromMs)) return false;
  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  return fromMs < cutoffMs;
}
