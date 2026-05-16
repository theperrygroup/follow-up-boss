/**
 * @file apps/api/src/routes/stats.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { ISA_TAGS, TAG_API_SLUGS } from "@fub-isa/shared/tags";
import type {
  AgentReceiveLeaderboardRow,
  CommunicationVolumePeriod,
  KpiSummary,
  LeaderboardRow,
  PaceResponse,
  TransferQaStatus,
  TransferEventDetail,
} from "@fub-isa/shared/types";
import { daysInRangeIso, totalToDailyPace } from "@fub-isa/shared/normalization";
import { clampRange } from "../lib/time.js";
import { messageFromUnknown } from "../lib/errors.js";
import { reconcileTransfers } from "../services/reconcile-transfers.js";
import { parseHeatmapMetric, parsePaceChartMetric } from "@fub-isa/shared";
import { computeIsaPace, trendDirectionOrNull } from "../services/pace.js";
import {
  computeAgentPace,
  computeAgentAcceptanceRates,
} from "../services/agent-pace.js";
import {
  computeReceivingAgentLeaderboard,
  enrichAgentRowsWithPace,
} from "../services/receiving-agent-leaderboard.js";
import { computeHourlyHeatmap } from "../services/heatmap.js";
import type { FunnelEntryKind, HeatmapMetric } from "@fub-isa/shared/types";
import {
  computeTransferHandoffFunnel,
  computeFunnelStageCohort,
  STAGE_KEYS,
} from "../services/transfer-handoff-funnel.js";
import { computeHandoffAgentWorkback } from "../services/handoff-agent-workback.js";
import {
  computeIsaLeaderboardCounts,
  computeSummaryCounts,
} from "../services/tag-events-log.js";
import { computeQaSummary } from "../services/qa-summary.js";
import { computeCommunicationVolume } from "../services/communication-volume.js";
import { computeIsaPipelineSnapshot } from "../services/isa-pipeline-snapshot.js";
import { computeSuspiciousEscalationStatus } from "../lib/suspicious-escalation.js";
import {
  callAgeDaysUtc,
  recencyWeight,
  recencyWeightedSuspiciousPressure,
  suspiciousPressureTier,
} from "@fub-isa/shared/call-audit-recency";
import {
  aggregateIsaCoachingSummaries,
  ISA_COACHING_SUMMARY_SELECT,
  isoLookbackCutoff,
  type IsaCoachingAuditDbRow,
} from "../services/isa-coaching-summaries.js";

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

// Removed: `GET /api/stats/transfers` (audit AUD-2026-05-04 §B1). The SPA
// no longer consumes a per-tag bucket aggregation; per-ISA pace and
// transfer counts are served by `/stats/leaderboard` + `/stats/pace`,
// which compute from the same `tag_event_log` source via
// `selectFirstOccurrenceRows()`. If a future caller needs the bucketed
// shape back, restore from git history at this hash and re-export.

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
    return c.json({ error: messageFromUnknown(err) }, 400);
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
  // Restricts to assignees present on the ISA roster (`isas`); roster membership
  // still excludes unknown FUB user ids that never synced into `isas`.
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

  // Load the curated active roster (or active-roster ∩ isaIds when chips are
  // selected) so every valid ISA renders, even with zero activity in the
  // window. This is the chosen empty-state UX: "All valid ISAs … empty
  // rows render with 0/—". `computeIsaLeaderboardCounts` only returns rows
  // for ISAs with at least one first-occurrence in the range; we left-merge
  // the count rows onto the roster and zero-fill the rest. See
  // decisions.md 2026-04-27.
  const rosterRows = await loadActiveLeaderboardRoster(c.env, filterIsaIds);
  const countsByIsa = new Map(
    rawIsaRows.map((r) => [r.isa_user_id ?? 0, r] as const),
  );
  const buildRow = (
    isaId: number,
    isaName: string | null,
    counts: typeof rawIsaRows[number] | undefined,
  ): LeaderboardRow => {
    const totalTouches = counts?.total_touches ?? 0;
    const successful = counts?.successful ?? 0;
    const series = paceById.get(isaId);
    const transfersPerDay = totalToDailyPace(successful, days);
    const pctOfTarget =
      transfersPerDay !== null && target > 0 ? transfersPerDay / target : null;
    // Zero-fill rows show the "—/0" empty state — no trend or sparkline since
    // there's no data to fit. The chart still renders the ISA in its legend
    // via `computeIsaPace`'s active-roster seed (decisions.md 2026-04-27).
    const hasActivity = totalTouches > 0;
    return {
      isa_user_id: isaId,
      isa_name: counts?.isa_name ?? isaName,
      successful,
      attempted_unavailable: counts?.attempted_unavailable ?? 0,
      unsuccessful: counts?.unsuccessful ?? 0,
      working: counts?.working ?? 0,
      recycled: counts?.recycled ?? 0,
      viewed: counts?.viewed ?? 0,
      handoff: counts?.handoff ?? 0,
      total_touches: totalTouches,
      transfers_per_day: transfersPerDay,
      pct_of_target: pctOfTarget,
      trend_slope: hasActivity ? series?.trendSlope ?? null : null,
      trend_direction: hasActivity
        ? trendDirectionOrNull(series?.trendSlope ?? null)
        : null,
      sparkline: hasActivity ? series?.smoothed ?? [] : [],
    };
  };

  const rows: LeaderboardRow[] = rosterRows.map((r) =>
    buildRow(r.fub_user_id, r.name, countsByIsa.get(r.fub_user_id)),
  );
  rows.sort((a, b) => {
    if (b.successful !== a.successful) return b.successful - a.successful;
    if (b.total_touches !== a.total_touches) return b.total_touches - a.total_touches;
    const an = a.isa_name ?? "";
    const bn = b.isa_name ?? "";
    if (an !== bn) return an < bn ? -1 : 1;
    return a.isa_user_id - b.isa_user_id;
  });

  const { rows: agentRowsBase, diagnostics: agentLeaderboardDiagnostics } =
    await computeReceivingAgentLeaderboard(c.env, {
      fromIso: range.from,
      toIso: range.to,
      isaIds: filterIsaIds,
    });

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

  const agent_rows: AgentReceiveLeaderboardRow[] = enrichAgentRowsWithPace(
    agentRowsBase,
    agentPaceById,
    acceptance,
    days,
  );

  return c.json({
    from: range.from,
    to: range.to,
    rows,
    agent_rows,
    agent_leaderboard_diagnostics: agentLeaderboardDiagnostics,
  });
});

/**
 * `GET /api/stats/communication-volume`
 *
 * Outbound calls (from `calls` + `raw_json.userId`), emails, and SMS (`isa_outbound_messages`).
 * Window is anchored on `to` (end of dashboard range), not the full `[from,to]` span.
 *
 * Query: `to` (ISO, required), `period=day|week`, optional `isaIds` / `isaId`.
 */
statsRoute.get("/communication-volume", async (c) => {
  const url = new URL(c.req.url);
  const toParam = url.searchParams.get("to");
  if (!toParam || !toParam.trim()) {
    return c.json({ error: "missing to" }, 400);
  }
  const periodRaw = url.searchParams.get("period") ?? "day";
  let period: CommunicationVolumePeriod = "day";
  if (periodRaw === "week") period = "week";
  else if (periodRaw !== "day") return c.json({ error: "bad period" }, 400);

  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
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

  try {
    const out = await computeCommunicationVolume(c.env, {
      toIso: toParam.trim(),
      period,
      isaIds: filterIsaIds,
    });
    return c.json(out);
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
  }
});

/**
 * `GET /api/stats/isa-pipeline-snapshot`
 *
 * D1 snapshot: `leads.tag_state_json` + `last_seen_assigned_user_id`. Not live FUB.
 * Optional `isaIds` / `isaId` (FUB user ids) scopes assignee buckets to the selection.
 */
statsRoute.get("/isa-pipeline-snapshot", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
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

  try {
    const out = await computeIsaPipelineSnapshot(c.env, {
      isaIds: filterIsaIds.length > 0 ? filterIsaIds : undefined,
    });
    return c.json(out);
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
  }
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
    return c.json({ error: messageFromUnknown(err) }, 400);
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

// Removed: `GET /api/stats/isa-outcomes` (audit AUD-2026-05-04 §B1). The SPA
// has no caller; outcome math (transferred / not_transferred / no_outcome
// per ISA) is reported via the manager funnel and reconciliation views.
// The `computeIsaOutcomes` service stays for internal use by
// `services/validation.ts`; restore the route from git history if a future
// admin tool needs it.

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
    return c.json({ error: messageFromUnknown(err) }, 400);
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
    return c.json({ error: messageFromUnknown(err) }, 400);
  }
  const rows = await loadTransferEventDetails(c.env, filters, 200);
  return c.json({ from: filters.range.from, to: filters.range.to, rows });
});

statsRoute.get("/transfer-events/export.csv", async (c) => {
  let filters: TransferEventFilters;
  try {
    filters = parseTransferEventFilters(new URL(c.req.url), 7);
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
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

function csvEscapeCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function isoDaysAgoStats(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString();
}

statsRoute.get("/suspicious-activity-summary", async (c) => {
  const cut7 = isoDaysAgoStats(7);
  const cut10 = isoDaysAgoStats(10);

  const flaggedCalls = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM call_audits
     WHERE suspicious_activity = 1 AND audit_status = 'complete' AND updated_at >= ?`,
  )
    .bind(cut7)
    .first<{ n: number | null }>();

  const grouped = await c.env.DB.prepare(
    `SELECT audit_subject_isa_user_id AS isa_id,
       SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ?1 THEN 1 ELSE 0 END) AS t7,
       SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ?1 AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f7,
       SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ?2 THEN 1 ELSE 0 END) AS t10,
       SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ?2 AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f10
     FROM call_audits
     WHERE audit_subject_isa_user_id IS NOT NULL
     GROUP BY audit_subject_isa_user_id`,
  )
    .bind(cut7, cut10)
    .all<{
      isa_id: number;
      t7: number | null;
      f7: number | null;
      t10: number | null;
      f10: number | null;
    }>();

  let isasUnderReview = 0;
  let isasHighRiskManipulation = 0;
  for (const row of grouped.results ?? []) {
    const t7 = Number(row.t7 ?? 0) || 0;
    const f7 = Number(row.f7 ?? 0) || 0;
    const t10 = Number(row.t10 ?? 0) || 0;
    const f10 = Number(row.f10 ?? 0) || 0;
    if (t7 === 0 && t10 === 0) continue;
    const st = computeSuspiciousEscalationStatus(f7, t7, f10, t10);
    if (st === "high_risk_manipulation") isasHighRiskManipulation += 1;
    else if (st === "under_review") isasUnderReview += 1;
  }

  const cut30 = isoDaysAgoStats(30);
  const pressureRows = await c.env.DB.prepare(
    `SELECT suspicious_activity AS sa,
            COALESCE(call_called_at, updated_at) AS ref_ts
     FROM call_audits
     WHERE audit_status = 'complete'
       AND audit_subject_isa_user_id IS NOT NULL
       AND updated_at >= ?`,
  )
    .bind(cut30)
    .all<{ sa: number; ref_ts: string }>();

  const nowMs = Date.now();
  const flags = (pressureRows.results ?? []).map((r) => r.sa === 1);
  const weights = (pressureRows.results ?? []).map((r) =>
    recencyWeight(callAgeDaysUtc(r.ref_ts, nowMs)),
  );
  const recencyWeightedSuspiciousPressure30d = recencyWeightedSuspiciousPressure(flags, weights);
  const recencyWeightedSuspiciousPressureTier30d =
    recencyWeightedSuspiciousPressure30d != null
      ? suspiciousPressureTier(recencyWeightedSuspiciousPressure30d)
      : null;

  return c.json({
    window: { from: cut7, to: new Date().toISOString() },
    totalFlaggedCalls7d: Number(flaggedCalls?.n ?? 0) || 0,
    isasUnderReview,
    isasHighRiskManipulation,
    recencyWeightedSuspiciousPressure30d,
    recencyWeightedSuspiciousPressureTier30d,
  });
});

statsRoute.get("/isa-coaching-summaries", async (c) => {
  const raw = c.req.query("lookbackDays") ?? "30";
  const d = Number.parseInt(raw, 10);
  if (d !== 7 && d !== 14 && d !== 30) {
    return c.json({ error: "invalid_lookback_days" }, 400);
  }
  const lookbackDays = d as 7 | 14 | 30;
  const nowMs = Date.now();
  const cut = isoLookbackCutoff(lookbackDays, nowMs);
  const res = await c.env.DB.prepare(ISA_COACHING_SUMMARY_SELECT).bind(cut).all<IsaCoachingAuditDbRow>();
  const rows = aggregateIsaCoachingSummaries(res.results ?? [], nowMs);
  return c.json({ rows });
});

statsRoute.get("/call-audits/export.csv", async (c) => {
  const url = new URL(c.req.url);
  let range: { from: string; to: string };
  try {
    range = clampRange(url.searchParams.get("from") ?? undefined, url.searchParams.get("to") ?? undefined, 30);
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
  }

  const filterIsaIds: number[] = [];
  const isaIdsParam = url.searchParams.get("isaIds");
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  }

  let sql = `SELECT ca.fub_call_id, ca.auditor_email, ca.audit_status, ca.computed_final_score, ca.computed_final_rating,
      ca.score_qualification, ca.score_transition_quality, ca.score_handoff, ca.score_transfer,
      ca.score_accent_intelligibility, ca.score_speaking_speed, ca.score_sentiment,
      ca.updated_at, ca.suspicious_activity, ca.suspicious_reason, ca.suspicious_comment,
      ca.suspicious_flagged_at, ca.suspicious_flagged_by, ca.suspicious_penalty_applied,
      ca.rolling_suspicious_rate_7d, ca.rolling_suspicious_penalty_applied, ca.suspicious_escalation_status,
      ca.audit_subject_isa_user_id,
      i.name AS isa_name, i.email AS isa_email
    FROM call_audits ca
    LEFT JOIN isas i ON i.fub_user_id = ca.audit_subject_isa_user_id
    WHERE ca.updated_at >= ? AND ca.updated_at <= ?`;
  const binds: (string | number)[] = [range.from, range.to];
  if (filterIsaIds.length > 0) {
    const ph = filterIsaIds.map(() => "?").join(", ");
    sql += ` AND ca.audit_subject_isa_user_id IN (${ph})`;
    binds.push(...filterIsaIds);
  }
  sql += " ORDER BY ca.updated_at DESC";

  const raw = await c.env.DB.prepare(sql).bind(...binds).all<Record<string, string | number | null>>();
  const headers = [
    "fub_call_id",
    "auditor_email",
    "audit_status",
    "computed_final_score",
    "computed_final_rating",
    "score_qualification",
    "score_transition_quality",
    "score_handoff",
    "score_transfer",
    "score_accent_intelligibility",
    "score_speaking_speed",
    "score_sentiment",
    "updated_at",
    "suspicious_activity",
    "suspicious_reason",
    "suspicious_comment",
    "suspicious_flagged_at",
    "suspicious_flagged_by",
    "suspicious_penalty_applied",
    "rolling_suspicious_rate_7d",
    "rolling_suspicious_penalty_applied",
    "suspicious_escalation_status",
    "audit_subject_isa_user_id",
    "isa_name",
    "isa_email",
  ];
  const lines = [headers.join(",")];
  for (const row of raw.results ?? []) {
    const cells = headers.map((h) => {
      const v = row[h];
      if (v == null) return "";
      return csvEscapeCell(String(v));
    });
    lines.push(cells.join(","));
  }
  const csv = lines.join("\r\n");
  const fromSafe = range.from.slice(0, 10);
  const toSafe = range.to.slice(0, 10);
  const filename = `call-audits-${fromSafe}-to-${toSafe}.csv`;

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

// `GET /api/stats/tags` — DIAGNOSTIC. Returns the canonical ISA tag list
// and API slugs. Not consumed by the SPA (the same constants ship in
// @fub-isa/shared and are imported directly by the frontend), but kept as
// a cheap reflection endpoint for ad-hoc verification that the deployed
// Worker matches the deployed shared package version. Audit AUD-2026-05-04 §B1.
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
 *  - `metric`: `successful` | `handoff` (default `successful`)
 *
 * Pipeline:
 *  1. Load settings; effective rolling-mean window is **clamped to 3–5 buckets**
 *     (hour or day granularity) for manager readability.
 *  2. Query first-occurrence rows from `tag_event_log` for the requested
 *     `metric` (`successful` → ISA_TRANSFER_SUCCESSFUL, `handoff` → ISA-HANDOFF)
 *     via `computeIsaPace` (**active ISAs only**),
 *     optionally restricted to `isaIds`, bucket each row in `APP_TZ` via `bucketKey()`.
 *  3. Enumerate the dense bucket list so every bucket index exists (no silent
 *     drops). **Daily** per-ISA `raw`/`smoothed` plot **0** when count is 0;
 *     **hourly** per-ISA lines still use `null` on zero counts (gaps). OLS
 *     `trend` and team median/P25/P75 use a parallel **math** series (`null`
 *     on zeros) so slopes and the team band are not flattened by idle buckets.
 *  4. For each ISA series, convert bucket counts → normalized pace, compute
 *     trailing rolling mean (`smoothed` on display series), and fit OLS
 *     (`trend` on math series) for leaderboard sparkline / slope (chart may hide trend).
 *  5. Compute cross-sectional team median / P25 / P75 across the ISAs
 *     visible in the response (math matrix), plus a trendline of the team median (API field).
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
  const paceMetric = parsePaceChartMetric(url.searchParams.get("metric"));

  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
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
    paceMetric,
  });

  const thresholdBandsApplicable = paceMetric === "successful";

  const payload: PaceResponse = {
    from: range.from,
    to: range.to,
    granularity,
    smoothingWindow: result.smoothingWindow,
    buckets: result.buckets,
    series: result.series,
    team: result.team,
    paceMetric: result.paceMetric,
    thresholdBandsApplicable,
    thresholds: result.settings.thresholds,
    personnel_changes: [],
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
 *  - `from`, `to`   ISO range, clamped via `clampRange`
 *  - `isaIds`       comma-separated FUB user ids (optional)
 *  - `metric`       defaults to "successful". Supported values:
 *      Per-KPI (1 tag each): `successful`, `attempted_unavailable`,
 *      `unsuccessful`, `working`, `recycled`, `viewed`, `handoff`.
 *      Aggregates: `all` (all 7 `ISA_TAGS`),
 *      `touches` (legacy — 4 workflow tags: ISA-VIEWED, ISA-WORKING,
 *      ISA-RECYCLE, ISA-HANDOFF).
 *      Unknown values fall back to `successful`.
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
    return c.json({ error: messageFromUnknown(err) }, 400);
  }

  const metricParam = url.searchParams.get("metric");
  const metric: HeatmapMetric = parseHeatmapMetric(metricParam);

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
 * `GET /api/stats/transfer-handoff-funnel`
 *
 * The combined live + handoff funnel (replaces the removed legacy funnel
 * HTTP endpoint from an earlier dashboard iteration). Returns 12 stages with per-ISA color
 * breakdown, cohort totals, and the resolved settings the cohort was
 * computed under (so the UI tooltip can show the dedup rule + handoff
 * windows that were in effect).
 *
 * Query params:
 *   - `from`, `to` (ISO; clampRange) — required defaults applied.
 *   - `isaId` / `isaIds` — comma list of fub_user_id; matches active roster.
 *   - `entryKind` — `live` | `handoff` | `both` (default `both`).
 */
statsRoute.get("/transfer-handoff-funnel", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  const entryKindParam = (url.searchParams.get("entryKind") ?? "both") as FunnelEntryKind;
  if (!["live", "handoff", "both"].includes(entryKindParam)) {
    return c.json({ error: "bad entryKind" }, 400);
  }
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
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

  const result = await computeTransferHandoffFunnel(c.env, range.from, range.to, {
    isaIds: filterIsaIds,
    entryKind: entryKindParam,
  });
  return c.json(result);
});

/**
 * `GET /api/stats/transfer-handoff-funnel/cohort`
 *
 * Drill-down companion to the funnel: returns the cohort persons that
 * reached a particular stage. Used by the side-panel that opens when
 * a stage bar is clicked. Each row carries enough context to deep-link
 * back into FUB (`fub_person_id`) plus the ISA, entry kind, and current
 * pipeline / lead stage labels.
 */
statsRoute.get("/transfer-handoff-funnel/cohort", async (c) => {
  const url = new URL(c.req.url);
  const stageKeyParam = url.searchParams.get("stageKey");
  const entryKindParam = (url.searchParams.get("entryKind") ?? "both") as FunnelEntryKind;
  if (!stageKeyParam || !(STAGE_KEYS as string[]).includes(stageKeyParam)) {
    return c.json({ error: "bad stageKey" }, 400);
  }
  if (!["live", "handoff", "both"].includes(entryKindParam)) {
    return c.json({ error: "bad entryKind" }, 400);
  }
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
  }

  const isaIdsParam = url.searchParams.get("isaIds");
  const isaIdParam = url.searchParams.get("isaId");
  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (Number.isFinite(id)) filterIsaIds.push(id);
  }

  const rows = await computeFunnelStageCohort(
    c.env,
    range.from,
    range.to,
    stageKeyParam as (typeof STAGE_KEYS)[number],
    { isaIds: filterIsaIds, entryKind: entryKindParam },
  );
  return c.json({
    from: range.from,
    to: range.to,
    stage_key: stageKeyParam,
    rows,
  });
});

/**
 * `GET /api/stats/handoff-agent-workback`
 *
 * SLA-style metrics for the same transfer + handoff cohort as the funnel:
 * time-to-first-outbound-call, 24h/7d touch rates, non-ISA outbound proxy,
 * qualifying-call coverage, early stage moves, per-ISA and per-receiving-agent
 * rollups. Data is D1 `calls` + `lead_stage_events` (+ roster names); see
 * response field comments in `@fub-isa/shared/types`. Current contract is
 * `schema_version` **3** (diagnostics, activity-window median, linear p90); see
 * [`docs/handoff-workback.md`](../../../../docs/handoff-workback.md).
 */
statsRoute.get("/handoff-agent-workback", async (c) => {
  const url = new URL(c.req.url);
  const entryKindParam = (url.searchParams.get("entryKind") ?? "both") as FunnelEntryKind;
  if (!["live", "handoff", "both"].includes(entryKindParam)) {
    return c.json({ error: "bad entryKind" }, 400);
  }
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 400);
  }

  const isaIdsParam = url.searchParams.get("isaIds");
  const isaIdParam = url.searchParams.get("isaId");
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

  const result = await computeHandoffAgentWorkback(c.env, range.from, range.to, {
    isaIds: filterIsaIds,
    entryKind: entryKindParam,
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
    return c.json({ error: messageFromUnknown(err) }, 400);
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
    restrictToActiveIsaRoster: true,
  });
  return c.json(result);
});

/**
 * Loads the curated active ISA roster (`isas.active = 1`) for the leaderboard.
 * When `filterIsaIds` is non-empty the result is intersected so chip-driven
 * views never seed unrelated ISAs. Result rows are returned in name-asc /
 * id-asc order so the zero-filled fallback is deterministic when sort keys
 * are tied at zero.
 */
async function loadActiveLeaderboardRoster(
  env: AppContext["Bindings"],
  filterIsaIds: number[],
): Promise<Array<{ fub_user_id: number; name: string | null }>> {
  let sql =
    "SELECT fub_user_id, name FROM isas WHERE active = 1 AND fub_user_id IS NOT NULL";
  const binds: number[] = [];
  if (filterIsaIds.length > 0) {
    const ph = filterIsaIds.map(() => "?").join(",");
    sql += ` AND fub_user_id IN (${ph})`;
    binds.push(...filterIsaIds);
  }
  sql +=
    " ORDER BY CASE WHEN name IS NULL OR name = '' THEN 1 ELSE 0 END, name COLLATE NOCASE ASC, fub_user_id ASC";
  const r = await env.DB.prepare(sql)
    .bind(...binds)
    .all<{ fub_user_id: number; name: string | null }>();
  return r.results ?? [];
}
