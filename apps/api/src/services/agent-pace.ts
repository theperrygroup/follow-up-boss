/**
 * @file apps/api/src/services/agent-pace.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Per-receiving-agent daily-pace and trend computation. Mirrors
 * `services/pace.ts` so the agent leaderboard renders the same kind
 * of sparkline + arrow as the ISA leaderboard, and shares the same
 * normalization / OLS / rolling-mean helpers.
 *
 * Source of truth: `transfer_events` rows that landed on a real
 * receiving agent. We bucket by `agent_assigned_at` if present, and
 * fall back to `transferred_at` (consistent with how the existing
 * agent leaderboard SQL already counts a transfer).
 */

import type { Env } from "../env.js";
import type { TrendDirection } from "@fub-isa/shared/types";
import { countsToDailyPace } from "@fub-isa/shared/normalization";
import { bucketKey, DEFAULT_APP_TZ, enumerateBuckets, type Granularity } from "../lib/buckets.js";
import { classifyTrend, olsTrend, rollingMean, type Numlike } from "../lib/series.js";
import { loadSettings } from "./settings.js";

export interface AgentPaceRow {
  agent_user_id: number;
  trend_slope: number | null;
  trend_direction: TrendDirection | null;
  sparkline: Array<number | null>;
}

export interface ComputeAgentPaceInput {
  fromIso: string;
  toIso: string;
  granularity: Granularity;
  isaIds?: number[];
}

export async function computeAgentPace(
  env: Env,
  input: ComputeAgentPaceInput,
): Promise<{ buckets: string[]; rows: AgentPaceRow[] }> {
  const { fromIso, toIso, granularity } = input;
  const filterIsaIds = (input.isaIds ?? []).filter((id) => Number.isFinite(id));
  const tz = env.APP_TZ || DEFAULT_APP_TZ;
  const settings = await loadSettings(env);
  const smoothingWindow =
    granularity === "hour"
      ? settings.rollingAverageWindows.hour
      : settings.rollingAverageWindows.day;

  const params: Array<string | number> = [fromIso, toIso];
  let isaClause = "";
  if (filterIsaIds.length > 0) {
    const placeholders = filterIsaIds.map(() => "?").join(",");
    isaClause = ` AND te.isa_user_id IN (${placeholders})`;
    params.push(...filterIsaIds);
  }

  // Use COALESCE(agent_assigned_at, transferred_at) so we always have
  // a bucketable timestamp even when the transfer landed instantly.
  const sql = `
    SELECT te.transferred_to_agent_id AS agent_user_id,
           COALESCE(te.agent_assigned_at, te.transferred_at) AS occurred_at
    FROM transfer_events te
    INNER JOIN isas src
      ON src.fub_user_id = te.isa_user_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      AND te.transferred_to_agent_id IS NOT NULL
      ${isaClause}
  `;
  const raw = await env.DB.prepare(sql).bind(...params).all<{
    agent_user_id: number;
    occurred_at: string;
  }>();

  const buckets = enumerateBuckets(fromIso, toIso, granularity, tz);
  const bucketIndex = new Map<string, number>();
  for (let i = 0; i < buckets.length; i++) bucketIndex.set(buckets[i]!, i);

  const agents = new Map<number, number[]>();
  for (const row of raw.results ?? []) {
    const key = bucketKey(row.occurred_at, granularity, tz);
    const idx = bucketIndex.get(key);
    if (idx === undefined) continue;
    let counts = agents.get(row.agent_user_id);
    if (!counts) {
      counts = new Array(buckets.length).fill(0);
      agents.set(row.agent_user_id, counts);
    }
    counts[idx] = (counts[idx] ?? 0) + 1;
  }

  const xs = buckets.map((_, i) => i);
  const rows: AgentPaceRow[] = [];
  for (const [agentId, counts] of agents) {
    const rawPace: Numlike[] = counts.map((c) => (c === 0 ? null : c));
    const pacePerBucket = countsToDailyPace(rawPace, granularity);
    const smoothed = rollingMean(pacePerBucket, smoothingWindow);
    const trend = olsTrend(xs, pacePerBucket);
    rows.push({
      agent_user_id: agentId,
      trend_slope: trend?.slope ?? null,
      trend_direction: trendDirectionOrNullLocal(trend?.slope ?? null),
      sparkline: smoothed,
    });
  }

  return { buckets, rows };
}

/**
 * Acceptance rate per receiving agent: resolved transfers /
 * (resolved + monitoring + stale). Reads `transfer_events` rather
 * than only resolved rows so we can compute a real ratio rather than
 * always returning 100%.
 */
export async function computeAgentAcceptanceRates(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<Map<number, number | null>> {
  const filterIsaIds = isaIds.filter((id) => Number.isFinite(id));
  const params: Array<string | number> = [fromIso, toIso];
  let isaClause = "";
  if (filterIsaIds.length > 0) {
    const placeholders = filterIsaIds.map(() => "?").join(",");
    isaClause = ` AND te.isa_user_id IN (${placeholders})`;
    params.push(...filterIsaIds);
  }

  const sql = `
    SELECT te.transferred_to_agent_id AS agent_user_id,
           SUM(CASE WHEN te.status = 'resolved' THEN 1 ELSE 0 END) AS accepted,
           COUNT(*) AS total
    FROM transfer_events te
    INNER JOIN isas src
      ON src.fub_user_id = te.isa_user_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      AND te.transferred_to_agent_id IS NOT NULL
      ${isaClause}
    GROUP BY te.transferred_to_agent_id
  `;
  const raw = await env.DB.prepare(sql).bind(...params).all<{
    agent_user_id: number;
    accepted: number;
    total: number;
  }>();

  const out = new Map<number, number | null>();
  for (const row of raw.results ?? []) {
    if (!row.total || row.total <= 0) {
      out.set(row.agent_user_id, null);
      continue;
    }
    out.set(row.agent_user_id, row.accepted / row.total);
  }
  return out;
}

function trendDirectionOrNullLocal(slope: number | null): TrendDirection | null {
  const cls = classifyTrend(slope);
  if (cls === "unknown") return null;
  return cls;
}
