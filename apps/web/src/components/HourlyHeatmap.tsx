/**
 * @file apps/web/src/components/HourlyHeatmap.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useMemo, useState } from "react";
import {
  HEATMAP_METRIC_SELECT_STRUCTURE,
  HEATMAP_METRIC_VALUES,
  heatmapMetricKindLabel,
} from "@fub-isa/shared";
import type { HeatmapMetric, HourlyHeatmapResponse } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

interface Props {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

/** Display-only slice (Mountain working-day window); API still buckets 0–23. */
const HEATMAP_DISPLAY_HOUR_START = 8;
const HEATMAP_DISPLAY_HOUR_END = 20;

const VISIBLE_HOURS = Array.from(
  { length: HEATMAP_DISPLAY_HOUR_END - HEATMAP_DISPLAY_HOUR_START + 1 },
  (_, i) => HEATMAP_DISPLAY_HOUR_START + i,
);

/**
 * Hourly productivity heatmap. Rows = ISAs, columns = hour-of-day in
 * `APP_TZ`. Cell color intensity scales to the max count across all
 * 24 hours (display still shows 8–20 only). A small triangle in each
 * cell shows the OLS trend for that (ISA, hour) pair across the range.
 *
 * Metric selector options come from `@fub-isa/shared` (`HEATMAP_METRIC_SELECT_STRUCTURE`)
 * so labels stay aligned with KPI tooltips; values match `/api/stats/hourly-heatmap`
 * `metric=`. ISA filter follows dashboard chips.
 */
export function HourlyHeatmap({ fromIso, toIso, isaIds }: Props) {
  const [metric, setMetric] = useState<HeatmapMetric>("successful");
  const [data, setData] = useState<HourlyHeatmapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api
      .hourlyHeatmap({ from: fromIso, to: toIso, isaIds, metric })
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso, isaIds.join(","), metric]);

  const hottest = useMemo(() => {
    if (!data) return 0;
    let m = 0;
    for (const row of data.rows) {
      for (const cell of row.cells) {
        if (cell.count > m) m = cell.count;
      }
    }
    return m;
  }, [data]);

  const visibleHourTotals = useMemo(() => {
    if (!data) return [];
    return VISIBLE_HOURS.map((h) => data.hour_totals[h] ?? 0);
  }, [data]);

  const visibleGrandTotal = useMemo(
    () => visibleHourTotals.reduce((a, b) => a + b, 0),
    [visibleHourTotals],
  );

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 p-3">
        <div className="text-sm font-medium text-slate-200">
          ISA productivity by hour-of-day
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <label htmlFor="hm-metric" className="uppercase tracking-wider">
            Metric
          </label>
          <select
            id="hm-metric"
            value={metric}
            onChange={(e) => {
              const v = e.target.value as HeatmapMetric;
              setMetric(HEATMAP_METRIC_VALUES.has(v) ? v : "successful");
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
          >
            {HEATMAP_METRIC_SELECT_STRUCTURE.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <p className="border-b border-slate-800 px-3 pb-3 text-[11px] leading-snug text-slate-500">
        Counts are first tag occurrence per lead in the date range, roster-scoped to{" "}
        <span className="text-slate-400">active ISAs only</span> (
        <code className="rounded bg-slate-950 px-1 text-[10px]">isas.active = 1</code>
        ). <span className="text-slate-400">All KPIs</span> sums events across all seven
        KPI tags (one lead can count toward multiple tags). Dashboard KPI tiles use a
        broader roster scope, so hourly totals can differ from tile counts when credits
        involve inactive roster rows. Cell <span className="text-slate-400">color intensity</span>{" "}
        uses the busiest cell across <span className="text-slate-400">all 24 hours</span> (not
        only the 8–20 columns shown), so peaks outside this window can mute visible contrast.
      </p>

      <div className="relative overflow-x-auto p-3">
        {loading && !data && (
          <div className="h-48 animate-pulse rounded bg-slate-900" />
        )}
        {loading && data && (
          <div
            className="absolute right-4 top-2 z-10 rounded border border-slate-600 bg-slate-900/90 px-2 py-0.5 text-[10px] text-slate-300"
            aria-live="polite"
          >
            Updating…
          </div>
        )}
        {error && (
          <div className="p-4 text-sm text-rose-400">Heatmap error: {error}</div>
        )}
        {data && data.rows.length === 0 && (
          <div className="p-6 text-center text-sm text-slate-500">
            No activity in this range yet.
          </div>
        )}
        {data && data.rows.length > 0 && (
          <div className="inline-block min-w-max max-w-full">
            <table className="text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-20 min-w-[10rem] max-w-[16rem] bg-slate-900 px-2 py-1 text-left align-bottom text-[10px] font-medium text-slate-400 shadow-[4px_0_12px_rgba(15,23,42,0.85)]">
                    ISA
                  </th>
                  {VISIBLE_HOURS.map((h) => (
                    <th
                      key={h}
                      className="w-9 min-w-[2.25rem] px-0.5 py-1 text-center text-[10px] font-medium text-slate-500"
                    >
                      {h}
                    </th>
                  ))}
                  <th
                    className="px-2 py-1 text-right text-[10px] font-medium text-slate-400"
                    title="Sum of counts for displayed hours only (8–20)."
                  >
                    Σ 8–20
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const label = row.isa_name ?? `User #${row.isa_user_id}`;
                  const rowVisibleTotal = VISIBLE_HOURS.reduce(
                    (s, h) => s + (row.cells[h]?.count ?? 0),
                    0,
                  );
                  return (
                    <tr key={row.isa_user_id}>
                      <td
                        title={label}
                        className="sticky left-0 z-20 min-w-[10rem] max-w-[16rem] whitespace-normal break-words bg-slate-900 px-2 py-1 align-top text-xs leading-snug text-slate-200 shadow-[4px_0_12px_rgba(15,23,42,0.85)]"
                      >
                        {label}
                      </td>
                      {VISIBLE_HOURS.map((h) => {
                        const cell = row.cells[h]!;
                        const intensity =
                          hottest > 0 ? cell.count / hottest : 0;
                        return (
                          <td
                            key={h}
                            title={tooltip(cell, metric)}
                            className="relative h-7 min-w-[2.25rem] px-0 text-center align-middle text-[10px]"
                            style={{
                              background: cellBg(intensity),
                              color: textColor(intensity),
                            }}
                          >
                            <span
                              className={`tabular-nums ${cell.count === 0 ? "text-slate-600" : ""}`}
                            >
                              {cell.count}
                            </span>
                            <TrendTriangle
                              direction={cell.trend_direction}
                              slope={cell.trend_slope}
                            />
                          </td>
                        );
                      })}
                      <td className="px-2 py-1 text-right text-xs font-semibold tabular-nums text-slate-200">
                        {rowVisibleTotal}
                      </td>
                    </tr>
                  );
                })}

                <tr>
                  <td className="sticky left-0 z-20 bg-slate-900 px-2 py-1 text-xs text-slate-400 shadow-[4px_0_12px_rgba(15,23,42,0.85)]">
                    Hour total
                  </td>
                  {visibleHourTotals.map((t, i) => (
                    <td
                      key={VISIBLE_HOURS[i]}
                      className="px-0.5 py-1 text-center text-xs text-slate-300 tabular-nums"
                    >
                      {t}
                    </td>
                  ))}
                  <td className="px-2 py-1 text-right text-xs font-semibold tabular-nums text-slate-300">
                    {visibleGrandTotal}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function TrendTriangle({
  direction,
  slope,
}: {
  direction: "up" | "down" | "flat" | null;
  slope: number | null;
}) {
  if (!direction || direction === "flat") return null;
  const title = `slope ${slope === null ? "?" : slope.toFixed(3)}/day`;
  const color = direction === "up" ? "#34d399" : "#fb7185";
  return (
    <span
      title={title}
      aria-hidden
      className="absolute right-0.5 top-0.5"
      style={{ color, fontSize: 8, lineHeight: 1 }}
    >
      {direction === "up" ? "▲" : "▼"}
    </span>
  );
}

/** Slate → sky sequential ramp (DV-007): easier to read than green-only for many color-vision types. */
function cellBg(intensity: number): string {
  if (intensity <= 0) return "#0f172a";
  const t = Math.min(1, 0.12 + intensity * 0.78);
  const r = Math.round(15 + (14 - 15) * t);
  const g = Math.round(23 + (165 - 23) * t);
  const b = Math.round(42 + (233 - 42) * t);
  return `rgb(${r},${g},${b})`;
}

function textColor(intensity: number): string {
  return intensity > 0.48 ? "#f8fafc" : "#cbd5e1";
}

function tooltip(
  cell: { hour: number; count: number; trend_slope: number | null },
  metric: HeatmapMetric,
): string {
  const slope =
    cell.trend_slope === null ? "n/a" : `${cell.trend_slope.toFixed(3)}/day`;
  const kind = heatmapMetricKindLabel(metric);
  return `${pad(cell.hour)}:00 — ${cell.count} ${kind}\nTrend slope: ${slope}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}
