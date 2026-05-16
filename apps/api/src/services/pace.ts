/**
 * @file apps/api/src/services/pace.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Shared pace/trend computation used by both `GET /api/stats/pace`
 * (the main chart) and `GET /api/stats/leaderboard` (the per-ISA
 * sparkline + trend column). Keeping it in one place is the linchpin
 * of the dashboard's "single source of truth" promise: every view
 * that surfaces a daily-pace number, sparkline, or trend slope is
 * computed from the same SQL, the same DST-safe bucketing, the same
 * normalization helpers, and the same OLS fit on the **math** series
 * (null when count is 0). For **daily** granularity only, per-ISA `raw` and
 * `smoothed` use a **display** series where 0 counts plot as 0 so the chart
 * shows a continuous line at the floor; team median / P25 / P75 and OLS
 * trend still use the math series so the team band does not collapse.
 */

import type { Env } from "../env.js";
import type {
  PaceChartMetric,
  PaceSeries,
  TeamPaceSeries,
  TrendDirection,
} from "@fub-isa/shared/types";
import { PACE_METRIC_TO_TAG } from "@fub-isa/shared";
import { countsToDailyPace } from "@fub-isa/shared/normalization";
import { bucketKey, DEFAULT_APP_TZ, enumerateBuckets, type Granularity } from "../lib/buckets.js";
import {
  classifyTrend,
  olsTrend,
  percentileAcross,
  rollingMean,
  trendSeries,
  type Numlike,
} from "../lib/series.js";
import { loadSettings } from "./settings.js";
import type { DashboardSettings } from "@fub-isa/shared/dashboard-config";
import { selectFirstOccurrenceRows } from "./tag-events-log.js";

export interface ComputePaceInput {
  fromIso: string;
  toIso: string;
  granularity: Granularity;
  isaIds?: number[];
  /** Default successful (leaderboard-aligned). */
  paceMetric?: PaceChartMetric;
}

export interface ComputePaceOutput {
  buckets: string[];
  series: PaceSeries[];
  team: TeamPaceSeries;
  smoothingWindow: number;
  settings: DashboardSettings;
  paceMetric: PaceChartMetric;
}

export async function computeIsaPace(
  env: Env,
  input: ComputePaceInput,
): Promise<ComputePaceOutput> {
  const { fromIso, toIso, granularity } = input;
  const paceMetric: PaceChartMetric = input.paceMetric ?? "successful";
  const tag = PACE_METRIC_TO_TAG[paceMetric];
  const filterIsaIds = (input.isaIds ?? []).filter((id) => Number.isFinite(id));

  const tz = env.APP_TZ || DEFAULT_APP_TZ;
  const settings = await loadSettings(env);
  const rawWindow =
    granularity === "hour"
      ? settings.rollingAverageWindows.hour
      : settings.rollingAverageWindows.day;
  /** Pace chart uses 3–5 bucket windows (manager readability); echoed in API JSON. */
  const smoothingWindow = Math.min(Math.max(rawWindow, 3), 5);

  // Source rows from `tag_event_log` under first-occurrence semantics so
  // a remove/re-add cycle cannot shift history into today's bucket. Require
  // `isas.active = 1` so series match Manage ISAs / chip UX (decisions.md).
  const rawRows = await selectFirstOccurrenceRows(
    env,
    { fromIso, toIso, tag },
    {
      isaIds: filterIsaIds,
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );

  const buckets = enumerateBuckets(fromIso, toIso, granularity, tz);
  const bucketIndex = new Map<string, number>();
  for (let i = 0; i < buckets.length; i++) bucketIndex.set(buckets[i]!, i);

  const isas = new Map<number, { name: string | null; counts: number[] }>();
  for (const row of rawRows) {
    if (row.isa_user_id == null) continue;
    const key = bucketKey(row.first_at, granularity, tz);
    const idx = bucketIndex.get(key);
    if (idx === undefined) continue;
    let bucket = isas.get(row.isa_user_id);
    if (!bucket) {
      bucket = { name: row.isa_name, counts: new Array(buckets.length).fill(0) };
      isas.set(row.isa_user_id, bucket);
    } else if (!bucket.name && row.isa_name) {
      bucket.name = row.isa_name;
    }
    bucket.counts[idx] = (bucket.counts[idx] ?? 0) + 1;
  }

  // Force-include the curated active roster (intersected with caller-requested
  // ISAs when supplied) so the chart legend matches the leaderboard rows
  // exactly: every chip-eligible ISA renders even with no activity in the
  // window. This keeps the "ISA Live Transfer Pace" chart reconciled with
  // the leaderboard's zero-fill behaviour (decisions.md 2026-04-27).
  const rosterToSeed = await loadActiveRosterForSeed(env, filterIsaIds);
  for (const { fub_user_id, name } of rosterToSeed) {
    const existing = isas.get(fub_user_id);
    if (!existing) {
      isas.set(fub_user_id, {
        name,
        counts: new Array(buckets.length).fill(0),
      });
    } else if (!existing.name && name) {
      existing.name = name;
    }
  }

  const xs = buckets.map((_, i) => i);

  type PaceBuildRow = {
    isa_user_id: number;
    isa_name: string | null;
    /** Null on zero counts — drives OLS trend + team percentiles (unchanged semantics). */
    mathPace: Numlike[];
    raw: Numlike[];
    smoothed: Numlike[];
    trend: Numlike[];
    trendSlope: number | null;
  };

  const pending: PaceBuildRow[] = [];
  for (const [isaId, { name, counts }] of isas) {
    const mathPace: Numlike[] = countsToDailyPace(
      counts.map((c) => (c === 0 ? null : c)),
      granularity,
    );
    const displayPace: Numlike[] =
      granularity === "day"
        ? countsToDailyPace(counts, "day")
        : mathPace;
    const smoothed = rollingMean(displayPace, smoothingWindow);
    const trendFit = olsTrend(xs, mathPace);
    pending.push({
      isa_user_id: isaId,
      isa_name: name,
      mathPace,
      raw: displayPace,
      smoothed,
      trend: trendSeries(trendFit, buckets.length, xs),
      trendSlope: trendFit?.slope ?? null,
    });
  }

  pending.sort((a, b) => {
    const an = a.isa_name ?? "";
    const bn = b.isa_name ?? "";
    if (an !== bn) return an < bn ? -1 : 1;
    return a.isa_user_id - b.isa_user_id;
  });

  const series: PaceSeries[] = pending.map((p) => ({
    isa_user_id: p.isa_user_id,
    isa_name: p.isa_name,
    raw: p.raw,
    smoothed: p.smoothed,
    trend: p.trend,
    trendSlope: p.trendSlope,
  }));

  const seriesMatrix = pending.map((p) => p.mathPace);
  const median = percentileAcross(seriesMatrix, 0.5);
  const p25 = percentileAcross(seriesMatrix, 0.25);
  const p75 = percentileAcross(seriesMatrix, 0.75);
  // `olsTrend` strictly requires `xs.length === ys.length`. When there
  // are no ISA series in the window, `percentileAcross` returns an
  // empty array (no max length to align against) and we have no team
  // signal to fit. Treat that as "no team trend" instead of throwing.
  const teamTrend = median.length === xs.length ? olsTrend(xs, median) : null;

  const team: TeamPaceSeries = {
    median,
    p25,
    p75,
    trend: trendSeries(teamTrend, buckets.length, xs),
    trendSlope: teamTrend?.slope ?? null,
  };

  return { buckets, series, team, smoothingWindow, settings, paceMetric };
}

/** Map an OLS slope to a `TrendDirection | null` for UI consumption. */
export function trendDirectionOrNull(
  slope: number | null,
): TrendDirection | null {
  const cls = classifyTrend(slope);
  if (cls === "unknown") return null;
  return cls;
}

/**
 * Loads the curated active roster (rows in `isas` with `active = 1`).
 * When `filterIsaIds` is non-empty, the returned set is `active ∩ filterIsaIds`
 * so chip-driven views never seed unrelated ISAs.
 */
async function loadActiveRosterForSeed(
  env: Env,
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
  const r = await env.DB.prepare(sql)
    .bind(...binds)
    .all<{ fub_user_id: number; name: string | null }>();
  return r.results ?? [];
}
