import { useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PaceResponse, PaceSeries } from "@fub-isa/shared/types";
import { formatBucket } from "../lib/dates.js";
import { colorForIsa } from "./paceChartColors.js";

export { colorForIsa } from "./paceChartColors.js";

interface Props {
  data: PaceResponse | null;
  loading: boolean;
}

interface Row {
  bucket: string;
  bandRedHigh: number;
  bandYellowHigh: number;
  bandGreenHigh: number;
  teamMedian: number | null;
  p25: number | null;
  p75: number | null;
  pBand: [number, number] | null;
  teamTrend: number | null;
  [seriesKey: string]: unknown;
}

/**
 * "ISA Live Transfer Pace" — main chart.
 *
 * Background is split into red (below minimum), yellow (minimum→target)
 * and green (≥target) bands so management can spot below-standard ISAs
 * at a glance. A grey area shows the team P25→P75 corridor at each
 * bucket; a heavy white line is the team median, and a dashed white
 * line is the team-median trendline.
 *
 * Per-ISA defaults: smoothed lines only; raw and trend are optional toggles.
 * With more than eight ISA series, only the top eight by total smoothed pace
 * render until the user chooses Show all.
 *
 * Raw is thin solid, smoothed thicker, trend dashed. No interpolation of nulls
 * (Recharts connectNulls=false) so gaps stay honest.
 *
 * The y-axis unit is always "transfers per day" — `countsToDailyPace`
 * (`packages/shared/src/normalization.ts`) on the server has already
 * normalized hour buckets to a 24x rate, so the only thing the
 * granularity selector changes is x-axis density.
 */
const LS_RAW = "paceChart.showRaw";
const LS_TREND = "paceChart.showTrend";

function readStoredBool(key: string, defaultVal: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    /* ignore */
  }
  return defaultVal;
}

function totalSmoothedVolume(s: PaceSeries): number {
  let t = 0;
  for (const v of s.smoothed) {
    if (typeof v === "number" && !Number.isNaN(v)) t += v;
  }
  return t;
}

const MAX_DEFAULT_ISA_LINES = 8;

export function TransferPaceChart({ data, loading }: Props) {
  const transformed = useMemo(() => (data ? transform(data) : null), [data]);

  const [showRaw, setShowRaw] = useState(() => readStoredBool(LS_RAW, false));
  const [showTrend, setShowTrend] = useState(() => readStoredBool(LS_TREND, false));
  const [showAllSeries, setShowAllSeries] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(LS_RAW, showRaw ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [showRaw]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_TREND, showTrend ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [showTrend]);

  useEffect(() => {
    setShowAllSeries(false);
  }, [data?.from, data?.to]);

  const displaySeries = useMemo(() => {
    if (!data?.series.length) return [];
    if (data.series.length <= MAX_DEFAULT_ISA_LINES || showAllSeries) {
      return data.series;
    }
    return [...data.series]
      .sort((a, b) => totalSmoothedVolume(b) - totalSmoothedVolume(a))
      .slice(0, MAX_DEFAULT_ISA_LINES);
  }, [data?.series, showAllSeries]);

  const seriesTruncated =
    !!data &&
    data.series.length > MAX_DEFAULT_ISA_LINES &&
    !showAllSeries;

  if (loading || !data || !transformed) {
    return (
      <div className="h-80 rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
    );
  }
  if (transformed.rows.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 text-sm text-slate-500">
        No transfers in the selected range.
      </div>
    );
  }

  const { rows, yMax } = transformed;
  const { thresholds, granularity } = data;
  const stretch = thresholds.stretchDailyTransfers;
  const exceptional = thresholds.exceptionalDailyTransfers;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
        <span className="font-medium text-slate-500">Series:</span>
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            className="rounded border-slate-600 bg-slate-800"
            checked={showRaw}
            onChange={(e) => setShowRaw(e.target.checked)}
          />
          Raw
        </label>
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            className="rounded border-slate-600 bg-slate-800"
            checked={showTrend}
            onChange={(e) => setShowTrend(e.target.checked)}
          />
          Trend
        </label>
        {seriesTruncated && (
          <button
            type="button"
            className="rounded border border-slate-600 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
            onClick={() => setShowAllSeries(true)}
          >
            Show all {data.series.length} ISAs
          </button>
        )}
        {showAllSeries && data.series.length > MAX_DEFAULT_ISA_LINES && (
          <button
            type="button"
            className="rounded border border-slate-600 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
            onClick={() => setShowAllSeries(false)}
          >
            Top {MAX_DEFAULT_ISA_LINES} only
          </button>
        )}
      </div>
      {seriesTruncated && (
        <p className="mb-2 text-xs text-slate-500">
          Showing top {MAX_DEFAULT_ISA_LINES} ISAs by smoothed volume in range (toggle above to
          expand).
        </p>
      )}
      <ResponsiveContainer width="100%" height={360}>
        <ComposedChart data={rows} margin={{ top: 16, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
          <XAxis
            dataKey="bucket"
            stroke="#94a3b8"
            tickFormatter={(v: string) => formatBucket(v, granularity)}
            tick={{ fontSize: 11 }}
          />
          <YAxis
            stroke="#94a3b8"
            tick={{ fontSize: 11 }}
            domain={[0, yMax]}
            label={{
              value: "transfers / day",
              angle: -90,
              position: "insideLeft",
              fill: "#94a3b8",
              fontSize: 11,
              dy: 60,
            }}
          />

          {/* Performance bands. Drawn as ReferenceAreas so they sit
              behind every series and tooltip without contributing to the
              hover legend. */}
          <ReferenceArea
            y1={0}
            y2={thresholds.minDailyTransfers}
            fill="#7f1d1d"
            fillOpacity={0.18}
            ifOverflow="visible"
          />
          <ReferenceArea
            y1={thresholds.minDailyTransfers}
            y2={thresholds.targetDailyTransfers}
            fill="#854d0e"
            fillOpacity={0.18}
            ifOverflow="visible"
          />
          <ReferenceArea
            y1={thresholds.targetDailyTransfers}
            y2={yMax}
            fill="#14532d"
            fillOpacity={0.18}
            ifOverflow="visible"
          />

          {/* Team P25-P75 corridor. */}
          <Area
            type="monotone"
            dataKey="pBand"
            stroke="none"
            fill="#94a3b8"
            fillOpacity={0.18}
            name="Team P25–P75"
            isAnimationActive={false}
            connectNulls={false}
          />
          {/* Team median + trendline. */}
          <Line
            type="monotone"
            dataKey="teamMedian"
            stroke="#e2e8f0"
            strokeWidth={2}
            dot={false}
            name="Team median"
            isAnimationActive={false}
            connectNulls={false}
          />
          <Line
            type="monotone"
            dataKey="teamTrend"
            stroke="#cbd5e1"
            strokeWidth={1}
            strokeDasharray="6 4"
            dot={false}
            name="Team trend"
            isAnimationActive={false}
            connectNulls={false}
          />

          {/* Stretch and exceptional reference lines, only when within domain. */}
          {stretch <= yMax && (
            <ReferenceLine
              y={stretch}
              stroke="#22c55e"
              strokeDasharray="4 4"
              label={{
                value: `Stretch ${stretch}/d`,
                position: "right",
                fill: "#22c55e",
                fontSize: 10,
              }}
              ifOverflow="visible"
            />
          )}
          {exceptional <= yMax && (
            <ReferenceLine
              y={exceptional}
              stroke="#facc15"
              strokeDasharray="4 4"
              label={{
                value: `Exceptional ${exceptional}/d`,
                position: "right",
                fill: "#facc15",
                fontSize: 10,
              }}
              ifOverflow="visible"
            />
          )}

          {/* Per-ISA: raw + smoothed + trend. We flatten into an array
              of <Line> elements (rather than wrapping each ISA's three
              lines in a Fragment) because Recharts walks its direct
              children to discover series — fragments confuse the
              animation/legend bookkeeping in some versions. */}
          {displaySeries.flatMap((s) => {
            const color = colorForIsa(s.isa_user_id);
            const label = s.isa_name ?? `User #${s.isa_user_id}`;
            const lines: ReactElement[] = [];
            if (showRaw) {
              lines.push(
                <Line
                  key={`${s.isa_user_id}-raw`}
                  type="monotone"
                  dataKey={`raw:${s.isa_user_id}`}
                  stroke={color}
                  strokeWidth={1}
                  strokeOpacity={0.4}
                  dot={false}
                  name={`${label} · raw`}
                  isAnimationActive={false}
                  connectNulls={false}
                />,
              );
            }
            lines.push(
              <Line
                key={`${s.isa_user_id}-smoothed`}
                type="monotone"
                dataKey={`smoothed:${s.isa_user_id}`}
                stroke={color}
                strokeWidth={2.5}
                dot={false}
                name={`${label} · smoothed`}
                isAnimationActive={false}
                connectNulls={false}
              />,
            );
            if (showTrend) {
              lines.push(
                <Line
                  key={`${s.isa_user_id}-trend`}
                  type="monotone"
                  dataKey={`trend:${s.isa_user_id}`}
                  stroke={color}
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  name={`${label} · trend`}
                  isAnimationActive={false}
                  connectNulls={false}
                />,
              );
            }
            return lines;
          })}

          <Tooltip
            contentStyle={{
              backgroundColor: "#0f172a",
              border: "1px solid #1e293b",
              borderRadius: 8,
              fontSize: 12,
            }}
            labelFormatter={(v: string) => formatBucket(v, granularity)}
            formatter={(value: unknown, name: string) => {
              if (value === null || value === undefined) return ["—", name];
              if (typeof value === "number") return [value.toFixed(2), name];
              return [String(value), name];
            }}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function transform(data: PaceResponse): {
  rows: Row[];
  series: PaceSeries[];
  yMax: number;
} {
  const rows: Row[] = data.buckets.map((bucket, i) => {
    const p25 = data.team.p25[i] ?? null;
    const p75 = data.team.p75[i] ?? null;
    const row: Row = {
      bucket,
      bandRedHigh: data.thresholds.minDailyTransfers,
      bandYellowHigh: data.thresholds.targetDailyTransfers,
      bandGreenHigh: data.thresholds.exceptionalDailyTransfers,
      teamMedian: data.team.median[i] ?? null,
      p25,
      p75,
      pBand: p25 !== null && p75 !== null ? [p25, p75] : null,
      teamTrend: data.team.trend[i] ?? null,
    };
    for (const s of data.series) {
      row[`raw:${s.isa_user_id}`] = s.raw[i] ?? null;
      row[`smoothed:${s.isa_user_id}`] = s.smoothed[i] ?? null;
      row[`trend:${s.isa_user_id}`] = s.trend[i] ?? null;
    }
    return row;
  });

  let yMax = data.thresholds.exceptionalDailyTransfers + 1;
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      const v = r[k];
      if (typeof v === "number" && v > yMax) yMax = v;
    }
    if (Array.isArray(r.pBand)) {
      const top = r.pBand[1];
      if (typeof top === "number" && top > yMax) yMax = top;
    }
  }
  yMax = Math.ceil(yMax * 1.05);

  return { rows, series: data.series, yMax };
}
