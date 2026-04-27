import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { ISA_TAGS, isIsaTag, TAG_API_SLUGS } from "@fub-isa/shared/tags";
import type { IsaTag } from "@fub-isa/shared/tags";
import type {
  AgentReceiveLeaderboardRow,
  KpiSummary,
  LeaderboardRow,
  PaceResponse,
  TransferQaStatus,
  TransferEventDetail,
  TransferStatBucket,
} from "@fub-isa/shared/types";
import { daysInRangeIso, totalToDailyPace } from "@fub-isa/shared/normalization";
import { clampRange } from "../lib/time.js";
import { bucketKey } from "../lib/buckets.js";
import { reconcileTransfers } from "../services/reconcile-transfers.js";
import { computeIsaPace, trendDirectionOrNull } from "../services/pace.js";
import {
  computeAgentPace,
  computeAgentAcceptanceRates,
} from "../services/agent-pace.js";
import { computeHourlyHeatmap, type HeatmapMetric } from "../services/heatmap.js";
import { computeQualityFunnel } from "../services/quality-funnel.js";
import {
  computeIsaLeaderboardCounts,
  computeSummaryCounts,
  selectFirstOccurrenceRows,
} from "../services/tag-events-log.js";
import { computeIsaOutcomes } from "../services/isa-outcomes.js";
import { computeQaSummary } from "../services/qa-summary.js";

export const statsRoute = new Hono<AppContext>();
const TRANSFER_QA_STATUSES: TransferQaStatus[] = ["pending", "approved", "rejected"];
type TransferEventStatus = TransferEventDetail["status"];
const TRANSFER_EVENT_STATUSES: TransferEventStatus[] = ["monitoring", "resolved", "stale"];

interface TransferEventFilters {
  range: { from: string; to: string };
  status: TransferEventStatus | null;
  /** When set, only transfer events with this QA status. */
  qaStatus: TransferQaStatus | null;
  filterIsaIds: number[];
}

interface TransferEventRowWithLead {
  id: number;
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  transferred_at: string;
  status: TransferEventStatus;
  transferred_to_agent_id: number | null;
  transferred_to_agent_name: string | null;
  agent_assigned_at: string | null;
  monitor_until: string;
  qa_status: TransferQaStatus;
  qa_status_at: string | null;
  lead_phone: string | null;
  lead_email: string | null;
  lead_source: string | null;
  lead_url: string | null;
}

function parseTransferEventFilters(url: URL, defaultDays = 7): TransferEventFilters {
  const range = clampRange(
    url.searchParams.get("from") ?? undefined,
    url.searchParams.get("to") ?? undefined,
    defaultDays,
  );
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  const statusParam = url.searchParams.get("status");
  const qaStatusParam = url.searchParams.get("qaStatus");

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) throw new Error("bad isaId");
    filterIsaIds.push(id);
  }

  const status =
    statusParam && TRANSFER_EVENT_STATUSES.includes(statusParam as TransferEventStatus)
      ? (statusParam as TransferEventStatus)
      : null;

  const qaStatus =
    qaStatusParam && TRANSFER_QA_STATUSES.includes(qaStatusParam as TransferQaStatus)
      ? (qaStatusParam as TransferQaStatus)
      : null;

  return { range, status, qaStatus, filterIsaIds };
}

async function loadTransferEventDetails(
  env: AppContext["Bindings"],
  filters: TransferEventFilters,
  limit?: number,
): Promise<TransferEventDetail[]> {
  const params: (string | number)[] = [filters.range.from, filters.range.to];
  let extra = "";
  if (filters.status) {
    extra += " AND te.status = ?";
    params.push(filters.status);
  }
  if (filters.qaStatus) {
    extra += " AND te.qa_status = ?";
    params.push(filters.qaStatus);
  }
  if (filters.filterIsaIds.length > 0) {
    const placeholders = filters.filterIsaIds.map(() => "?").join(",");
    extra += ` AND te.isa_user_id IN (${placeholders})`;
    params.push(...filters.filterIsaIds);
  }
  const limitClause = typeof limit === "number" ? "LIMIT ?" : "";
  if (typeof limit === "number") {
    params.push(limit);
  }

  const sql = `
    SELECT te.*,
           i.name AS isa_name,
           ag.name AS transferred_to_agent_name,
           l.phone AS lead_phone, l.email AS lead_email,
           l.source AS lead_source, l.lead_url AS lead_url
    FROM transfer_events te
    LEFT JOIN isas i ON i.fub_user_id = te.isa_user_id
    LEFT JOIN isas ag ON ag.fub_user_id = te.transferred_to_agent_id
    LEFT JOIN leads l ON l.fub_person_id = te.fub_person_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      ${extra}
    ORDER BY te.transferred_at DESC
    ${limitClause}
  `;

  const rows = await env.DB.prepare(sql).bind(...params).all<TransferEventRowWithLead>();
  const ids = (rows.results ?? []).map((r) => r.id);
  const callsByTransfer = new Map<number, TransferEventDetail["calls"]>();
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    const callRows = await env.DB.prepare(
      `SELECT fub_call_id, transfer_event_id, called_at, duration_seconds, outcome, is_incoming, recording_url
       FROM calls WHERE transfer_event_id IN (${placeholders}) ORDER BY called_at ASC`,
    )
      .bind(...ids)
      .all<{
        fub_call_id: number;
        transfer_event_id: number;
        called_at: string;
        duration_seconds: number;
        outcome: string | null;
        is_incoming: 0 | 1;
        recording_url: string | null;
      }>();
    for (const cr of callRows.results ?? []) {
      const list = callsByTransfer.get(cr.transfer_event_id) ?? [];
      list.push({
        fub_call_id: cr.fub_call_id,
        called_at: cr.called_at,
        duration_seconds: cr.duration_seconds,
        outcome: cr.outcome,
        is_incoming: cr.is_incoming,
        recording_url: cr.recording_url,
      });
      callsByTransfer.set(cr.transfer_event_id, list);
    }
  }

  return (rows.results ?? []).map((r) => ({
    id: r.id,
    fub_person_id: r.fub_person_id,
    isa_user_id: r.isa_user_id,
    isa_name: r.isa_name,
    transferred_at: r.transferred_at,
    status: r.status,
    transferred_to_agent_id: r.transferred_to_agent_id,
    transferred_to_agent_name: r.transferred_to_agent_name,
    agent_assigned_at: r.agent_assigned_at,
    monitor_until: r.monitor_until,
    qa_status: r.qa_status,
    qa_status_at: r.qa_status_at,
    lead: {
      phone: r.lead_phone,
      email: r.lead_email,
      source: r.lead_source,
      lead_url: r.lead_url,
    },
    calls: callsByTransfer.get(r.id) ?? [],
  }));
}

const TRANSFER_EXPORT_COLUMNS = [
  "transfer_id",
  "fub_person_id",
  "isa_user_id",
  "isa_name",
  "transferred_at",
  "status",
  "transferred_to_agent_id",
  "transferred_to_agent_name",
  "agent_assigned_at",
  "monitor_until",
  "qa_status",
  "qa_status_at",
  "lead_phone",
  "lead_email",
  "lead_source",
  "lead_url",
  "call_count",
  "calls",
] as const;

function csvEscape(value: string | number | null): string {
  if (value == null) return "";
  const raw = String(value);
  if (!/[",\r\n]/.test(raw)) return raw;
  return `"${raw.replaceAll('"', '""')}"`;
}

function summarizeCallsForCsv(calls: TransferEventDetail["calls"]): string {
  if (calls.length === 0) return "";
  return calls
    .map((call) => {
      const direction = call.is_incoming === 1 ? "incoming" : "outgoing";
      const outcome = call.outcome ?? "none";
      const recording = call.recording_url ?? "none";
      return `${call.called_at} ${direction} ${call.duration_seconds}s outcome=${outcome} recording=${recording}`;
    })
    .join(" | ");
}

function buildTransferExportCsv(rows: TransferEventDetail[]): string {
  const lines = [TRANSFER_EXPORT_COLUMNS.join(",")];
  for (const row of rows) {
    const values: Array<string | number | null> = [
      row.id,
      row.fub_person_id,
      row.isa_user_id,
      row.isa_name,
      row.transferred_at,
      row.status,
      row.transferred_to_agent_id,
      row.transferred_to_agent_name,
      row.agent_assigned_at,
      row.monitor_until,
      row.qa_status,
      row.qa_status_at,
      row.lead.phone,
      row.lead.email,
      row.lead.source,
      row.lead.lead_url,
      row.calls.length,
      summarizeCallsForCsv(row.calls),
    ];
    lines.push(values.map((value) => csvEscape(value)).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function buildTransferExportFilename(fromIso: string, toIso: string): string {
  const fromPart = fromIso.replaceAll(":", "-");
  const toPart = toIso.replaceAll(":", "-");
  return `transfer-detail-${fromPart}_to_${toPart}.csv`;
}

statsRoute.get("/transfers", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const granularity =
    url.searchParams.get("granularity") === "hour" ? "hour" : "day";
  const isaIdParam = url.searchParams.get("isaId");
  const tagParam = url.searchParams.get("tag");

  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const tag: IsaTag =
    tagParam && isIsaTag(tagParam) ? tagParam : "ISA_TRANSFER_SUCCESSFUL";

  const isaIds: number[] = [];
  if (isaIdParam) {
    const id = parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    isaIds.push(id);
  }

  // Use first-occurrence semantics from `tag_event_log` so a remove +
  // re-add cycle on FUB's side doesn't re-bucket the lead into "today";
  // the lead first observed under this tag on day X stays in day X's
  // bucket forever. Source rows include `isa_name` from the active-ISA
  // join, matching the legacy LEFT JOIN behavior modulo the active
  // filter (we deliberately keep the JOIN here as a LEFT outer to
  // preserve historical visibility into rows orphaned from inactive
  // ISAs; the bucket aggregation below already groups by isa_user_id
  // so an inactive-ISA bucket simply renders without a name).
  const firstOccurrenceRows = await selectFirstOccurrenceRows(
    c.env,
    { fromIso: range.from, toIso: range.to, tag },
    { isaIds },
  );
  const isaNamesById = new Map<number, string | null>();
  if (firstOccurrenceRows.length > 0) {
    const isaIdsInRange = new Set<number>();
    for (const r of firstOccurrenceRows) {
      if (r.isa_user_id != null) isaIdsInRange.add(r.isa_user_id);
    }
    if (isaIdsInRange.size > 0) {
      const placeholders = [...isaIdsInRange].map(() => "?").join(",");
      const namesRow = await c.env.DB.prepare(
        `SELECT fub_user_id, name FROM isas WHERE fub_user_id IN (${placeholders})`,
      )
        .bind(...isaIdsInRange)
        .all<{ fub_user_id: number; name: string | null }>();
      for (const n of namesRow.results ?? []) {
        isaNamesById.set(n.fub_user_id, n.name);
      }
    }
  }

  const tz = c.env.APP_TZ || "UTC";
  const agg = new Map<string, TransferStatBucket>();
  for (const row of firstOccurrenceRows) {
    const bucket = bucketKey(row.first_at, granularity, tz);
    const isaName = row.isa_user_id != null ? isaNamesById.get(row.isa_user_id) ?? null : null;
    const key = `${bucket}|${row.isa_user_id ?? "null"}|${isaName ?? ""}`;
    const existing = agg.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      agg.set(key, {
        bucket,
        isa_user_id: row.isa_user_id,
        isa_name: isaName,
        count: 1,
      });
    }
  }

  const rows = [...agg.values()].sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket < b.bucket ? -1 : 1;
    return b.count - a.count;
  });

  return c.json({ from: range.from, to: range.to, granularity, tag, rows });
});

/**
 * `GET /api/stats/leaderboard`
 *
 * Returns two enriched leaderboards (ISA + receiving agent) for the
 * range. We deliberately compute the ISA pace/trend/sparkline using
 * the same `computeIsaPace` helper that powers the main chart so the
 * leaderboard can never disagree with the chart it sits next to.
 */
statsRoute.get("/leaderboard", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  const granularity =
    url.searchParams.get("granularity") === "hour" ? "hour" : "day";
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  // Per-ISA tag breakdown is now read from the append-only
  // `tag_event_log` (migration 0008) under first-occurrence semantics:
  // a lead is counted once per (tag, ISA) pair, on the day the worker
  // first observed the tag, regardless of subsequent remove/re-add
  // automation churn. See `services/tag-events-log.ts` for the CTE.
  const rawIsaRows = await computeIsaLeaderboardCounts(
    c.env,
    range.from,
    range.to,
    filterIsaIds,
  );

  // Reuse the pace pipeline so leaderboard pace, trend slope, and
  // sparkline all agree with the main chart.
  const pace = await computeIsaPace(c.env, {
    fromIso: range.from,
    toIso: range.to,
    granularity,
    isaIds: filterIsaIds,
  });
  const paceById = new Map(pace.series.map((s) => [s.isa_user_id, s] as const));
  const days = daysInRangeIso(range.from, range.to);
  const target = pace.settings.thresholds.targetDailyTransfers;

  const rows: LeaderboardRow[] = rawIsaRows.map((r) => {
    const series = r.isa_user_id ? paceById.get(r.isa_user_id) : undefined;
    const transfersPerDay = totalToDailyPace(r.successful, days);
    const pctOfTarget =
      transfersPerDay !== null && target > 0 ? transfersPerDay / target : null;
    return {
      isa_user_id: r.isa_user_id ?? 0,
      isa_name: r.isa_name,
      successful: r.successful,
      attempted_unavailable: r.attempted_unavailable,
      unsuccessful: r.unsuccessful,
      working: r.working,
      recycled: r.recycled,
      viewed: r.viewed,
      handoff: r.handoff,
      total_touches: r.total_touches,
      transfers_per_day: transfersPerDay,
      pct_of_target: pctOfTarget,
      trend_slope: series?.trendSlope ?? null,
      trend_direction: trendDirectionOrNull(series?.trendSlope ?? null),
      sparkline: series?.smoothed ?? [],
    };
  });

  const agentParams: (string | number)[] = [range.from, range.to];
  let agentIsaClause = "";
  if (filterIsaIds.length > 0) {
    const placeholders = filterIsaIds.map(() => "?").join(",");
    agentIsaClause = `AND te.isa_user_id IN (${placeholders})`;
    agentParams.push(...filterIsaIds);
  }
  const agentSql = `
    SELECT te.transferred_to_agent_id AS agent_user_id,
           ag.name AS agent_name,
           COUNT(*) AS transfers_received
    FROM transfer_events te
    INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1
    LEFT JOIN isas ag ON ag.fub_user_id = te.transferred_to_agent_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      AND te.transferred_to_agent_id IS NOT NULL
      ${agentIsaClause}
    GROUP BY te.transferred_to_agent_id, ag.name
    ORDER BY transfers_received DESC
  `;
  const rawAgentRows = await c.env.DB.prepare(agentSql)
    .bind(...agentParams)
    .all<{
      agent_user_id: number;
      agent_name: string | null;
      transfers_received: number;
    }>();

  const agentPace = await computeAgentPace(c.env, {
    fromIso: range.from,
    toIso: range.to,
    granularity,
    isaIds: filterIsaIds,
  });
  const agentPaceById = new Map(
    agentPace.rows.map((r) => [r.agent_user_id, r] as const),
  );
  const acceptance = await computeAgentAcceptanceRates(
    c.env,
    range.from,
    range.to,
    filterIsaIds,
  );

  const agent_rows: AgentReceiveLeaderboardRow[] = (rawAgentRows.results ?? []).map(
    (r) => {
      const tp = totalToDailyPace(r.transfers_received, days);
      const ap = agentPaceById.get(r.agent_user_id);
      return {
        agent_user_id: r.agent_user_id,
        agent_name: r.agent_name,
        transfers_received: r.transfers_received,
        transfers_per_day: tp,
        acceptance_rate: acceptance.get(r.agent_user_id) ?? null,
        trend_slope: ap?.trend_slope ?? null,
        trend_direction: ap?.trend_direction ?? null,
        sparkline: ap?.sparkline ?? [],
      };
    },
  );

  return c.json({
    from: range.from,
    to: range.to,
    rows,
    agent_rows,
  });
});

statsRoute.get("/summary", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  // Pre-2026-04-26 the tile counts came from `tag_events.occurred_at`,
  // but that table is a state table -- when FUB removed-and-re-added an
  // ISA tag, the row's `occurred_at` jumped to "today" even though the
  // lead was tagged a month ago. The dashboard tile then double-counted
  // the lead in "today's" range. Migration 0008 introduces an
  // append-only `tag_event_log`, and `computeSummaryCounts` reads it
  // with `MIN(occurred_at) GROUP BY (tag, fub_person_id)` so a re-apply
  // can never inflate a later range.
  //
  // We forward the ISA filter so the KPI strip agrees with the
  // leaderboard / pace / heatmap below it: with no filter the strip
  // shows the team-wide totals, and with one or more ISAs selected the
  // strip restricts to first-occurrences attributed to those ISAs.
  const counts = await computeSummaryCounts(
    c.env,
    range.from,
    range.to,
    filterIsaIds,
  );
  const summary: KpiSummary = {
    from: range.from,
    to: range.to,
    ...counts,
  };
  return c.json(summary);
});

statsRoute.get("/isa-outcomes", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }
  const out = await computeIsaOutcomes(c.env, range.from, range.to, filterIsaIds);
  return c.json(out);
});

/**
 * `GET /api/stats/qa-summary` — counts of `transfer_events` by `qa_status` for
 * the range (active ISAs only; optional `isaIds` / `isaId` like other stats).
 */
statsRoute.get("/qa-summary", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  const out = await computeQaSummary(c.env, range.from, range.to, filterIsaIds);
  return c.json(out);
});

statsRoute.get("/transfer-events", async (c) => {
  let filters: TransferEventFilters;
  try {
    filters = parseTransferEventFilters(new URL(c.req.url), 7);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  const rows = await loadTransferEventDetails(c.env, filters, 200);
  return c.json({ from: filters.range.from, to: filters.range.to, rows });
});

statsRoute.get("/transfer-events/export.csv", async (c) => {
  let filters: TransferEventFilters;
  try {
    filters = parseTransferEventFilters(new URL(c.req.url), 7);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  const rows = await loadTransferEventDetails(c.env, filters);
  const csv = buildTransferExportCsv(rows);
  const filename = buildTransferExportFilename(filters.range.from, filters.range.to);

  return c.body(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
  });
});

statsRoute.patch("/transfer-events/:id/qa-status", async (c) => {
  const transferId = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(transferId)) return c.json({ error: "bad transfer id" }, 400);

  let body: { qaStatus?: string };
  try {
    body = await c.req.json<{ qaStatus?: string }>();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const qaStatus = body.qaStatus;
  if (!qaStatus || !TRANSFER_QA_STATUSES.includes(qaStatus as TransferQaStatus)) {
    return c.json({ error: "bad qaStatus" }, 400);
  }

  const db = new Db(c.env);
  const updated = await db.updateTransferQaStatus({
    transferId,
    qaStatus: qaStatus as TransferQaStatus,
  });
  if (!updated) return c.json({ error: "transfer not found" }, 404);

  return c.json(updated);
});

statsRoute.get("/tags", (c) =>
  c.json({ tags: [...ISA_TAGS], slugs: TAG_API_SLUGS }),
);

/**
 * `GET /api/stats/pace`
 *
 * Single-source-of-truth payload for the main "ISA Live Transfer Pace"
 * chart. Every series is normalized to "transfers per day" so hourly /
 * daily / weekly / monthly views are directly comparable on the same axis.
 *
 * Query params:
 *  - `from`, `to` (ISO; clamped via `clampRange`)
 *  - `granularity`: "hour" | "day" (default "day")
 *  - `isaId` (optional; legacy single-select, kept for back-compat)
 *  - `isaIds`: comma-separated list of FUB user ids (optional; multi-select)
 *
 * Pipeline:
 *  1. Load settings to read the rolling-average window for the granularity.
 *  2. Query `tag_events` for `ISA_TRANSFER_SUCCESSFUL` rows in the window,
 *     optionally restricted to the requested ISAs, and bucket each row
 *     in the `APP_TZ` timezone via `bucketKey()`.
 *  3. Enumerate the dense bucket list so a zero-observation bucket
 *     becomes a `null` slot in the chart instead of being silently
 *     dropped (charts must not interpolate missing data).
 *  4. For each ISA series, convert raw bucket counts → daily pace,
 *     compute a trailing rolling mean (`smoothed`), and fit an OLS
 *     trendline (`trend`).
 *  5. Compute cross-sectional team median / P25 / P75 across the ISAs
 *     visible in the response, plus a trendline of the team median.
 *  6. Echo the threshold values from settings so the chart can render
 *     red/yellow/green bands without an extra round-trip.
 */
statsRoute.get("/pace", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const granularity =
    url.searchParams.get("granularity") === "hour" ? "hour" : "day";
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");

  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  const result = await computeIsaPace(c.env, {
    fromIso: range.from,
    toIso: range.to,
    granularity,
    isaIds: filterIsaIds,
  });

  const payload: PaceResponse = {
    from: range.from,
    to: range.to,
    granularity,
    smoothingWindow: result.smoothingWindow,
    buckets: result.buckets,
    series: result.series,
    team: result.team,
    thresholds: result.settings.thresholds,
  };

  return c.json(payload);
});

/**
 * `GET /api/stats/hourly-heatmap`
 *
 * Per (ISA, hour-of-day) totals plus an OLS trend slope/direction
 * computed across the calendar days in the range. The response shares
 * the dashboard settings echo so the UI can color cells against the
 * `min`/`target` thresholds without an extra round-trip.
 *
 * Query params:
 *  - `from`, `to`           ISO range, clamped via `clampRange`
 *  - `isaIds`               comma-separated FUB user ids (optional)
 *  - `metric=successful|touches`   defaults to "successful"
 */
statsRoute.get("/hourly-heatmap", async (c) => {
  const url = new URL(c.req.url);
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const metricParam = url.searchParams.get("metric");
  const metric: HeatmapMetric = metricParam === "touches" ? "touches" : "successful";

  const isaIdsParam = url.searchParams.get("isaIds");
  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  }

  const result = await computeHourlyHeatmap(c.env, {
    fromIso: range.from,
    toIso: range.to,
    metric,
    isaIds: filterIsaIds,
  });

  return c.json(result);
});

/**
 * `GET /api/stats/quality-funnel`
 *
 * Returns the 12-stage transfer-quality funnel. Verified stages have
 * real counts + a per-day OLS trend; pending stages emit `count =
 * null` plus a hint so the UI can render a "Pending FUB ingestion"
 * placeholder. The shared settings layer determines the minimum call
 * duration that qualifies stage 4.
 */
statsRoute.get("/quality-funnel", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  const result = await computeQualityFunnel(c.env, range.from, range.to, {
    isaIds: filterIsaIds,
  });
  return c.json(result);
});

statsRoute.get("/reconciliation", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  const result = await reconcileTransfers(c.env, range.from, range.to, {
    isaIds: filterIsaIds,
  });
  return c.json(result);
});
