/**
 * @file apps/api/src/services/heatmap.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Hourly heatmap data: rows = ISAs, columns = hour-of-day (0..23),
 * values = transfer/touch counts in the supplied window. Each cell
 * also carries an OLS trend slope and direction so the UI can render
 * a tiny up/down/flat triangle that summarizes whether that
 * (isa, hour) pair has been improving or declining across the
 * range's calendar days.
 *
 * All bucketing is done in `APP_TZ` so DST transitions in
 * "America/Denver" (the default tz) don't double-count or skip the
 * 1am/2am hour. Each daily count is computed independently per
 * (isa, day, hour) and the trend is fit on the resulting per-day
 * series — i.e. a slope of 0.05 means "this ISA has been adding
 * 0.05 transfers per day to that hour over the window."
 */

import type { Env } from "../env.js";
import type { HeatmapMetric, TrendDirection } from "@fub-isa/shared/types";
import { METRIC_TO_TAGS } from "@fub-isa/shared";
import { DEFAULT_APP_TZ } from "../lib/buckets.js";
import { classifyTrend, olsTrend, type Numlike } from "../lib/series.js";
import { loadSettings } from "./settings.js";
import {
  selectFirstOccurrenceRows,
  type FirstOccurrenceRow,
} from "./tag-events-log.js";

export type { HeatmapMetric };
export { METRIC_TO_TAGS };

export interface HeatmapCell {
  hour: number;
  count: number;
  trend_slope: number | null;
  trend_direction: TrendDirection | null;
}

export interface HeatmapRow {
  isa_user_id: number;
  isa_name: string | null;
  total: number;
  cells: HeatmapCell[];
}

export interface HeatmapResponse {
  from: string;
  to: string;
  metric: HeatmapMetric;
  /** Total contributions per hour across all returned ISAs. */
  hour_totals: number[];
  rows: HeatmapRow[];
  /** Settings echo so the UI can render thresholds if it wants. */
  settings: { minDailyTransfers: number; targetDailyTransfers: number };
}

export interface HeatmapInput {
  fromIso: string;
  toIso: string;
  metric: HeatmapMetric;
  isaIds?: number[];
}

export async function computeHourlyHeatmap(
  env: Env,
  input: HeatmapInput,
): Promise<HeatmapResponse> {
  const tz = env.APP_TZ || DEFAULT_APP_TZ;
  const settings = await loadSettings(env);
  const filterIsaIds = (input.isaIds ?? []).filter((id) => Number.isFinite(id));

  // Sourced from `tag_event_log` under first-occurrence semantics so a
  // remove/re-add cycle on a historical tag can't shift the cell into
  // today's hour. `METRIC_TO_TAGS` maps each dropdown value to the exact
  // tag (per-KPI) or tag list (`all` = every `ISA_TAG`, `touches` = the
  // four workflow tags) that `selectFirstOccurrenceRows` should filter on.
  const tagFilter = METRIC_TO_TAGS[input.metric] ?? METRIC_TO_TAGS.successful;
  const rawRows: FirstOccurrenceRow[] = await selectFirstOccurrenceRows(
    env,
    {
      fromIso: input.fromIso,
      toIso: input.toIso,
      ...tagFilter,
    },
    {
      isaIds: filterIsaIds,
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );

  // Per (isaId, hour) -> aggregate count, plus per-day count keyed by
  // local-day so we can fit a slope across days.
  interface AccCell {
    count: number;
    perDay: Map<string, number>;
  }
  const isas = new Map<
    number,
    { name: string | null; cells: Map<number, AccCell> }
  >();

  const days = enumerateLocalDays(input.fromIso, input.toIso, tz);
  const dayIndex = new Map<string, number>();
  for (let i = 0; i < days.length; i++) dayIndex.set(days[i]!, i);

  const hourFmt = getHourFormatter(tz);
  for (const row of rawRows) {
    if (row.isa_user_id == null) continue;
    const { hour, day } = extractHourAndDay(hourFmt, row.first_at);
    if (hour < 0 || hour > 23) continue;
    let isa = isas.get(row.isa_user_id);
    if (!isa) {
      isa = { name: row.isa_name, cells: new Map() };
      isas.set(row.isa_user_id, isa);
    } else if (!isa.name && row.isa_name) {
      isa.name = row.isa_name;
    }
    let cell = isa.cells.get(hour);
    if (!cell) {
      cell = { count: 0, perDay: new Map() };
      isa.cells.set(hour, cell);
    }
    cell.count += 1;
    if (day) {
      cell.perDay.set(day, (cell.perDay.get(day) ?? 0) + 1);
    }
  }

  // Always include the requested ISAs even when they had zero rows.
  if (filterIsaIds.length > 0) {
    for (const id of filterIsaIds) {
      if (!isas.has(id)) {
        isas.set(id, { name: null, cells: new Map() });
      }
    }
  }

  const xs = days.map((_, i) => i);
  const rows: HeatmapRow[] = [];
  const hourTotals = new Array<number>(24).fill(0);

  for (const [isaId, { name, cells }] of isas) {
    const out: HeatmapCell[] = [];
    let total = 0;
    for (let h = 0; h < 24; h++) {
      const cell = cells.get(h);
      const count = cell?.count ?? 0;
      total += count;
      hourTotals[h] = (hourTotals[h] ?? 0) + count;

      if (!cell || days.length < 2) {
        out.push({
          hour: h,
          count,
          trend_slope: null,
          trend_direction: null,
        });
        continue;
      }
      const ys: Numlike[] = days.map((d) => cell.perDay.get(d) ?? 0);
      const trend = olsTrend(xs, ys);
      const slope = trend?.slope ?? null;
      out.push({
        hour: h,
        count,
        trend_slope: slope,
        trend_direction: directionOrNull(slope),
      });
    }

    rows.push({
      isa_user_id: isaId,
      isa_name: name,
      total,
      cells: out,
    });
  }

  rows.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    const an = a.isa_name ?? "";
    const bn = b.isa_name ?? "";
    if (an !== bn) return an < bn ? -1 : 1;
    return a.isa_user_id - b.isa_user_id;
  });

  return {
    from: input.fromIso,
    to: input.toIso,
    metric: input.metric,
    hour_totals: hourTotals,
    rows,
    settings: {
      minDailyTransfers: settings.thresholds.minDailyTransfers,
      targetDailyTransfers: settings.thresholds.targetDailyTransfers,
    },
  };
}

const hourFormatterCache = new Map<string, Intl.DateTimeFormat>();
function getHourFormatter(tz: string): Intl.DateTimeFormat {
  let f = hourFormatterCache.get(tz);
  if (f) return f;
  f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  });
  hourFormatterCache.set(tz, f);
  return f;
}

function extractHourAndDay(
  fmt: Intl.DateTimeFormat,
  iso: string,
): { hour: number; day: string | null } {
  const d = new Date(iso);
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const y = parts.year;
  const m = parts.month;
  const day = parts.day;
  const hour = parts.hour;
  if (!y || !m || !day || !hour) return { hour: -1, day: null };
  const h = hour === "24" ? 0 : Number.parseInt(hour, 10);
  return { hour: h, day: `${y}-${m}-${day}` };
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
  // Step by 6h (always smaller than 24h) and emit on day-key change.
  const step = 6 * 60 * 60_000;
  while (cursor < toMs) {
    const parts: Record<string, string> = {};
    for (const p of f.formatToParts(new Date(cursor))) {
      if (p.type !== "literal") parts[p.type] = p.value;
    }
    if (parts.year && parts.month && parts.day) {
      const key = `${parts.year}-${parts.month}-${parts.day}`;
      if (key !== last) {
        out.push(key);
        last = key;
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
