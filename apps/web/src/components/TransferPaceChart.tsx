import { useMemo, type ReactElement } from "react";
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
import type { DashboardThresholds } from "@fub-isa/shared/dashboard-config";
import { formatBucket } from "../lib/dates.js";
import { colorForIsa } from "./paceChartColors.js";

export { colorForIsa } from "./paceChartColors.js";

interface Props {
  data: PaceResponse | null;
  loading: boolean;
}

interface ChartRow {
  bucket: string;
  teamMedian: number | null;
  p25: number | null;
  p75: number | null;
  pBand: [number, number] | null;
  teamTrend: number | null;
  [seriesKey: string]: unknown;
}

/**
 * ISA Live Transfer Pace — single chart: daily pace on Y, time buckets on X.
 * Raw (thin, low opacity) + smoothed (thicker) per ISA; bold team median;
 * P25–P75 band; performance zones from thresholds. No interpolation of nulls.
 */
export function TransferPaceChart({ data, loading }: Props) {
  const transformed = useMemo(() => (data ? transform(data) : null), [data]);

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
  const { thresholds, granularity, series, smoothingWindow } = data;
  const stretch = thresholds.stretchDailyTransfers;
  const exceptional = thresholds.exceptionalDailyTransfers;

  const isaLines = series.flatMap((s) => {
    const color = colorForIsa(s.isa_user_id);
    const label = s.isa_name ?? `User #${s.isa_user_id}`;
    const out: ReactElement[] = [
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
    ];
    return out;
  });

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <p className="mb-2 text-xs text-slate-500">
        Rolling average: {smoothingWindow} bucket{smoothingWindow === 1 ? "" : "s"} · All series
        are transfers/day (hourly buckets scaled on the server).
      </p>
      <ResponsiveContainer width="100%" height={380}>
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
              value: "Daily transfer pace",
              angle: -90,
              position: "insideLeft",
              fill: "#94a3b8",
              fontSize: 11,
              dy: 72,
            }}
          />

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

          <Area
            type="monotone"
            dataKey="pBand"
            stroke="none"
            fill="#94a3b8"
            fillOpacity={0.22}
            name="Team P25–P75"
            isAnimationActive={false}
            connectNulls={false}
          />

          {isaLines}

          <Line
            type="monotone"
            dataKey="teamMedian"
            stroke="#fafafa"
            strokeWidth={3}
            dot={false}
            name="Team median"
            isAnimationActive={false}
            connectNulls={false}
          />

          {stretch <= yMax && (
            <ReferenceLine
              y={stretch}
              stroke="#64748b"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
              label={{
                value: `${stretch}`,
                position: "right",
                fill: "#64748b",
                fontSize: 9,
              }}
              ifOverflow="visible"
            />
          )}
          {exceptional <= yMax && (
            <ReferenceLine
              y={exceptional}
              stroke="#64748b"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
              label={{
                value: `${exceptional}`,
                position: "right",
                fill: "#64748b",
                fontSize: 9,
              }}
              ifOverflow="visible"
            />
          )}

          <Tooltip
            shared={false}
            content={({ active, payload, label }) => (
              <PaceTooltipContent
                active={active}
                payload={payload}
                label={label}
                rows={rows}
                granularity={granularity}
                thresholds={thresholds}
                paceSeries={series}
              />
            )}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function pacePerformanceLabel(
  val: number | null | undefined,
  t: DashboardThresholds,
): string {
  if (val == null || Number.isNaN(val)) return "No data";
  if (val < t.minDailyTransfers) return "Below minimum standard";
  if (val < t.targetDailyTransfers) return "Below target (within yellow zone)";
  return "At or above target (green zone)";
}

function paceTeamBandLabel(
  val: number | null | undefined,
  row: ChartRow,
): string {
  if (val == null || Number.isNaN(val)) return "—";
  const p25 = row.p25;
  const p75 = row.p75;
  if (p25 != null && val < p25) return "Below team P25";
  if (p75 != null && val > p75) return "Above team P75";
  if (p25 != null && p75 != null && val >= p25 && val <= p75) {
    return "Between team P25 and P75";
  }
  return "—";
}

function PaceTooltipContent({
  active,
  payload,
  label,
  rows,
  granularity,
  thresholds,
  paceSeries,
}: {
  active?: boolean;
  payload?: unknown;
  label?: string | number;
  rows: ChartRow[];
  granularity: PaceResponse["granularity"];
  thresholds: DashboardThresholds;
  paceSeries: PaceSeries[];
}) {
  if (!active || label == null) return null;

  const items = Array.isArray(payload) ? payload : [];
  const entry = items[0] as
    | {
        dataKey?: string | number;
        name?: number | string;
        value?: number | string;
        payload?: ChartRow;
      }
    | undefined;
  if (!entry) return null;

  const dataKey = String(entry.dataKey ?? "");
  const name = String(entry.name ?? "");

  const fmt = (v: unknown) =>
    typeof v === "number" && !Number.isNaN(v) ? v.toFixed(2) : "—";

  if (dataKey === "teamMedian") {
    const v = entry.value as number | undefined;
    return (
      <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-slate-200 shadow-lg">
        <p className="font-medium text-slate-300">{formatBucket(String(label), granularity)}</p>
        <p className="mt-1 text-slate-400">Team median</p>
        <p className="font-mono text-sm text-slate-100">{fmt(v)} / day</p>
      </div>
    );
  }

  const m = /^(raw|smoothed):(\d+)$/.exec(dataKey);
  if (!m) return null;

  const isaId = Number.parseInt(m[2]!, 10);
  const meta = paceSeries.find((s) => s.isa_user_id === isaId);
  const isaName = meta?.isa_name ?? `User #${isaId}`;

  const row =
    (entry.payload as ChartRow | undefined) ??
    rows.find((r) => r.bucket === String(label));
  const rawVal = row?.[`raw:${isaId}`] as number | null | undefined;
  const smoothedVal = row?.[`smoothed:${isaId}`] as number | null | undefined;
  const gradeVal =
    typeof smoothedVal === "number" && !Number.isNaN(smoothedVal)
      ? smoothedVal
      : typeof rawVal === "number" && !Number.isNaN(rawVal)
        ? rawVal
        : null;

  return (
    <div className="max-w-xs rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-slate-200 shadow-lg">
      <p className="font-medium text-slate-300">{formatBucket(String(label), granularity)}</p>
      <p className="mt-1 font-medium text-fuchsia-200/90">{isaName}</p>
      <p className="mt-1 text-slate-400">{name}</p>
      <dl className="mt-2 space-y-1">
        <div className="flex justify-between gap-4">
          <dt className="text-slate-500">Raw pace</dt>
          <dd className="font-mono text-slate-100">{fmt(rawVal)} / day</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-slate-500">Smoothed pace</dt>
          <dd className="font-mono text-slate-100">{fmt(smoothedVal)} / day</dd>
        </div>
        <div className="border-t border-slate-700 pt-2">
          <dt className="text-slate-500">Performance vs thresholds</dt>
          <dd className="mt-0.5 text-slate-300">{pacePerformanceLabel(gradeVal, thresholds)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Vs team spread (this bucket)</dt>
          <dd className="mt-0.5 text-slate-300">
            {row ? paceTeamBandLabel(gradeVal, row) : "—"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function transform(data: PaceResponse): {
  rows: ChartRow[];
  series: PaceSeries[];
  yMax: number;
} {
  const rows: ChartRow[] = data.buckets.map((bucket, i) => {
    const p25 = data.team.p25[i] ?? null;
    const p75 = data.team.p75[i] ?? null;
    const row: ChartRow = {
      bucket,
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
