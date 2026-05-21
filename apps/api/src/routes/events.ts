/**
 * @file apps/api/src/routes/events.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-19
 */

import { Hono } from "hono";
import { isUsableRecordingUrl } from "@fub-isa/shared/recording-url";
import type { AppContext } from "../env.js";
import {
  RECENT_EVENTS_CALL_LOOKBACK_DAYS,
  RECENT_EVENTS_CONVERSATION_MAX_SEC,
  RECENT_EVENTS_CONVERSATION_MIN_SEC,
  RECENT_EVENTS_MAX_RANGE_DAYS,
  RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC,
  RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC,
  capRecentEventTranscript,
} from "../lib/recent-events-call-fields.js";

export const eventsRoute = new Hono<AppContext>();

/** Outbound call predicate (legacy rows use `is_incoming` only). */
const SQL_OUTBOUND_CALL =
  "(c.call_type = 'outbound' OR (c.call_type IS NULL AND c.is_incoming = 0))";

const SQL_CALL_TS = "COALESCE(c.created_at, c.called_at)";

/** Latest outbound transcript-ish fields from stored FUB `raw_json` (may all be null). */
const SQL_CALL_TRANSCRIPT = `COALESCE(
       json_extract(c.raw_json, '$.transcript'),
       json_extract(c.raw_json, '$.transcription'),
       json_extract(c.raw_json, '$.callTranscript'),
       json_extract(c.raw_json, '$.fullTranscript')
     )`;

/** Prefer D1 `recording_url`; if empty, read `recordingUrl` from stored FUB `raw_json`. */
const SQL_CALL_RECORDING = `COALESCE(
       NULLIF(TRIM(c.recording_url), ''),
       json_extract(c.raw_json, '$.recordingUrl')
     )`;

const SQL_EFFECTIVE_DURATION = "COALESCE(c_isa.duration_sec, c_any.duration_sec)";

const SQL_TE_OCCURRED_RANGE = `datetime(te.occurred_at) >= datetime(?) AND datetime(te.occurred_at) <= datetime(?)`;

const MAX_ISA_USER_IDS_FILTER = 25;

/**
 * Parses `?isaUserIds=1,2,3` for Live activity multi-ISA filtering.
 */
export function parseIsaUserIdsParam(
  raw: string | null,
): { ok: true; ids: number[] } | { ok: false; error: "invalid_isa_user_ids" } {
  if (raw == null || raw.trim().length === 0) {
    return { ok: true, ids: [] };
  }
  const parts = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0) {
    return { ok: true, ids: [] };
  }
  if (parts.length > MAX_ISA_USER_IDS_FILTER) {
    return { ok: false, error: "invalid_isa_user_ids" };
  }
  const ids: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return { ok: false, error: "invalid_isa_user_ids" };
    }
    const n = Number.parseInt(part, 10);
    if (!Number.isInteger(n) || n <= 0) {
      return { ok: false, error: "invalid_isa_user_ids" };
    }
    ids.push(n);
  }
  return { ok: true, ids: [...new Set(ids)] };
}

function parseRecentEventsRange(
  fromRaw: string,
  toRaw: string,
):
  | { ok: true; fromOccurredAt: string; toOccurredAt: string }
  | { ok: false; error: string } {
  const fromOccurredAt = fromRaw.trim();
  const toOccurredAt = toRaw.trim();
  const fromMs = Date.parse(fromOccurredAt);
  const toMs = Date.parse(toOccurredAt);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return { ok: false, error: "invalid_occurred_at_range" };
  }
  if (fromMs > toMs) {
    return { ok: false, error: "occurred_at_range_inverted" };
  }
  const maxSpanMs = RECENT_EVENTS_MAX_RANGE_DAYS * 86_400_000;
  if (toMs - fromMs > maxSpanMs) {
    return { ok: false, error: "occurred_at_range_too_large" };
  }
  return { ok: true, fromOccurredAt, toOccurredAt };
}

eventsRoute.get("/recent", async (c) => {
  const url = new URL(c.req.url);
  const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 200);
  const fetchLimit = limit + 1;

  const fromOccurredAtRaw = url.searchParams.get("fromOccurredAt");
  const toOccurredAtRaw = url.searchParams.get("toOccurredAt");
  const fromOccurredAtParam =
    fromOccurredAtRaw != null && fromOccurredAtRaw.length > 0 ? fromOccurredAtRaw : "";
  const toOccurredAtParam =
    toOccurredAtRaw != null && toOccurredAtRaw.length > 0 ? toOccurredAtRaw : "";
  const hasAnyRangeParam = fromOccurredAtParam.length > 0 || toOccurredAtParam.length > 0;
  let occurredRange: { from: string; to: string } | null = null;
  if (hasAnyRangeParam) {
    if (fromOccurredAtParam.length === 0 || toOccurredAtParam.length === 0) {
      return c.json({ error: "occurred_at_range_incomplete" }, 400);
    }
    const parsed = parseRecentEventsRange(fromOccurredAtParam, toOccurredAtParam);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, 400);
    }
    occurredRange = { from: parsed.fromOccurredAt, to: parsed.toOccurredAt };
  }

  const beforeOccurredAt = (url.searchParams.get("beforeOccurredAt") ?? "").trim();
  const beforeIdRaw = url.searchParams.get("beforeId");
  const beforeId =
    beforeIdRaw != null && beforeIdRaw.length > 0 ? Number.parseInt(beforeIdRaw, 10) : NaN;
  const hasCursor =
    beforeOccurredAt.length > 0 &&
    Number.isFinite(beforeId) &&
    Number.isInteger(beforeId);

  const callFilterRaw = (url.searchParams.get("callFilter") ?? "").trim().toLowerCase();
  const conversationFilter = callFilterRaw === "conversation";
  const outbound30_90Filter = callFilterRaw === "outbound_30_90";

  const isaUserIdsParsed = parseIsaUserIdsParam(url.searchParams.get("isaUserIds"));
  if (!isaUserIdsParsed.ok) {
    return c.json({ error: isaUserIdsParsed.error }, 400);
  }
  const isaUserIds = isaUserIdsParsed.ids;

  const lookback = `-${RECENT_EVENTS_CALL_LOOKBACK_DAYS} days`;

  const whereParts: string[] = [];
  const bindAfterLookback: unknown[] = [];

  if (occurredRange) {
    whereParts.push(SQL_TE_OCCURRED_RANGE);
    bindAfterLookback.push(occurredRange.from, occurredRange.to);
  }

  if (conversationFilter) {
    whereParts.push(
      `(${SQL_EFFECTIVE_DURATION} >= ? AND ${SQL_EFFECTIVE_DURATION} < ?)`,
    );
    bindAfterLookback.push(
      RECENT_EVENTS_CONVERSATION_MIN_SEC,
      RECENT_EVENTS_CONVERSATION_MAX_SEC,
    );
  } else if (outbound30_90Filter) {
    whereParts.push(
      `(${SQL_EFFECTIVE_DURATION} >= ? AND ${SQL_EFFECTIVE_DURATION} < ?)`,
    );
    bindAfterLookback.push(
      RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC,
      RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC,
    );
  }

  if (isaUserIds.length > 0) {
    const placeholders = isaUserIds.map(() => "?").join(", ");
    whereParts.push(`te.isa_user_id IN (${placeholders})`);
    bindAfterLookback.push(...isaUserIds);
  }

  if (hasCursor) {
    whereParts.push(`((te.occurred_at < ?) OR (te.occurred_at = ? AND te.id < ?))`);
    bindAfterLookback.push(beforeOccurredAt, beforeOccurredAt, beforeId);
  }

  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";

  const sql = `SELECT te.id, te.tag, te.fub_person_id, te.isa_user_id, te.occurred_at,
            i.name AS isa_name,
            l.phone AS lead_phone, l.email AS lead_email, l.source AS lead_source, l.lead_url AS lead_url,
            COALESCE(c_isa.fub_call_id, c_any.fub_call_id) AS last_outbound_fub_call_id,
            COALESCE(c_isa.called_at, c_any.called_at) AS last_outbound_called_at,
            COALESCE(c_isa.duration_sec, c_any.duration_sec) AS last_outbound_duration_seconds,
            COALESCE(c_isa.recording_url, c_any.recording_url) AS last_outbound_recording_url,
            COALESCE(c_isa.call_transcript, c_any.call_transcript) AS last_outbound_transcript
     FROM tag_events te
     INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1 AND i.departed_at IS NULL
     LEFT JOIN leads l ON l.fub_person_id = te.fub_person_id
     LEFT JOIN (
       SELECT
         fub_person_id,
         dialer_user_id,
         fub_call_id,
         called_at,
         duration_sec,
         recording_url,
         call_transcript
       FROM (
         SELECT
           c.fub_person_id AS fub_person_id,
           CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS dialer_user_id,
           c.fub_call_id AS fub_call_id,
           ${SQL_CALL_TS} AS called_at,
           COALESCE(c.duration, c.duration_seconds, 0) AS duration_sec,
           ${SQL_CALL_RECORDING} AS recording_url,
           ${SQL_CALL_TRANSCRIPT} AS call_transcript,
           ROW_NUMBER() OVER (
             PARTITION BY c.fub_person_id, CAST(json_extract(c.raw_json, '$.userId') AS INTEGER)
             ORDER BY datetime(${SQL_CALL_TS}) DESC, c.fub_call_id DESC
           ) AS rn
         FROM calls c
         WHERE ${SQL_OUTBOUND_CALL}
           AND datetime(${SQL_CALL_TS}) >= datetime('now', ?)
       ) ranked_isa
       WHERE ranked_isa.rn = 1
     ) c_isa ON c_isa.fub_person_id = te.fub_person_id
       AND te.isa_user_id IS NOT NULL
       AND c_isa.dialer_user_id = te.isa_user_id
     LEFT JOIN (
       SELECT
         fub_person_id,
         fub_call_id,
         called_at,
         duration_sec,
         recording_url,
         call_transcript
       FROM (
         SELECT
           c.fub_person_id AS fub_person_id,
           c.fub_call_id AS fub_call_id,
           ${SQL_CALL_TS} AS called_at,
           COALESCE(c.duration, c.duration_seconds, 0) AS duration_sec,
           ${SQL_CALL_RECORDING} AS recording_url,
           ${SQL_CALL_TRANSCRIPT} AS call_transcript,
           ROW_NUMBER() OVER (
             PARTITION BY c.fub_person_id
             ORDER BY datetime(${SQL_CALL_TS}) DESC, c.fub_call_id DESC
           ) AS rn
         FROM calls c
         WHERE ${SQL_OUTBOUND_CALL}
           AND datetime(${SQL_CALL_TS}) >= datetime('now', ?)
       ) ranked_any
       WHERE ranked_any.rn = 1
     ) c_any ON c_any.fub_person_id = te.fub_person_id
     ${whereClause}
     ORDER BY te.occurred_at DESC, te.id DESC
     LIMIT ?`;

  const raw = await c.env.DB.prepare(sql)
    .bind(lookback, lookback, ...bindAfterLookback, fetchLimit)
    .all();

  const results = (raw.results ?? []) as Record<string, unknown>[];
  const hasMore = results.length > limit;
  const page = hasMore ? results.slice(0, limit) : results;

  const rows = page.map((row) => {
    const rawRec = row.last_outbound_recording_url;
    const last_outbound_recording_url =
      typeof rawRec === "string" && isUsableRecordingUrl(rawRec) ? rawRec.trim() : null;
    return {
      ...row,
      last_outbound_recording_url,
      last_outbound_transcript: capRecentEventTranscript(row.last_outbound_transcript),
    };
  });

  return c.json({ rows, hasMore });
});
