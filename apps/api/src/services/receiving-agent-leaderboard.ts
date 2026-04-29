/**
 * Receiving-agent leaderboard: ISA-scoped successful-transfer cohort from
 * `tag_event_log` (aligned with `reconcileTransfers` when
 * `restrictToActiveIsaRoster` is true: active ISAs only), tiered
 * receiving-agent resolution, volume-ranked row cap (`min(N, 15, max(5, ceil(N×10%)))`),
 * diagnostics.
 */

import type { Env } from "../env.js";
import type {
  AgentReceiveLeaderboardRow,
  ReceivingAgentLeaderboardDiagnostics,
  ReceivingAgentAttributionTier,
  TrendDirection,
} from "@fub-isa/shared/types";
import { totalToDailyPace } from "@fub-isa/shared/normalization";

/** Matches `reconcile-transfers.ts` — only `ISA_TRANSFER_SUCCESSFUL`. */
const FIRST_OCCURRENCE_CTE = `
    WITH first_occurrence AS (
      SELECT tag,
             fub_person_id,
             isa_user_id,
             MIN(occurred_at) AS first_at
      FROM tag_event_log
      WHERE tag = 'ISA_TRANSFER_SUCCESSFUL'
      GROUP BY tag, fub_person_id
    )
  `;

function buildFilteredFirstCte(filterIsaIds: number[]): { sql: string; bindPrefix: number[] } {
  const tagInPlaceholders = filterIsaIds.map(() => "?").join(",");
  const tagIsaClause = tagInPlaceholders
    ? ` AND fo.isa_user_id IN (${tagInPlaceholders})`
    : "";
  return {
    sql: `
    ${FIRST_OCCURRENCE_CTE},
    filtered_first AS (
      SELECT fo.tag,
             fo.fub_person_id,
             fo.isa_user_id,
             fo.first_at
      FROM first_occurrence fo
      INNER JOIN isas i
        ON i.fub_user_id = fo.isa_user_id AND i.active = 1
      WHERE fo.isa_user_id IS NOT NULL
      ${tagIsaClause}
    )
  `,
    bindPrefix: [...filterIsaIds],
  };
}

interface CohortRow {
  fub_person_id: number;
  isa_user_id: number;
  first_at: string;
}

interface TeRow {
  id: number;
  fub_person_id: number;
  isa_user_id: number | null;
  transferred_at: string;
  status: string;
  transferred_to_agent_id: number | null;
  lead_snapshot_json: string;
}

interface LeadRow {
  fub_person_id: number;
  last_seen_assigned_user_id: number | null;
}

type PerAgentAgg = {
  confirmed: number;
  snapshot: number;
  leadInferred: number;
};

/** Weight in `min(N, max, max(MIN, ceil(N * pct)))` for the display row cap. */
export const RECEIVING_AGENT_TOP_PCT = 0.1;
/** Floor: show at least this many agents when N allows (after min with N and max cap). */
export const RECEIVING_AGENT_MIN_DISPLAY_ROWS = 5;
/** Ceiling on rows returned (volume-ranked). */
export const RECEIVING_AGENT_MAX_DISPLAY_ROWS = 15;
const TOP_CUTOFF_RULE =
  "min(N, 15, max(5, ceil(N * 0.10))) where N = distinct receiving agents with ≥1 attributed transfer";

/** Exported for tests and dashboards; `0` when there are no agents to rank. */
export function receivingAgentDisplaySlots(distinctAgentCount: number): number {
  if (distinctAgentCount <= 0) return 0;
  const pctPart = Math.ceil(distinctAgentCount * RECEIVING_AGENT_TOP_PCT);
  const target = Math.max(RECEIVING_AGENT_MIN_DISPLAY_ROWS, pctPart);
  return Math.min(
    distinctAgentCount,
    RECEIVING_AGENT_MAX_DISPLAY_ROWS,
    target,
  );
}

function parseSnapshotAssignee(jsonStr: string | null | undefined): number | null {
  if (jsonStr == null || jsonStr === "") return null;
  try {
    const o = JSON.parse(jsonStr) as { assignedUserId?: unknown };
    const id = o.assignedUserId;
    if (typeof id === "number" && Number.isFinite(id)) return id;
    return null;
  } catch {
    return null;
  }
}

/**
 * Prefer TE rows that already resolved an agent, then resolved status,
 * then monitoring vs stale, then latest `transferred_at`.
 */
function compareTePriority(a: TeRow, b: TeRow): number {
  const score = (t: TeRow) => {
    if (t.transferred_to_agent_id != null) return 0;
    if (t.status === "resolved") return 1;
    if (t.status === "monitoring") return 2;
    return 3;
  };
  const ds = score(a) - score(b);
  if (ds !== 0) return ds;
  return a.transferred_at < b.transferred_at ? 1 : a.transferred_at > b.transferred_at ? -1 : 0;
}

function pickTeForCohort(
  personId: number,
  isaUserId: number,
  fromIso: string,
  toIso: string,
  byPersonIsa: Map<string, TeRow[]>,
): TeRow | null {
  const key = `${personId}:${isaUserId}`;
  const list = byPersonIsa.get(key);
  if (!list || list.length === 0) return null;
  const inWindow = list.filter(
    (t) => t.transferred_at >= fromIso && t.transferred_at < toIso,
  );
  if (inWindow.length === 0) return null;
  return [...inWindow].sort(compareTePriority)[0] ?? null;
}

function resolveAttributionForCohortRow(
  isaUserId: number,
  te: TeRow | null,
  leadAssignee: number | null,
): {
  agentId: number | null;
  tier: "confirmed" | "snapshot" | "inferred" | "unresolved";
} {
  if (te?.transferred_to_agent_id != null) {
    return { agentId: te.transferred_to_agent_id, tier: "confirmed" };
  }
  if (te != null) {
    const snap = parseSnapshotAssignee(te.lead_snapshot_json);
    if (snap != null && snap !== isaUserId) {
      return { agentId: snap, tier: "snapshot" };
    }
  }
  if (leadAssignee != null && leadAssignee !== isaUserId) {
    return { agentId: leadAssignee, tier: "inferred" };
  }
  return { agentId: null, tier: "unresolved" };
}

function primaryTierFromAgg(agg: PerAgentAgg): ReceivingAgentAttributionTier {
  if (agg.leadInferred > 0) return "inferred";
  if (agg.snapshot > 0) return "snapshot";
  return "confirmed";
}

export interface ComputeReceivingAgentLeaderboardInput {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

export interface ComputeReceivingAgentLeaderboardResult {
  rows: AgentReceiveLeaderboardRow[];
  diagnostics: ReceivingAgentLeaderboardDiagnostics;
}

export async function computeReceivingAgentLeaderboard(
  env: Env,
  input: ComputeReceivingAgentLeaderboardInput,
): Promise<ComputeReceivingAgentLeaderboardResult> {
  const { fromIso, toIso } = input;
  const filterIsaIds = input.isaIds.filter((id) => Number.isInteger(id));

  const { sql: filteredCte, bindPrefix } = buildFilteredFirstCte(filterIsaIds);

  const cohortSql = `
    ${filteredCte}
    SELECT ff.fub_person_id, ff.isa_user_id, ff.first_at
    FROM filtered_first ff
    WHERE ff.first_at >= ?
      AND ff.first_at < ?
    ORDER BY ff.first_at ASC
  `;
  const cohortBind = [...bindPrefix, fromIso, toIso];
  const cohortRes = await env.DB.prepare(cohortSql).bind(...cohortBind).all<CohortRow>();
  const cohort = cohortRes.results ?? [];

  const transferParams: (string | number)[] = [fromIso, toIso];
  let transferIsaClause = "";
  if (filterIsaIds.length > 0) {
    const ph = filterIsaIds.map(() => "?").join(",");
    transferIsaClause = ` AND te.isa_user_id IN (${ph})`;
    transferParams.push(...filterIsaIds);
  }

  const teSql = `
    SELECT te.id, te.fub_person_id, te.isa_user_id, te.transferred_at, te.status,
           te.transferred_to_agent_id, te.lead_snapshot_json
    FROM transfer_events te
    INNER JOIN isas src
      ON src.fub_user_id = te.isa_user_id AND src.active = 1
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      ${transferIsaClause}
  `;
  const teRes = await env.DB.prepare(teSql).bind(...transferParams).all<TeRow>();
  const teRows = teRes.results ?? [];

  const byPersonIsa = new Map<string, TeRow[]>();
  for (const te of teRows) {
    if (te.isa_user_id == null) continue;
    const k = `${te.fub_person_id}:${te.isa_user_id}`;
    const arr = byPersonIsa.get(k) ?? [];
    arr.push(te);
    byPersonIsa.set(k, arr);
  }

  const personIds = [...new Set(cohort.map((c) => c.fub_person_id))];
  const leadByPerson = new Map<number, number | null>();
  if (personIds.length > 0) {
    const placeholders = personIds.map(() => "?").join(",");
    const leadSql = `SELECT fub_person_id, last_seen_assigned_user_id FROM leads WHERE fub_person_id IN (${placeholders})`;
    const lr = await env.DB.prepare(leadSql).bind(...personIds).all<LeadRow>();
    for (const row of lr.results ?? []) {
      leadByPerson.set(row.fub_person_id, row.last_seen_assigned_user_id);
    }
  }

  const aggByAgent = new Map<number, PerAgentAgg>();
  let tierConfirmed = 0;
  let tierSnapshot = 0;
  let tierInferred = 0;
  let unresolved = 0;

  for (const row of cohort) {
    const te = pickTeForCohort(
      row.fub_person_id,
      row.isa_user_id,
      fromIso,
      toIso,
      byPersonIsa,
    );
    const leadAssignee = leadByPerson.get(row.fub_person_id) ?? null;
    const { agentId, tier } = resolveAttributionForCohortRow(row.isa_user_id, te, leadAssignee);

    if (agentId == null) {
      unresolved++;
      continue;
    }
    if (tier === "confirmed") tierConfirmed++;
    else if (tier === "snapshot") tierSnapshot++;
    else tierInferred++;

    let cur = aggByAgent.get(agentId);
    if (!cur) {
      cur = { confirmed: 0, snapshot: 0, leadInferred: 0 };
      aggByAgent.set(agentId, cur);
    }
    if (tier === "confirmed") cur.confirmed++;
    else if (tier === "snapshot") cur.snapshot++;
    else cur.leadInferred++;
  }

  const distinctAgentsBeforeCut = aggByAgent.size;
  const totalAttributed = cohort.length - unresolved;

  const sortedAgents = [...aggByAgent.entries()].sort((a, b) => {
    const ta = a[1].confirmed + a[1].snapshot + a[1].leadInferred;
    const tb = b[1].confirmed + b[1].snapshot + b[1].leadInferred;
    return tb - ta || a[0] - b[0];
  });

  const n = sortedAgents.length;
  const displaySlots = receivingAgentDisplaySlots(n);
  const topAgents = sortedAgents.slice(0, Math.min(displaySlots, n));

  const agentIdsForNames = topAgents.map(([id]) => id);
  const namesById = new Map<number, string | null>();
  if (agentIdsForNames.length > 0) {
    const ph = agentIdsForNames.map(() => "?").join(",");
    const nr = await env.DB.prepare(
      `SELECT fub_user_id, name FROM isas WHERE fub_user_id IN (${ph})`,
    )
      .bind(...agentIdsForNames)
      .all<{ fub_user_id: number; name: string | null }>();
    for (const r of nr.results ?? []) {
      namesById.set(r.fub_user_id, r.name);
    }
  }

  const diagnostics: ReceivingAgentLeaderboardDiagnostics = {
    selectedIsaFilterCount: filterIsaIds.length,
    cohortTransferCount: cohort.length,
    tierConfirmedCount: tierConfirmed,
    tierSnapshotCount: tierSnapshot,
    tierInferredCount: tierInferred,
    unresolvedTransferCount: unresolved,
    distinctAgentsBeforeCut,
    displayedAgentRows: topAgents.length,
    topPercentCutoffRule: TOP_CUTOFF_RULE,
    totalAttributedTransfers: totalAttributed,
  };

  return {
    rows: topAgents.map(([agentId, a]) => ({
      agent_user_id: agentId,
      agent_name: namesById.get(agentId) ?? null,
      transfers_received: a.confirmed + a.snapshot + a.leadInferred,
      transfers_received_confirmed: a.confirmed,
      transfers_received_inferred: a.snapshot + a.leadInferred,
      pct_share_of_attributed:
        totalAttributed > 0
          ? (a.confirmed + a.snapshot + a.leadInferred) / totalAttributed
          : null,
      primary_attribution_tier: primaryTierFromAgg(a),
      transfers_per_day: null,
      acceptance_rate: null,
      trend_slope: null,
      trend_direction: null,
      sparkline: [],
    })),
    diagnostics,
  };
}

/** Fill pace / acceptance / sparklines from existing TE-based helpers (confirmed-path only). */
export function enrichAgentRowsWithPace(
  rows: AgentReceiveLeaderboardRow[],
  paceById: Map<number, { trend_slope: number | null; trend_direction: TrendDirection | null; sparkline: Array<number | null> }>,
  acceptance: Map<number, number | null>,
  days: number,
): AgentReceiveLeaderboardRow[] {
  return rows.map((r) => {
    const ap = paceById.get(r.agent_user_id);
    const tp = totalToDailyPace(r.transfers_received, days);
    return {
      ...r,
      transfers_per_day: tp,
      acceptance_rate: acceptance.get(r.agent_user_id) ?? null,
      trend_slope: ap?.trend_slope ?? null,
      trend_direction: ap?.trend_direction ?? null,
      sparkline: ap?.sparkline ?? [],
    };
  });
}
