import { useEffect, useMemo, useState } from "react";
import type { HourlyHeatmapResponse } from "@fub-isa/shared/types";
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
 * `APP_TZ`. Cell color encodes the count (relative to the hottest
 * cell visible). A small triangle in the corner of each cell shows
 * the OLS trend for that (ISA, hour) pair across the visible range.
 *
 * Metric toggle: successful transfers vs workflow tag touches (server-side);
 * ISA filter follows dashboard chips.
 */
export function HourlyHeatmap({ fromIso, toIso, isaIds }: Props) {
  const [metric, setMetric] = useState<"successful" | "touches">("successful");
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
      for (const h of VISIBLE_HOURS) {
        const c = row.cells[h];
        if (c && c.count > m) m = c.count;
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
            onChange={(e) =>
              setMetric(e.target.value === "touches" ? "touches" : "successful")
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
          >
            <option value="successful">Successful transfers</option>
            <option value="touches">All tag touches</option>
          </select>
        </div>
      </div>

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
                  <th className="px-2 py-1 text-right text-[10px] font-medium text-slate-400">
                    Total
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
                            <span className="tabular-nums">
                              {cell.count > 0 ? cell.count : ""}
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

function cellBg(intensity: number): string {
  if (intensity <= 0) return "#0f172a";
  const alpha = Math.min(0.85, 0.1 + intensity * 0.75);
  return `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
}

function textColor(intensity: number): string {
  return intensity > 0.55 ? "#0f172a" : "#e2e8f0";
}

function tooltip(
  cell: { hour: number; count: number; trend_slope: number | null },
  metric: "successful" | "touches",
): string {
  const slope =
    cell.trend_slope === null ? "n/a" : `${cell.trend_slope.toFixed(3)}/day`;
  const kind =
    metric === "successful"
      ? "successful transfers"
      : "workflow tag touches";
  return `${pad(cell.hour)}:00 — ${cell.count} ${kind}\nTrend slope: ${slope}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}
