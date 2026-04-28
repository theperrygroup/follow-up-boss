/**
 * Transfer-quality funnel computation.
 *
 * Cohort rule (stages 1–4):
 *   - Stage 1 (`transfer_made`): first-occurrence `ISA_TRANSFER_SUCCESSFUL` in
 *     `tag_event_log` with `MIN(occurred_at)` in [from, to) — same contract as
 *     summary/pace/leaderboard.
 *   - Stages 2–4: For each stage-1 person, we anchor to the `transfer_events`
 *     row whose `transferred_at` is closest to that cohort `first_at`, require
 *     |transferred_at − first_at| ≤ FUNNEL_TE_ANCHOR_MAX_MS (7 days), and
 *     prefer an exact timestamp match. This replaces the old
 *     (person, calendar-day) join that dropped rows when `first_at` and
 *     `transferred_at` fell on different local days.
 *
 * Pending stages (5–12): catalog `status = pending`; no SQL counts — the UI
 * should treat these as "not tracked yet", not "FUB sync failed".
 */

import type { Env } from "../env.js";
import type { TrendDirection } from "@fub-isa/shared/types";
import { classifyTrend, olsTrend, type Numlike } from "../lib/series.js";
import { loadSettings } from "./settings.js";

/** Max |transfer_events.transferred_at − stage1 first_at| for anchor matching. */
export const FUNNEL_TE_ANCHOR_MAX_MS = 7 * 24 * 60 * 60 * 1000;

export const QUALITY_FUNNEL_COHORT_RULE =
  "Cohort = persons whose first-occurrence ISA_TRANSFER_SUCCESSFUL (tag_event_log) falls in the selected range; downstream stages use the transfer_events row anchored to that first_at (≤7d, closest match).";

export type QualityStageStatus = "verified" | "pending";

export interface QualityStage {
  ord: number;
  key: string;
  label: string;
  status: QualityStageStatus;
  hint: string;
  source: string;
  count: number | null;
  rate_from_previous: number | null;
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

export interface QualityFunnelDiagnostics {
  from: string;
  to: string;
  cohort_rule: string;
  anchor_window_ms: number;
  /** Rows returned from transfer_events for cohort person ids (all history for those persons). */
  transfer_events_rows_for_cohort_persons: number;
  /** Same as stage-1 count: first-occurrence successful transfers in range. */
  stage1_transfer_made: number;
  /** Cohort persons for whom at least one TE row fell within the anchor window of first_at. */
  persons_with_anchor_transfer: number;
  /** Cohort persons with no TE in the anchor window (or no TE at all). */
  persons_without_anchor_transfer: number;
  /** Anchored TE rows with transferred_to_agent_id set (receiving side recorded). */
  anchor_with_agent_id: number;
  /** Anchored TE still monitoring or stale with no agent id. */
  anchor_monitoring_or_stale_no_agent: number;
  connected_to_agent: number;
  accepted_by_agent: number;
  qualifying_call: number;
  min_call_duration_seconds: number;
  qa_approved_required: boolean;
}

interface TeRow {
  transfer_event_id: number;
  person_id: number;
  transferred_at: string;
  agent_id: number | null;
  status: "monitoring" | "resolved" | "stale";
  qa_status: "pending" | "approved" | "rejected";
}

/**
 * Picks the transfer_events row to represent downstream funnel stages for a
 * stage-1 cohort member. Prefers exact `transferred_at === firstAtIso`, else
 * smallest |Δt| among rows within FUNNEL_TE_ANCHOR_MAX_MS.
 */
export function pickAnchoredTransferEvent(
  firstAtIso: string,
  candidates: TeRow[],
): TeRow | null {
  const firstMs = Date.parse(firstAtIso);
  if (!Number.isFinite(firstMs) || candidates.length === 0) return null;
  const inWindow = candidates.filter((r) => {
    const t = Date.parse(r.transferred_at);
    return (
      Number.isFinite(t) && Math.abs(t - firstMs) <= FUNNEL_TE_ANCHOR_MAX_MS
    );
  });
  if (inWindow.length === 0) return null;
  const exact = inWindow.find((r) => r.transferred_at === firstAtIso);
  if (exact) return exact;
  let best = inWindow[0]!;
  let bestAbs = Math.abs(Date.parse(best.transferred_at) - firstMs);
  const bestId = best.transfer_event_id;
  for (let i = 1; i < inWindow.length; i++) {
    const r = inWindow[i]!;
    const d = Math.abs(Date.parse(r.transferred_at) - firstMs);
    const rid = r.transfer_event_id;
    if (d < bestAbs || (d === bestAbs && rid < bestId)) {
      best = r;
      bestAbs = d;
    }
  }
  return best;
}

function chunkIds(ids: number[], size: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(ids.slice(i, i + size));
  }
  return out;
}

async function loadTransferEventsByPerson(
  env: Env,
  personIds: number[],
  filterIsaIds: number[],
): Promise<Map<number, TeRow[]>> {
  const map = new Map<number, TeRow[]>();
  if (personIds.length === 0) return map;

  const transferPlaceholders = filterIsaIds.map(() => "?").join(",");
  const transferIsaClause = transferPlaceholders
    ? ` AND te.isa_user_id IN (${transferPlaceholders})`
    : "";

  const chunks = chunkIds(personIds, 80);
  for (const chunk of chunks) {
    const ph = chunk.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      `SELECT te.id AS transfer_event_id,
              te.fub_person_id AS person_id,
              te.transferred_at AS transferred_at,
              te.transferred_to_agent_id AS agent_id,
              te.status AS status,
              te.qa_status AS qa_status
       FROM transfer_events te
       INNER JOIN isas src
         ON src.fub_user_id = te.isa_user_id
        AND src.active = 1
       WHERE te.fub_person_id IN (${ph})
         ${transferIsaClause}`,
    )
      .bind(...chunk, ...filterIsaIds)
      .all<TeRow>();

    for (const row of rows.results ?? []) {
      const list = map.get(row.person_id) ?? [];
      list.push(row);
      map.set(row.person_id, list);
    }
  }
  return map;
}

interface VerifiedMetrics {
  counts: {
    transfer_made: number;
    connected_to_agent: number;
    accepted_by_agent: number;
    qualifying_call: number;
  };
  perDay: {
    transfer_made: number[];
    connected_to_agent: number[];
    accepted_by_agent: number[];
    qualifying_call: number[];
  };
  diagnostics: Omit<
    QualityFunnelDiagnostics,
    | "from"
    | "to"
    | "cohort_rule"
    | "anchor_window_ms"
    | "min_call_duration_seconds"
    | "qa_approved_required"
  >;
}

async function computeVerifiedStages(
  env: Env,
  fromIso: string,
  toIso: string,
  options: QualityFunnelOptions,
  days: string[],
  dayIndex: Map<string, number>,
  dayFmt: Intl.DateTimeFormat,
  minDur: number,
  qaApprovedRequired: boolean,
): Promise<VerifiedMetrics> {
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const stagePlaceholders = filterIsaIds.map(() => "?").join(",");
  const stageIsaClause = stagePlaceholders
    ? ` AND fo.isa_user_id IN (${stagePlaceholders})`
    : "";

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
       ON i.fub_user_id = fo.isa_user_id
     WHERE fo.first_at >= ? AND fo.first_at < ?
       AND fo.isa_user_id IS NOT NULL
       AND i.active = 1
       ${stageIsaClause}`,
  )
    .bind(fromIso, toIso, ...filterIsaIds)
    .all<{
      person_id: number;
      occurred_at: string;
    }>();

  const stage1Rows = stage1.results ?? [];
  const personIds = [...new Set(stage1Rows.map((r) => r.person_id))];
  const teByPerson = await loadTransferEventsByPerson(env, personIds, filterIsaIds);

  let teRowsLoaded = 0;
  for (const list of teByPerson.values()) teRowsLoaded += list.length;

  let personsWithAnchor = 0;
  let personsWithoutAnchor = 0;
  let anchorWithAgent = 0;
  let anchorMonitoringNoAgent = 0;

  const connectedSeen = new Set<number>();
  const acceptedSeen = new Set<number>();
  const acceptedEventIds: number[] = [];

  for (const row of stage1Rows) {
    counts.transfer_made += 1;
    const cohortDay = formatLocalDay(dayFmt, row.occurred_at);
    if (cohortDay && dayIndex.has(cohortDay)) {
      const idx = dayIndex.get(cohortDay)!;
      perDay.transfer_made[idx] = (perDay.transfer_made[idx] ?? 0) + 1;
    }

    const candidates = teByPerson.get(row.person_id) ?? [];
    const anchor = pickAnchoredTransferEvent(row.occurred_at, candidates);
    if (!anchor) {
      personsWithoutAnchor += 1;
      continue;
    }
    personsWithAnchor += 1;

    if (anchor.agent_id !== null) {
      anchorWithAgent += 1;
    } else {
      anchorMonitoringNoAgent += 1;
    }

    const trendDay = cohortDay;
    const trendIdx =
      trendDay && dayIndex.has(trendDay) ? dayIndex.get(trendDay)! : null;

    if (anchor.agent_id !== null) {
      if (!connectedSeen.has(row.person_id)) {
        connectedSeen.add(row.person_id);
        counts.connected_to_agent += 1;
        if (trendIdx !== null) {
          perDay.connected_to_agent[trendIdx] =
            (perDay.connected_to_agent[trendIdx] ?? 0) + 1;
        }
      }

      if (anchor.status === "resolved") {
        if (qaApprovedRequired && anchor.qa_status !== "approved") {
          /* skip accepted + downstream qualifying for this person */
        } else if (!acceptedSeen.has(row.person_id)) {
          acceptedSeen.add(row.person_id);
          counts.accepted_by_agent += 1;
          acceptedEventIds.push(anchor.transfer_event_id);
          if (trendIdx !== null) {
            perDay.accepted_by_agent[trendIdx] =
              (perDay.accepted_by_agent[trendIdx] ?? 0) + 1;
          }
        }
      }
    }
  }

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
    )
      .bind(...acceptedEventIds)
      .all<{
        transfer_event_id: number;
        transferred_at: string;
        max_duration: number | null;
      }>();

    for (const cr of callRows.results ?? []) {
      if ((cr.max_duration ?? -1) >= minDur) {
        counts.qualifying_call += 1;
        const qDay = formatLocalDay(dayFmt, cr.transferred_at);
        if (qDay && dayIndex.has(qDay)) {
          const qi = dayIndex.get(qDay)!;
          perDay.qualifying_call[qi] = (perDay.qualifying_call[qi] ?? 0) + 1;
        }
      }
    }
  }

  return {
    counts,
    perDay,
    diagnostics: {
      transfer_events_rows_for_cohort_persons: teRowsLoaded,
      stage1_transfer_made: counts.transfer_made,
      persons_with_anchor_transfer: personsWithAnchor,
      persons_without_anchor_transfer: personsWithoutAnchor,
      anchor_with_agent_id: anchorWithAgent,
      anchor_monitoring_or_stale_no_agent: anchorMonitoringNoAgent,
      connected_to_agent: counts.connected_to_agent,
      accepted_by_agent: counts.accepted_by_agent,
      qualifying_call: counts.qualifying_call,
    },
  };
}

export async function computeQualityFunnelDiagnostics(
  env: Env,
  fromIso: string,
  toIso: string,
  options: QualityFunnelOptions = {},
): Promise<QualityFunnelDiagnostics> {
  const settings = await loadSettings(env);
  const minDur = settings.minCallDurationSeconds;
  const qaApprovedRequired = settings.qaApprovedRequiredForFunnel;
  const tz = env.APP_TZ || "UTC";
  const days = enumerateLocalDays(fromIso, toIso, tz);
  const dayIndex = new Map<string, number>();
  for (let i = 0; i < days.length; i++) dayIndex.set(days[i]!, i);
  const dayFmt = getDayFormatter(tz);

  const { diagnostics } = await computeVerifiedStages(
    env,
    fromIso,
    toIso,
    options,
    days,
    dayIndex,
    dayFmt,
    minDur,
    qaApprovedRequired,
  );

  return {
    from: fromIso,
    to: toIso,
    cohort_rule: QUALITY_FUNNEL_COHORT_RULE,
    anchor_window_ms: FUNNEL_TE_ANCHOR_MAX_MS,
    min_call_duration_seconds: minDur,
    qa_approved_required: qaApprovedRequired,
    ...diagnostics,
  };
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
  const dayFmt = getDayFormatter(tz);

  const verifiedKeys = [
    "transfer_made",
    "connected_to_agent",
    "accepted_by_agent",
    "qualifying_call",
  ] as const;
  type VerifiedKey = (typeof verifiedKeys)[number];

  const { counts, perDay } = await computeVerifiedStages(
    env,
    fromIso,
    toIso,
    options,
    days,
    dayIndex,
    dayFmt,
    minDur,
    qaApprovedRequired,
  );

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
