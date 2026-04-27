/**
 * Transfer-quality funnel computation.
 *
 * Reads the canonical 12-stage catalog from the `quality_stages` table
 * (seeded by `0007_quality_stage_catalog.sql`) and returns one entry
 * per stage. For "verified" stages we run a real SQL count against
 * the live data and also fit a per-day OLS trend so the funnel can
 * draw a directional indicator. For "pending" stages we emit a
 * placeholder row with `count = null` so the UI can render a "Pending
 * FUB ingestion" badge instead of a number.
 *
 * The verified-stage queries form a strict pipeline:
 *
 *   1. transfer_made       — first-occurrence `tag_event_log` row where
 *      `tag = 'ISA_TRANSFER_SUCCESSFUL'`
 *   2. connected_to_agent  — same window, joined to `transfer_events`
 *      by `(fub_person_id, transferred_at ≈ tag occurred_at)`
 *      AND `transferred_to_agent_id IS NOT NULL`.
 *   3. accepted_by_agent   — adds `transfer_events.status = 'resolved'`.
 *   4. qualifying_call     — adds at least one `calls` row whose
 *      `duration_seconds >= settings.minCallDurationSeconds` and is
 *      linked to the transfer event's id (`calls.transfer_event_id = te.id`)
 *      so we only count call evidence tied to that acceptance.
 *
 * Stages 2–3 dedupe to at most one (person, local day) per stage so
 * multiple `transfer_events` for the same person/day cannot make
 * downstream stages exceed upstream counts.
 */

import type { Env } from "../env.js";
import type { TrendDirection } from "@fub-isa/shared/types";
import { classifyTrend, olsTrend, type Numlike } from "../lib/series.js";
import { loadSettings } from "./settings.js";

export type QualityStageStatus = "verified" | "pending";

export interface QualityStage {
  ord: number;
  key: string;
  label: string;
  status: QualityStageStatus;
  hint: string;
  source: string;
  /**
   * Verified count for the range. `null` for pending stages, or for
   * verified stages that can't be computed because a prerequisite
   * (e.g. `min_call_duration`) isn't configured.
   */
  count: number | null;
  /**
   * Conversion rate from previous verified stage. `null` for the
   * first verified stage, pending stages, or when the previous
   * verified count is zero.
   */
  rate_from_previous: number | null;
  /** OLS slope of per-day counts; null for pending stages or n<2. */
  trend_slope: number | null;
  trend_direction: TrendDirection | null;
}

export interface QualityFunnelResponse {
  from: string;
  to: string;
  min_call_duration_seconds: number;
  qa_approved_required: boolean;
  stages: QualityStage[];
}

export interface QualityFunnelOptions {
  isaIds?: number[];
}

export async function computeQualityFunnel(
  env: Env,
  fromIso: string,
  toIso: string,
  options: QualityFunnelOptions = {},
): Promise<QualityFunnelResponse> {
  const settings = await loadSettings(env);
  const minDur = settings.minCallDurationSeconds;
  const qaApprovedRequired = settings.qaApprovedRequiredForFunnel;
  const tz = env.APP_TZ || "UTC";
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const stagePlaceholders = filterIsaIds.map(() => "?").join(",");
  const stageIsaClause = stagePlaceholders
    ? ` AND fo.isa_user_id IN (${stagePlaceholders})`
    : "";
  const transferPlaceholders = filterIsaIds.map(() => "?").join(",");
  const transferIsaClause = transferPlaceholders
    ? ` AND te.isa_user_id IN (${transferPlaceholders})`
    : "";

  const catalog = await env.DB.prepare(
    `SELECT ord, key, label, status, hint, source
     FROM quality_stages
     ORDER BY ord ASC`,
  ).all<{
    ord: number;
    key: string;
    label: string;
    status: QualityStageStatus;
    hint: string;
    source: string;
  }>();

  const days = enumerateLocalDays(fromIso, toIso, tz);
  const dayIndex = new Map<string, number>();
  for (let i = 0; i < days.length; i++) dayIndex.set(days[i]!, i);
  const xs = days.map((_, i) => i);

  const verifiedKeys = [
    "transfer_made",
    "connected_to_agent",
    "accepted_by_agent",
    "qualifying_call",
  ] as const;
  type VerifiedKey = (typeof verifiedKeys)[number];

  const counts: Record<VerifiedKey, number> = {
    transfer_made: 0,
    connected_to_agent: 0,
    accepted_by_agent: 0,
    qualifying_call: 0,
  };
  const perDay: Record<VerifiedKey, number[]> = {
    transfer_made: new Array(days.length).fill(0),
    connected_to_agent: new Array(days.length).fill(0),
    accepted_by_agent: new Array(days.length).fill(0),
    qualifying_call: new Array(days.length).fill(0),
  };

  // Stage 1: transfer_made — first-occurrence of ISA_TRANSFER_SUCCESSFUL
  // in the window, joined to currently-active ISAs. Reading from
  // `tag_event_log` (the append-only first-occurrence source of truth)
  // matches the summary/pace/leaderboard contract; the legacy
  // `tag_events` state table over-counts re-applies and silently drops
  // tags whose row has been overwritten with a fresh occurred_at outside
  // the window.
  const stage1 = await env.DB.prepare(
    `WITH first_occurrence AS (
       SELECT tag, fub_person_id, isa_user_id, MIN(occurred_at) AS first_at
       FROM tag_event_log
       WHERE tag = 'ISA_TRANSFER_SUCCESSFUL'
       GROUP BY tag, fub_person_id
     )
     SELECT fo.fub_person_id AS person_id,
            fo.first_at      AS occurred_at
     FROM first_occurrence fo
     INNER JOIN isas i
       ON i.fub_user_id = fo.isa_user_id AND i.active = 1
     WHERE fo.first_at >= ? AND fo.first_at < ?
       AND fo.isa_user_id IS NOT NULL
       ${stageIsaClause}`,
  )
    .bind(fromIso, toIso, ...filterIsaIds)
    .all<{
    person_id: number;
    occurred_at: string;
  }>();

  // Build a quick set of (person, day-key) so the next stage can
  // attribute a transfer_event to the correct ISA_TRANSFER_SUCCESSFUL.
  const personDayHits = new Set<string>();
  const dayFmt = getDayFormatter(tz);
  for (const row of stage1.results ?? []) {
    counts.transfer_made += 1;
    const day = formatLocalDay(dayFmt, row.occurred_at);
    if (day && dayIndex.has(day)) {
      perDay.transfer_made[dayIndex.get(day)!] =
        (perDay.transfer_made[dayIndex.get(day)!] ?? 0) + 1;
    }
    personDayHits.add(`${row.person_id}|${day}`);
  }

  // Stages 2-3 derive from `transfer_events` rows whose
  // `transferred_at` falls inside the window. We connect to stage 1
  // by (person_id, day) so the funnel is honestly attributable to
  // the same lead-day pair.
  const stageTE = await env.DB.prepare(
    `SELECT te.id AS transfer_event_id,
            te.fub_person_id AS person_id,
            te.transferred_at AS transferred_at,
            te.transferred_to_agent_id AS agent_id,
            te.status AS status,
            te.qa_status AS qa_status
     FROM transfer_events te
     INNER JOIN isas src
       ON src.fub_user_id = te.isa_user_id AND src.active = 1
     WHERE te.transferred_at >= ? AND te.transferred_at < ?
       ${transferIsaClause}`,
  )
    .bind(fromIso, toIso, ...filterIsaIds)
    .all<{
    transfer_event_id: number;
    person_id: number;
    transferred_at: string;
    agent_id: number | null;
    status: "monitoring" | "resolved" | "stale";
    qa_status: "pending" | "approved" | "rejected";
  }>();

  const connectedSeen = new Set<string>();
  const acceptedSeen = new Set<string>();
  const acceptedEventIds: number[] = [];
  for (const row of stageTE.results ?? []) {
    const day = formatLocalDay(dayFmt, row.transferred_at);
    const key = `${row.person_id}|${day}`;
    if (!personDayHits.has(key)) continue;
    if (row.agent_id !== null) {
      if (!connectedSeen.has(key)) {
        connectedSeen.add(key);
        counts.connected_to_agent += 1;
        if (day && dayIndex.has(day)) {
          perDay.connected_to_agent[dayIndex.get(day)!] =
            (perDay.connected_to_agent[dayIndex.get(day)!] ?? 0) + 1;
        }
      }
      if (row.status === "resolved") {
        if (qaApprovedRequired && row.qa_status !== "approved") {
          continue;
        }
        if (!acceptedSeen.has(key)) {
          acceptedSeen.add(key);
          counts.accepted_by_agent += 1;
          acceptedEventIds.push(row.transfer_event_id);
          if (day && dayIndex.has(day)) {
            perDay.accepted_by_agent[dayIndex.get(day)!] =
              (perDay.accepted_by_agent[dayIndex.get(day)!] ?? 0) + 1;
          }
        }
      }
    }
  }

  // Stage 4: a transfer is "qualifying" when at least one linked call
  // exceeds `minCallDurationSeconds`. We only inspect calls linked
  // (via FK) to the accepted transfer events to avoid double-counting
  // unrelated calls within the same monitor window.
  if (acceptedEventIds.length > 0) {
    const placeholders = acceptedEventIds.map(() => "?").join(",");
    const callRows = await env.DB.prepare(
      `SELECT te.id AS transfer_event_id,
              te.transferred_at AS transferred_at,
              MAX(c.duration_seconds) AS max_duration
       FROM transfer_events te
       LEFT JOIN calls c ON c.transfer_event_id = te.id
       WHERE te.id IN (${placeholders})
       GROUP BY te.id`,
    ).bind(...acceptedEventIds).all<{
      transfer_event_id: number;
      transferred_at: string;
      max_duration: number | null;
    }>();
    for (const row of callRows.results ?? []) {
      if ((row.max_duration ?? -1) >= minDur) {
        counts.qualifying_call += 1;
        const day = formatLocalDay(dayFmt, row.transferred_at);
        if (day && dayIndex.has(day)) {
          perDay.qualifying_call[dayIndex.get(day)!] =
            (perDay.qualifying_call[dayIndex.get(day)!] ?? 0) + 1;
        }
      }
    }
  }

  const stages: QualityStage[] = [];
  let lastVerifiedCount: number | null = null;

  for (const row of catalog.results ?? []) {
    if (row.status === "verified") {
      const k = row.key as VerifiedKey;
      const count = counts[k] ?? 0;
      const rateFromPrevious =
        lastVerifiedCount !== null && lastVerifiedCount > 0
          ? count / lastVerifiedCount
          : null;
      const ys: Numlike[] = (perDay[k] ?? []).map((c) => c);
      const trend = days.length >= 2 ? olsTrend(xs, ys) : null;
      const slope = trend?.slope ?? null;
      stages.push({
        ord: row.ord,
        key: row.key,
        label: row.label,
        status: row.status,
        hint: row.hint,
        source: row.source,
        count,
        rate_from_previous: rateFromPrevious,
        trend_slope: slope,
        trend_direction: directionOrNull(slope),
      });
      lastVerifiedCount = count;
    } else {
      stages.push({
        ord: row.ord,
        key: row.key,
        label: row.label,
        status: row.status,
        hint: row.hint,
        source: row.source,
        count: null,
        rate_from_previous: null,
        trend_slope: null,
        trend_direction: null,
      });
    }
  }

  return {
    from: fromIso,
    to: toIso,
    min_call_duration_seconds: minDur,
    qa_approved_required: qaApprovedRequired,
    stages,
  };
}

const dayFormatterCache = new Map<string, Intl.DateTimeFormat>();
function getDayFormatter(tz: string): Intl.DateTimeFormat {
  let f = dayFormatterCache.get(tz);
  if (f) return f;
  f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  dayFormatterCache.set(tz, f);
  return f;
}

function formatLocalDay(fmt: Intl.DateTimeFormat, iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  if (!parts.year || !parts.month || !parts.day) return null;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function enumerateLocalDays(
  fromIso: string,
  toIso: string,
  tz: string,
): string[] {
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
    return [];
  }
  const f = getDayFormatter(tz);
  const out: string[] = [];
  let last: string | null = null;
  let cursor = fromMs;
  const step = 6 * 60 * 60_000;
  while (cursor < toMs) {
    const d = new Date(cursor);
    const parts: Record<string, string> = {};
    for (const p of f.formatToParts(d)) {
      if (p.type !== "literal") parts[p.type] = p.value;
    }
    if (parts.year && parts.month && parts.day) {
      const k = `${parts.year}-${parts.month}-${parts.day}`;
      if (k !== last) {
        out.push(k);
        last = k;
      }
    }
    cursor += step;
  }
  return out;
}

function directionOrNull(slope: number | null): TrendDirection | null {
  const cls = classifyTrend(slope);
  if (cls === "unknown") return null;
  return cls;
}
