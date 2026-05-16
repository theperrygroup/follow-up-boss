/**
 * @file apps/api/src/lib/recent-events-call-fields.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Live activity `/api/events/recent` — outbound call columns joined from `calls`.
 *
 * Transcript: FUB `GET /calls/{id}` payloads are stored in `raw_json`; public docs
 * do not guarantee full transcripts. We surface text only when present under
 * common camelCase keys (verified absent in repo fixtures; populated only if FUB
 * starts returning them).
 */
export const RECENT_EVENTS_CALL_LOOKBACK_DAYS = 14;

/** Max `toOccurredAt − fromOccurredAt` span for `GET /api/events/recent` date-range filter (Worker guard). */
export const RECENT_EVENTS_MAX_RANGE_DAYS = 366;

/**
 * Live activity “conversation” filter: outbound talk time in [min, max) seconds
 * (matches orange + green auditor bands in the SPA; excludes 5m+ orange).
 */
export const RECENT_EVENTS_CONVERSATION_MIN_SEC = 90;
export const RECENT_EVENTS_CONVERSATION_MAX_SEC = 300;

/**
 * Live activity `callFilter=outbound_30_90`: outbound talk time in [min, max) seconds.
 * Adjacent to {@link RECENT_EVENTS_CONVERSATION_MIN_SEC} at 90 (this band is 30s up to but not including 90s).
 */
export const RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC = 30;
export const RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC = 90;

/** Max characters returned per row for `last_outbound_transcript` (Worker payload safety). */
export const RECENT_EVENTS_TRANSCRIPT_MAX_CHARS = 48_000;

export function capRecentEventTranscript(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const max = RECENT_EVENTS_TRANSCRIPT_MAX_CHARS;
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n… truncated for API …`;
}
