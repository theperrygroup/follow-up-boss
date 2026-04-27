/**
 * Shared pace/trend computation used by both `GET /api/stats/pace`
 * (the main chart) and `GET /api/stats/leaderboard` (the per-ISA
 * sparkline + trend column). Keeping it in one place is the linchpin
 * of the dashboard's "single source of truth" promise: every view
 * that surfaces a daily-pace number, sparkline, or trend slope is
 * computed from the same SQL, the same DST-safe bucketing, the same
 * normalization helpers, and the same OLS fit.
 */

import type { Env } from "../env.js";
import type {
  PaceSeries,
  TeamPaceSeries,
  TrendDirection,
} from "@fub-isa/shared/types";
import { countsToDailyPace } from "@fub-isa/shared/normalization";
import { bucketKey, enumerateBuckets, type Granularity } from "../lib/buckets.js";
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

export interface ComputePaceInput {
  fromIso: string;
  toIso: string;
  granularity: Granularity;
  isaIds?: number[];
}

export interface ComputePaceOutput {
  buckets: string[];
  series: PaceSeries[];
  team: TeamPaceSeries;
  smoothingWindow: number;
  settings: DashboardSettings;
}

export async function computeIsaPace(
  env: Env,
  input: ComputePaceInput,
): Promise<ComputePaceOutput> {
  const { fromIso, toIso, granularity } = input;
  const filterIsaIds = (input.isaIds ?? []).filter((id) => Number.isFinite(id));

  const tz = env.APP_TZ || "UTC";
  const settings = await loadSettings(env);
  const smoothingWindow =
    granularity === "hour"
      ? settings.rollingAverageWindows.hour
      : settings.rollingAverageWindows.day;

  const params: (string | number)[] = ["ISA_TRANSFER_SUCCESSFUL", fromIso, toIso];
  let filterClause = "";
  if (filterIsaIds.length > 0) {
    const placeholders = filterIsaIds.map(() => "?").join(",");
    filterClause = `AND te.isa_user_id IN (${placeholders})`;
    params.push(...filterIsaIds);
  }
  const sql = `
    SELECT te.occurred_at AS occurred_at,
           te.isa_user_id AS isa_user_id,
           i.name AS isa_name
    FROM tag_events te
    INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
    WHERE te.tag = ?
      AND te.occurred_at >= ?
      AND te.occurred_at < ?
      AND te.isa_user_id IS NOT NULL
      ${filterClause}
  `;
  const raw = await env.DB.prepare(sql).bind(...params).all<{
    occurred_at: string;
    isa_user_id: number;
    isa_name: string | null;
  }>();

  const buckets = enumerateBuckets(fromIso, toIso, granularity, tz);
  const bucketIndex = new Map<string, number>();
  for (let i = 0; i < buckets.length; i++) bucketIndex.set(buckets[i]!, i);

  const isas = new Map<number, { name: string | null; counts: number[] }>();
  for (const row of raw.results ?? []) {
    const key = bucketKey(row.occurred_at, granularity, tz);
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

  // Force-include any caller-requested ISA so leaderboard/legend ordering
  // remains stable when an ISA logged zero transfers in the window.
  if (filterIsaIds.length > 0) {
    for (const id of filterIsaIds) {
      if (!isas.has(id)) {
        isas.set(id, { name: null, counts: new Array(buckets.length).fill(0) });
      }
    }
  }

  const xs = buckets.map((_, i) => i);
  const series: PaceSeries[] = [];
  for (const [isaId, { name, counts }] of isas) {
    const rawPace: Numlike[] = counts.map((c) => (c === 0 ? null : c));
    const pacePerBucket = countsToDailyPace(rawPace, granularity);
    const smoothed = rollingMean(pacePerBucket, smoothingWindow);
    const trend = olsTrend(xs, pacePerBucket);
    series.push({
      isa_user_id: isaId,
      isa_name: name,
      raw: pacePerBucket,
      smoothed,
      trend: trendSeries(trend, buckets.length, xs),
      trendSlope: trend?.slope ?? null,
    });
  }

  series.sort((a, b) => {
    const an = a.isa_name ?? "";
    const bn = b.isa_name ?? "";
    if (an !== bn) return an < bn ? -1 : 1;
    return a.isa_user_id - b.isa_user_id;
  });

  const seriesMatrix = series.map((s) => s.raw);
  const median = percentileAcross(seriesMatrix, 0.5);
  const p25 = percentileAcross(seriesMatrix, 0.25);
  const p75 = percentileAcross(seriesMatrix, 0.75);
  const teamTrend = olsTrend(xs, median);

  const team: TeamPaceSeries = {
    median,
    p25,
    p75,
    trend: trendSeries(teamTrend, buckets.length, xs),
    trendSlope: teamTrend?.slope ?? null,
  };

  return { buckets, series, team, smoothingWindow, settings };
}

/** Map an OLS slope to a `TrendDirection | null` for UI consumption. */
export function trendDirectionOrNull(
  slope: number | null,
): TrendDirection | null {
  const cls = classifyTrend(slope);
  if (cls === "unknown") return null;
  return cls;
}
