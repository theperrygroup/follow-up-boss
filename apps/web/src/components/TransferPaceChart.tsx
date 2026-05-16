/**
 * @file apps/web/src/components/TransferPaceChart.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useMemo, useState, type ReactElement } from "react";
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
import {
  alignPaceChartYDomain,
  assignPerformanceCondition,
  computeGroupedSixBucketTrend,
  computePerformanceScale,
  consecutiveDeclinesAtEnd,
  type PerformanceCondition,
  type PerformanceConfidence,
} from "@fub-isa/shared";
import type { PaceViewPresetId } from "../lib/paceViewPresets.js";
import { formatBucket } from "../lib/dates.js";
import {
  paceSmoothedStrokeDash,
  paceSmoothedStrokeOpacity,
} from "../lib/paceChartLineStyle.js";
import { colorForIsa } from "./paceChartColors.js";

export { colorForIsa } from "./paceChartColors.js";

interface Props {
  data: PaceResponse | null;
  loading: boolean;
  responsibleEmail: string | null;
  viewPreset: PaceViewPresetId;
  /** When true, show trim CTA (pace window wider than this preset’s allowed span). */
  rangeExceedsMaxWeeks: boolean;
  /** Weeks used by the trim button for this view preset. */
  maxTrimWeeks: number;
  onTrimRange?: () => void;
}

interface ChartRow {
  bucket: string;
  teamMedian: number | null;
  p25: number | null;
  p75: number | null;
  pBand: [number, number] | null;
  teamTrend: number | null;
  vizTrendSolid: number | null;
  vizTrendProj: number | null;
  [seriesKey: string]: unknown;
}

const METRIC_TITLE: Record<PaceResponse["paceMetric"], string> = {
  successful: "Transfer volume",
  handoff: "Handoff volume",
};

const CONDITION_CLASS: Record<PerformanceCondition, string> = {
  insufficient_data: "bg-slate-600 text-white",
  non_existence_new: "bg-slate-500 text-white",
  non_existence: "bg-slate-600 text-white",
  danger: "bg-red-600 text-white",
  emergency: "bg-orange-700 text-white",
  normal: "bg-emerald-600 text-white",
  affluence: "bg-blue-600 text-white",
  power: "bg-amber-500 text-slate-900",
  power_change: "bg-violet-600 text-white",
};

/**
 * ISA Live Transfer Pace — daily pace on Y; optional threshold bands (successful only);
 * 6-bucket visual trend overlay; performance badge; dangerous-graph banner when applicable.
 */
export function TransferPaceChart({
  data,
  loading,
  responsibleEmail,
  viewPreset,
  rangeExceedsMaxWeeks,
  maxTrimWeeks,
  onTrimRange,
}: Props) {
  const [showLegend, setShowLegend] = useState(false);
  const [sharedTooltip, setSharedTooltip] = useState(false);
  const transformed = useMemo(() => (data ? transform(data) : null), [data]);

  if (loading || !data || !transformed) {
    return (
      <div className="h-80 rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
    );
  }
  if (transformed.rows.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 text-sm text-slate-500">
        No activity in the selected range for this metric.
      </div>
    );
  }

  const {
    rows,
    yMin,
    yMax,
    yTicks,
    scaleNote,
    condition,
    confidence,
    deltaPct,
    dangerousGraph,
    trendSolidStroke,
    trendProjStroke,
    trendDash,
    badgeLabel,
    badgeSuffix,
    showTrendLine,
  } = transformed;
  const {
    thresholds,
    granularity,
    series,
    smoothingWindow,
    paceMetric,
    thresholdBandsApplicable,
  } = data;
  const stretch = thresholds.stretchDailyTransfers;
  const exceptional = thresholds.exceptionalDailyTransfers;
  const emphasizeTrend = viewPreset === "president";
  const rawOpacity = emphasizeTrend ? 0.12 : 0.4;
  const rawWidth = emphasizeTrend ? 0.75 : 1;
  const chartDeclining = deltaPct < -2 && showTrendLine;

  const isaLines = series.flatMap((s) => {
    const color = colorForIsa(s.isa_user_id);
    const label = s.isa_name ?? `User #${s.isa_user_id}`;
    const out: ReactElement[] = [
      <Line
        key={`${s.isa_user_id}-raw`}
        type="linear"
        dataKey={`raw:${s.isa_user_id}`}
        stroke={color}
        strokeWidth={rawWidth}
        strokeOpacity={rawOpacity}
        dot={false}
        name={`${label} · raw`}
        isAnimationActive={false}
        connectNulls={false}
      />,
      <Line
        key={`${s.isa_user_id}-smoothed`}
        type="linear"
        dataKey={`smoothed:${s.isa_user_id}`}
        stroke={color}
        strokeWidth={emphasizeTrend ? 1.5 : 2.5}
        strokeOpacity={paceSmoothedStrokeOpacity(chartDeclining, emphasizeTrend)}
        strokeDasharray={paceSmoothedStrokeDash(chartDeclining, emphasizeTrend)}
        dot={false}
        name={`${label} · smoothed`}
        isAnimationActive={false}
        connectNulls={false}
      />,
    ];
    return out;
  });

  const owner =
    responsibleEmail && responsibleEmail !== "auth-disabled"
      ? responsibleEmail
      : "ISA team";

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      {dangerousGraph && (
        <div className="mb-2 rounded-lg border border-red-700 bg-red-950/80 px-3 py-2 text-xs font-medium text-red-100">
          Dangerous graph — team median pace declined for 3+ consecutive buckets. Immediate
          review recommended.
        </div>
      )}
      {rangeExceedsMaxWeeks && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-800 bg-amber-950/50 px-3 py-2 text-xs text-amber-100">
          <span>
            Pace window is wider than {maxTrimWeeks} week{maxTrimWeeks === 1 ? "" : "s"} for this
            preset — chart readability may suffer.
          </span>
          {onTrimRange ? (
            <button
              type="button"
              onClick={onTrimRange}
              className="rounded border border-amber-600 px-2 py-0.5 text-[11px] font-medium text-amber-100 hover:bg-amber-900/80"
            >
              Trim to last {maxTrimWeeks} weeks
            </button>
          ) : null}
        </div>
      )}

      <div className="relative mb-2">
        <div className="flex flex-col gap-1 pr-36">
          <h3 className="text-sm font-semibold text-slate-100">
            {METRIC_TITLE[paceMetric]} — ISA performance (team median)
          </h3>
          <p className="text-xs font-bold text-slate-300">Responsible: {owner}</p>
          <p className="text-xs text-slate-500">
            Rolling average: {smoothingWindow} bucket{smoothingWindow === 1 ? "" : "s"} · Y-axis:
            events/day (hourly buckets scaled on the server).
            {!thresholdBandsApplicable
              ? " Threshold bands apply to Transfer Successful only — hidden for this metric."
              : null}
          </p>
          <p className="text-[11px] text-slate-500">{scaleNote}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900"
                checked={showLegend}
                onChange={(e) => setShowLegend(e.target.checked)}
              />
              Show legend
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900"
                checked={sharedTooltip}
                onChange={(e) => setSharedTooltip(e.target.checked)}
              />
              Shared bucket tooltip
            </label>
          </div>
        </div>
        <div
          className={`absolute right-0 top-0 max-w-[min(100%,14rem)] rounded px-2 py-1 text-[10px] font-semibold leading-snug ${CONDITION_CLASS[condition]}`}
        >
          <span className="font-semibold tracking-tight">
            {badgeLabel}
            {badgeSuffix}
          </span>
          {condition !== "insufficient_data" &&
          condition !== "non_existence_new" &&
          condition !== "power_change" ? (
            <span className="ml-1 block font-mono text-[9px] font-normal normal-case opacity-90">
              (Δ grouped trend {deltaPct >= 0 ? "+" : ""}
              {deltaPct.toFixed(1)}%)
            </span>
          ) : null}
        </div>
      </div>

      <ResponsiveContainer width="100%" height={380}>
        <ComposedChart data={rows} margin={{ top: 16, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
          <XAxis
            dataKey="bucket"
            stroke="#94a3b8"
            tickFormatter={(v: string) => formatBucket(v, granularity)}
            tick={{ fontSize: 11 }}
            label={{
              value: granularity === "hour" ? "Hour bucket" : "Day",
              position: "bottom",
              offset: 0,
              fill: "#94a3b8",
              fontSize: 11,
            }}
          />
          <YAxis
            stroke="#94a3b8"
            tick={{ fontSize: 11 }}
            domain={[yMin, yMax]}
            ticks={yTicks}
            allowDataOverflow
            label={{
              value: `${METRIC_TITLE[paceMetric]} (events/day)`,
              angle: -90,
              position: "insideLeft",
              fill: "#94a3b8",
              fontSize: 11,
              dy: 72,
            }}
          />

          {thresholdBandsApplicable ? (
            <>
              <ReferenceArea
                y1={yMin}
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
            </>
          ) : null}

          <Area
            type="linear"
            dataKey="pBand"
            stroke="none"
            fill="#94a3b8"
            fillOpacity={0.22}
            name="Team P25–P75"
            isAnimationActive={false}
            connectNulls={false}
          />

          {isaLines}

          {showTrendLine ? (
            <Line
              type="linear"
              dataKey="vizTrendSolid"
              stroke={trendSolidStroke}
              strokeWidth={emphasizeTrend ? 4 : 2.5}
              dot={false}
              name="6-bucket visual trend"
              isAnimationActive={false}
              connectNulls
              strokeDasharray={trendDash}
            />
          ) : null}
          {showTrendLine ? (
            <Line
              type="linear"
              dataKey="vizTrendProj"
              stroke={trendProjStroke}
              strokeWidth={emphasizeTrend ? 3 : 2}
              dot={false}
              name="Trend projection"
              isAnimationActive={false}
              connectNulls
              strokeDasharray="6 4"
            />
          ) : null}

          <Line
            type="linear"
            dataKey="teamMedian"
            stroke="#fafafa"
            strokeWidth={emphasizeTrend ? 2 : 3}
            dot={false}
            name="Team median"
            isAnimationActive={false}
            connectNulls={false}
          />

          {thresholdBandsApplicable && stretch <= yMax && stretch >= yMin ? (
            <ReferenceLine
              y={stretch}
              stroke="#64748b"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
              label={{
                value: `Stretch ${stretch}`,
                position: "right",
                fill: "#64748b",
                fontSize: 9,
              }}
              ifOverflow="visible"
            />
          ) : null}
          {thresholdBandsApplicable && exceptional <= yMax && exceptional >= yMin ? (
            <ReferenceLine
              y={exceptional}
              stroke="#64748b"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
              label={{
                value: `Exceptional ${exceptional}`,
                position: "right",
                fill: "#64748b",
                fontSize: 9,
              }}
              ifOverflow="visible"
            />
          ) : null}

          {thresholdBandsApplicable ? (
            <ReferenceLine
              y={thresholds.targetDailyTransfers}
              stroke="#38bdf8"
              strokeWidth={1}
              strokeDasharray="4 4"
              label={{ value: "Target", position: "right", fill: "#38bdf8", fontSize: 9 }}
              ifOverflow="visible"
            />
          ) : null}

          <Tooltip
            shared={sharedTooltip}
            content={(props: {
              active?: boolean;
              payload?: unknown;
              label?: string | number;
            }) => {
              const { active, payload, label } = props;
              return sharedTooltip ? (
                <PaceSharedTooltipContent
                  active={active}
                  label={label}
                  rows={rows}
                  granularity={granularity}
                  paceSeries={series}
                  thresholds={thresholds}
                  thresholdBandsApplicable={thresholdBandsApplicable}
                />
              ) : (
                <PaceTooltipContent
                  active={active}
                  payload={payload}
                  label={label}
                  rows={rows}
                  granularity={granularity}
                  thresholds={thresholds}
                  paceSeries={series}
                  thresholdBandsApplicable={thresholdBandsApplicable}
                />
              );
            }}
          />
          {showLegend ? <Legend wrapperStyle={{ fontSize: 11 }} /> : null}
        </ComposedChart>
      </ResponsiveContainer>
      <p className="mt-1 text-[10px] text-slate-600">
        Condition badge uses team median vs Y-scale for relative slope; grouped trend (when shown)
        uses the last six completed buckets on summed smoothed ISA pace (excluding the trailing
        bucket). Flat week-over-week reads as Emergency, not Normal.
      </p>
      <p className="mt-1 text-[10px] text-slate-600">
        Horizontal spacing is one slot per bucket label (categorical axis). Empty calendar periods
        do not compress — bucket order is chronological but spacing does not represent elapsed time.
      </p>
    </div>
  );
}

function PaceSharedTooltipContent({
  active,
  label,
  rows,
  granularity,
  paceSeries,
  thresholds,
  thresholdBandsApplicable,
}: {
  active?: boolean;
  label?: string | number;
  rows: ChartRow[];
  granularity: PaceResponse["granularity"];
  paceSeries: PaceSeries[];
  thresholds: DashboardThresholds;
  thresholdBandsApplicable: boolean;
}) {
  if (!active || label == null) return null;
  const bucket = String(label);
  const row = rows.find((r) => r.bucket === bucket);
  if (!row) return null;

  const fmt = (v: unknown) =>
    typeof v === "number" && !Number.isNaN(v) ? v.toFixed(2) : "—";

  const sorted = [...paceSeries].sort((a, b) => {
    const va = row[`smoothed:${a.isa_user_id}`] as number | null | undefined;
    const vb = row[`smoothed:${b.isa_user_id}`] as number | null | undefined;
    const fa = typeof va === "number" && !Number.isNaN(va);
    const fb = typeof vb === "number" && !Number.isNaN(vb);
    if (!fa && !fb) return 0;
    if (!fa) return 1;
    if (!fb) return -1;
    return vb - va;
  });

  return (
    <div className="max-h-72 max-w-sm overflow-auto rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-slate-200 shadow-lg">
      <p className="font-medium text-slate-300">{formatBucket(bucket, granularity)}</p>
      <p className="text-[10px] text-slate-500">
        Sorted by smoothed pace (high → low). Rows without smoothed data for this bucket appear at the end.
      </p>
      <p className="mt-1 text-slate-400">
        Team median{" "}
        <span className="font-mono text-slate-100">{fmt(row.teamMedian)}</span> / day
      </p>
      <ul className="mt-2 space-y-1.5 border-t border-slate-700 pt-2">
        {sorted.map((s) => {
          const rawVal = row[`raw:${s.isa_user_id}`] as number | null | undefined;
          const smoothedVal = row[`smoothed:${s.isa_user_id}`] as number | null | undefined;
          const gradeVal =
            typeof smoothedVal === "number" && !Number.isNaN(smoothedVal)
              ? smoothedVal
              : typeof rawVal === "number" && !Number.isNaN(rawVal)
                ? rawVal
                : null;
          const isaLabel = s.isa_name ?? `User #${s.isa_user_id}`;
          return (
            <li key={s.isa_user_id} className="leading-snug">
              <span className="font-medium text-sky-200/95">{isaLabel}</span>
              <span className="ml-1 font-mono text-slate-300">
                raw {fmt(rawVal)} · smoothed {fmt(smoothedVal)}
              </span>
              {thresholdBandsApplicable && gradeVal != null ? (
                <span className="block text-[10px] text-slate-500">
                  {pacePerformanceLabel(gradeVal, thresholds)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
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
  thresholdBandsApplicable,
}: {
  active?: boolean;
  payload?: unknown;
  label?: string | number;
  rows: ChartRow[];
  granularity: PaceResponse["granularity"];
  thresholds: DashboardThresholds;
  paceSeries: PaceSeries[];
  thresholdBandsApplicable: boolean;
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
        {thresholdBandsApplicable ? (
          <div className="border-t border-slate-700 pt-2">
            <dt className="text-slate-500">Performance vs thresholds</dt>
            <dd className="mt-0.5 text-slate-300">{pacePerformanceLabel(gradeVal, thresholds)}</dd>
          </div>
        ) : (
          <div className="border-t border-slate-700 pt-2">
            <dt className="text-slate-500">Thresholds</dt>
            <dd className="mt-0.5 text-slate-400">Not applicable for this metric.</dd>
          </div>
        )}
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
  yMin: number;
  yMax: number;
  yTicks: number[];
  scaleNote: string;
  condition: PerformanceCondition;
  confidence: PerformanceConfidence;
  deltaPct: number;
  dangerousGraph: boolean;
  trendSolidStroke: string;
  trendProjStroke: string;
  trendDash?: string;
  badgeLabel: string;
  badgeSuffix: string;
  showTrendLine: boolean;
} {
  const rowsBase: ChartRow[] = data.buckets.map((bucket, i) => {
    const p25 = data.team.p25[i] ?? null;
    const p75 = data.team.p75[i] ?? null;
    const row: ChartRow = {
      bucket,
      teamMedian: data.team.median[i] ?? null,
      p25,
      p75,
      pBand: p25 !== null && p75 !== null ? [p25, p75] : null,
      teamTrend: data.team.trend[i] ?? null,
      vizTrendSolid: null,
      vizTrendProj: null,
    };
    for (const s of data.series) {
      row[`raw:${s.isa_user_id}`] = s.raw[i] ?? null;
      row[`smoothed:${s.isa_user_id}`] = s.smoothed[i] ?? null;
      row[`trend:${s.isa_user_id}`] = s.trend[i] ?? null;
    }
    return row;
  });

  const n = rowsBase.length;
  const teamTotals: number[] = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const s of data.series) {
      const v = s.smoothed[i];
      if (v != null && Number.isFinite(v)) sum += v;
    }
    teamTotals.push(sum);
  }

  const medianForDecline = data.team.median.map((v) =>
    v != null && Number.isFinite(v) ? v : null,
  );
  const dangerousGraph = consecutiveDeclinesAtEnd(medianForDecline) >= 3;

  const numericForScale: number[] = [];
  for (const r of rowsBase) {
    for (const k of Object.keys(r)) {
      if (
        k.startsWith("raw:") ||
        k.startsWith("smoothed:") ||
        k === "teamMedian" ||
        k === "teamTrend"
      ) {
        const v = r[k];
        if (typeof v === "number" && Number.isFinite(v)) numericForScale.push(v);
      }
    }
    if (Array.isArray(r.pBand)) {
      numericForScale.push(r.pBand[0]!, r.pBand[1]!);
    }
  }

  const scale = computePerformanceScale({
    values: numericForScale,
    targetLine: data.thresholdBandsApplicable ? data.thresholds.targetDailyTransfers : null,
    numDivisions: 10,
  });

  let yMax = scale.ceiling;
  let yMin = scale.floor;
  if (data.thresholdBandsApplicable) {
    yMax = Math.max(yMax, data.thresholds.exceptionalDailyTransfers + 1);
    if (yMin > 0 && numericForScale.every((x) => x >= 0)) yMin = 0;
  }

  const { yMaxAligned, ticks: yTicks } = alignPaceChartYDomain(
    yMin,
    yMax,
    scale.unitPerDivision,
  );
  yMax = yMaxAligned;

  const projBuckets = data.granularity === "hour" ? 24 * 14 : 14;
  const performance = assignPerformanceCondition({
    teamMedian: data.team.median,
    excludeTrailingBuckets: 1,
    scaleFloor: scale.floor,
    scaleCeiling: scale.ceiling,
    personnelChanges: data.personnel_changes ?? [],
  });

  const trend = computeGroupedSixBucketTrend(
    {
      series: teamTotals.map((v) => (v > 0 ? v : null)),
      excludeTrailingBuckets: 1,
    },
    projBuckets,
  );

  const rows = rowsBase.map((r) => ({ ...r }));
  if (performance.showTrendLine) {
    if (trend.segment) {
      let i0 = Math.max(0, Math.min(n - 1, Math.round(trend.segment.x0)));
      let i1 = Math.max(0, Math.min(n - 1, Math.round(trend.segment.x1)));
      let yA = trend.segment.y0;
      let yB = trend.segment.y1;
      if (i0 > i1) {
        [i0, i1] = [i1, i0];
        [yA, yB] = [yB, yA];
      }
      rows[i0]!.vizTrendSolid = yA;
      rows[i1]!.vizTrendSolid = yB;
    }
    if (trend.projection) {
      let j0 = Math.max(0, Math.min(n - 1, Math.round(trend.projection.x0)));
      let j1 = Math.max(0, Math.min(n - 1, Math.round(trend.projection.x1)));
      let pA = trend.projection.y0;
      let pB = trend.projection.y1;
      if (j0 > j1) {
        [j0, j1] = [j1, j0];
        [pA, pB] = [pB, pA];
      }
      rows[j0]!.vizTrendProj = pA;
      rows[j1]!.vizTrendProj = pB;
    }
  }

  const deltaPct = performance.deltaPct;
  let trendSolidStroke = "#0f172a";
  let trendProjStroke = "#0f172a";
  let trendDash: string | undefined;
  if (Math.abs(deltaPct) < 2) {
    trendSolidStroke = "#94a3b8";
    trendProjStroke = "#94a3b8";
    trendDash = "4 4";
  } else if (deltaPct < 0) {
    trendSolidStroke = "#dc2626";
    trendProjStroke = "#dc2626";
  }

  return {
    rows,
    series: data.series,
    yMin,
    yMax,
    yTicks,
    scaleNote: scale.divisionLabel,
    condition: performance.condition,
    confidence: performance.confidence,
    deltaPct,
    dangerousGraph,
    trendSolidStroke,
    trendProjStroke,
    trendDash,
    badgeLabel: performance.badgeLabel,
    badgeSuffix: performance.badgeSuffix,
    showTrendLine: performance.showTrendLine,
  };
}
