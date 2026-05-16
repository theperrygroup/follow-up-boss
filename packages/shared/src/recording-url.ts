/**
 * @file packages/shared/src/recording-url.ts
 * @purpose Guard against Follow Up Boss privacy placeholder strings masquerading as recording URLs.
 * @connections apps/api/src/routes/events.ts, apps/api/src/webhooks/handlers.ts, apps/web LiveFeed
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

/**
 * Decide whether `recordingUrl` is safe to render as an HTML `href`.
 *
 * Follow Up Boss may return a non-URL privacy placeholder in `recordingUrl`
 * instead of omitting the field; using that string as an HTML `href` resolves
 * it relative to the dashboard origin (broken links).
 *
 * @param raw - Value from FUB JSON; may be null/undefined/whitespace/placeholder.
 * @returns `true` only for plausible `http(s)` URLs that are not the known privacy stub.
 * @remarks Side effects: none (pure predicate).
 * @remarks Connections: shared with Worker event shaping and SPA link rendering.
 */
export function isUsableRecordingUrl(raw: string | null | undefined): boolean {
  if (raw == null) return false;
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return false;
  if (/hidden\s+for\s+privacy/i.test(s)) return false;
  return true;
}
