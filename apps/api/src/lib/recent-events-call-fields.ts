/**
 * Live activity `/api/events/recent` — outbound call columns joined from `calls`.
 *
 * Transcript: FUB `GET /calls/{id}` payloads are stored in `raw_json`; public docs
 * do not guarantee full transcripts. We surface text only when present under
 * common camelCase keys (verified absent in repo fixtures; populated only if FUB
 * starts returning them).
 */
export const RECENT_EVENTS_CALL_LOOKBACK_DAYS = 14;

/** Max characters returned per row for `last_outbound_transcript` (Worker payload safety). */
export const RECENT_EVENTS_TRANSCRIPT_MAX_CHARS = 48_000;

export function capRecentEventTranscript(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const max = RECENT_EVENTS_TRANSCRIPT_MAX_CHARS;
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n… truncated for API …`;
}
