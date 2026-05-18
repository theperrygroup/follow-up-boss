/**
 * @file apps/web/src/pages/handoff-workback/HandoffWorkbackAgentInsights.tsx
 * @purpose Volume vs quality scatter and outcome-mix bars for receiving-agent routing decisions.
 * @connections HandoffWorkbackPage.tsx, @fub-isa/shared/types
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-16
 */

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import type {
  HandoffAgentWorkbackAgentRollupRow,
  HandoffWorkbackAttributionTier,
} from "@fub-isa/shared/types";
import { PlainInfoTooltip } from "../../components/PlainInfoTooltip.js";

export const DEFAULT_MIN_COHORT_FOR_RANKING = 3;

export type AgentQualityMetric = "success" | "touched";

const TIP_ROUTING_SCOPE =
  "These charts rank receiving agents only on leads that entered via live transfer success and/or handoff in the selected range—not all leads ever assigned. Use for coaching and cohort-aligned routing; pair with diagnostics when attribution is mostly inferred or unresolved.";
const TIP_MIN_COHORT =
  "Agents below this cohort size are hidden from the charts (still in the table below) to avoid cutoff or “send more” calls on tiny samples.";
const TIP_QUALITY_METRIC =
  "Success % = closed won / commission outcomes on this cohort. Touched ≤7d % = share with first outbound call within the fixed 7-day SLA window.";
const TIP_QUADRANT =
  "Median lines split volume (cohort size) and the selected quality metric. Top-right: high volume + high quality. Bottom-right: high volume + low quality (intervene). Top-left: low volume + high quality. Bottom-left: low volume + low quality.";
const TIP_OUTCOME_STACK =
  "100% stacked funnel outcome mix per agent, sorted by combined stalled + no-agent share (worst first).";

const TIER_FILL: Record<HandoffWorkbackAttributionTier, string> = {
  confirmed: "#34d399",
  snapshot: "#38bdf8",
  inferred: "#fbbf24",
  unresolved: "#f87171",
};

function tierLabel(t: HandoffWorkbackAttributionTier): string {
  switch (t) {
    case "confirmed":
      return "Confirmed";
    case "snapshot":
      return "Snapshot";
    case "inferred":
      return "Inferred";
    default:
      return "Unresolved";
  }
}

function pct(n: number, d: number): number {
  if (d <= 0) return 0;
  return Math.round((1000 * n) / d) / 10;
}

export type AgentScatterPoint = {
  agentId: number;
  name: string;
  cohort: number;
  qualityPct: number;
  successPct: number;
  touchedPct: number;
  tier: HandoffWorkbackAttributionTier;
  fill: string;
  lowConfidence: boolean;
};

export type AgentOutcomeBarRow = {
  agentId: number;
  name: string;
  cohort: number;
  successPct: number;
  inFlightPct: number;
  stalledPct: number;
  noAgentPct: number;
  falloutPct: number;
};

export function buildAgentScatterPoints(
  rows: HandoffAgentWorkbackAgentRollupRow[],
  qualityMetric: AgentQualityMetric,
): AgentScatterPoint[] {
  return rows.map((r) => {
    const successPct = pct(r.outcome_success, r.cohort);
    const touchedPct = pct(r.touched_168h, r.cohort);
    const qualityPct = qualityMetric === "success" ? successPct : touchedPct;
    const tier = r.attribution_tier_primary;
    const lowConfidence =
      tier === "inferred" || tier === "unresolved" || r.isa_user_id === 0;
    return {
      agentId: r.isa_user_id,
      name: r.isa_name ?? (r.isa_user_id === 0 ? "Unresolved assignee" : `User ${r.isa_user_id}`),
      cohort: r.cohort,
      qualityPct,
      successPct,
      touchedPct,
      tier,
      fill: TIER_FILL[tier],
      lowConfidence,
    };
  });
}

export function buildAgentOutcomeBars(
  rows: HandoffAgentWorkbackAgentRollupRow[],
): AgentOutcomeBarRow[] {
  return rows
    .map((r) => {
      const c = r.cohort;
      const stalledPct = pct(r.outcome_fallout_stalled, c);
      const noAgentPct = pct(r.outcome_fallout_no_agent, c);
      return {
        agentId: r.isa_user_id,
        name: r.isa_name ?? (r.isa_user_id === 0 ? "Unresolved" : `User ${r.isa_user_id}`),
        cohort: c,
        successPct: pct(r.outcome_success, c),
        inFlightPct: pct(r.outcome_in_flight, c),
        stalledPct,
        noAgentPct,
        falloutPct: stalledPct + noAgentPct,
      };
    })
    .sort((a, b) => b.falloutPct - a.falloutPct || b.cohort - a.cohort);
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function AgentScatterTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: AgentScatterPoint }>;
}) {
  if (!active || !payload?.[0]?.payload) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-slate-200 shadow-lg">
      <p className="font-medium text-slate-100">{p.name}</p>
      <p className="text-slate-400">Tier: {tierLabel(p.tier)}</p>
      <p>Cohort: {p.cohort}</p>
      <p>Success: {p.successPct}%</p>
      <p>Touched ≤7d: {p.touchedPct}%</p>
      {p.lowConfidence ? (
        <p className="mt-1 text-amber-300">Low attribution confidence — interpret cautiously.</p>
      ) : null}
    </div>
  );
}

function AgentDotShape(props: {
  cx?: number;
  cy?: number;
  payload?: AgentScatterPoint;
}) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  const r = Math.min(22, Math.max(6, Math.sqrt(payload.cohort) * 4));
  return (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill={payload.fill}
      fillOpacity={payload.lowConfidence ? 0.45 : 0.85}
      stroke={payload.lowConfidence ? "#fbbf24" : "#0f172a"}
      strokeWidth={payload.lowConfidence ? 2 : 1}
    />
  );
}

export interface HandoffWorkbackAgentInsightsProps {
  byAgent: HandoffAgentWorkbackAgentRollupRow[];
  richSchema: boolean;
}

export function HandoffWorkbackAgentInsights({
  byAgent,
  richSchema,
}: HandoffWorkbackAgentInsightsProps) {
  const [minCohort, setMinCohort] = useState(DEFAULT_MIN_COHORT_FOR_RANKING);
  const [qualityMetric, setQualityMetric] = useState<AgentQualityMetric>("success");
  const [hideUnresolved, setHideUnresolved] = useState(true);

  const chartAgents = useMemo(() => {
    return byAgent.filter((r) => {
      if (hideUnresolved && r.isa_user_id === 0) return false;
      return r.cohort >= minCohort;
    });
  }, [byAgent, hideUnresolved, minCohort]);

  const scatterPoints = useMemo(
    () => buildAgentScatterPoints(chartAgents, qualityMetric),
    [chartAgents, qualityMetric],
  );

  const outcomeBars = useMemo(() => buildAgentOutcomeBars(chartAgents), [chartAgents]);

  const medianCohort = useMemo(
    () => median(scatterPoints.map((p) => p.cohort)),
    [scatterPoints],
  );
  const medianQuality = useMemo(
    () => median(scatterPoints.map((p) => p.qualityPct)),
    [scatterPoints],
  );

  const qualityLabel =
    qualityMetric === "success" ? "Success %" : "Touched ≤7d (SLA) %";

  const hiddenCount = byAgent.length - chartAgents.length;

  if (!richSchema) {
    return null;
  }

  return (
    <section
      className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      aria-labelledby="agent-routing-insights-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="agent-routing-insights-heading"
            className="flex flex-wrap items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-400"
          >
            <span>Agent routing insights</span>
            <PlainInfoTooltip label="About routing insights" body={TIP_ROUTING_SCOPE} />
          </h2>
          <p className="mt-1 max-w-3xl text-xs text-slate-500">
            Compare receiving agents on <strong className="text-slate-400">this transfer/handoff cohort only</strong>.
            Not a global “all leads” ranking. Use quadrant + outcome mix before changing routing volume.
          </p>
        </div>
      </div>

      <div
        className="rounded-lg border border-sky-900/50 bg-sky-950/25 px-3 py-2 text-xs text-sky-100/90"
        role="note"
      >
        <strong className="font-medium text-sky-200">Scope:</strong> Decisions here apply to
        live-transfer and handoff entries in the date range above. Low sample sizes and weak
        attribution tiers can make an agent look worse or better than they are—check Workback
        diagnostics before cutoff or sending more leads.
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-400">
        <label className="flex items-center gap-2">
          <span>Min cohort (charts)</span>
          <PlainInfoTooltip label="About min cohort" body={TIP_MIN_COHORT} />
          <select
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            value={minCohort}
            onChange={(e) => setMinCohort(Number(e.target.value))}
          >
            {[1, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n}+
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span>Y-axis</span>
          <PlainInfoTooltip label="About quality metric" body={TIP_QUALITY_METRIC} />
          <select
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            value={qualityMetric}
            onChange={(e) => setQualityMetric(e.target.value as AgentQualityMetric)}
          >
            <option value="success">Success %</option>
            <option value="touched">Touched ≤7d %</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={hideUnresolved}
            onChange={(e) => setHideUnresolved(e.target.checked)}
            className="h-4 w-4 rounded border-slate-700 bg-slate-900"
          />
          Hide unresolved assignee bucket
        </label>
        {hiddenCount > 0 ? (
          <span className="text-xs text-slate-500">
            {hiddenCount} agent{hiddenCount === 1 ? "" : "s"} hidden from charts
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
        {(Object.keys(TIER_FILL) as HandoffWorkbackAttributionTier[]).map((t) => (
          <span key={t} className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: TIER_FILL[t] }}
            />
            {tierLabel(t)}
          </span>
        ))}
        <span className="text-slate-600">·</span>
        <span>Dashed ring = inferred / unresolved</span>
      </div>

      {scatterPoints.length === 0 ? (
        <p className="text-sm text-slate-500">
          No agents meet the chart filters. Lower min cohort or include unresolved assignee.
        </p>
      ) : (
        <>
          <div>
            <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Volume vs quality
              <PlainInfoTooltip label="About quadrant chart" body={TIP_QUADRANT} />
            </h3>
            <p className="mb-2 text-xs text-slate-500">
              Bubble size ≈ cohort. Median cohort {medianCohort.toFixed(1)} · median {qualityLabel}{" "}
              {medianQuality.toFixed(1)}%.
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 16, right: 24, bottom: 32, left: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis
                    type="number"
                    dataKey="cohort"
                    name="Cohort"
                    stroke="#94a3b8"
                    allowDecimals={false}
                    label={{
                      value: "Cohort size (transfer/handoff leads)",
                      position: "bottom",
                      offset: 12,
                      fill: "#94a3b8",
                      fontSize: 11,
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="qualityPct"
                    name={qualityLabel}
                    stroke="#94a3b8"
                    domain={[0, 100]}
                    tickFormatter={(v: number) => `${v}%`}
                    label={{
                      value: qualityLabel,
                      angle: -90,
                      position: "insideLeft",
                      fill: "#94a3b8",
                      fontSize: 11,
                    }}
                  />
                  <ZAxis type="number" dataKey="cohort" range={[80, 400]} />
                  {medianCohort > 0 ? (
                    <ReferenceLine
                      x={medianCohort}
                      stroke="#475569"
                      strokeDasharray="5 5"
                      label={{
                        value: "Median cohort",
                        position: "top",
                        fill: "#64748b",
                        fontSize: 10,
                      }}
                    />
                  ) : null}
                  {scatterPoints.length > 0 ? (
                    <ReferenceLine
                      y={medianQuality}
                      stroke="#475569"
                      strokeDasharray="5 5"
                      label={{
                        value: `Median ${qualityMetric === "success" ? "success" : "touch"}`,
                        position: "right",
                        fill: "#64748b",
                        fontSize: 10,
                      }}
                    />
                  ) : null}
                  <Tooltip cursor={{ strokeDasharray: "3 3" }} content={<AgentScatterTooltip />} />
                  <Scatter
                    name="Agents"
                    data={scatterPoints}
                    shape={(p: unknown) => <AgentDotShape {...(p as Parameters<typeof AgentDotShape>[0])} />}
                  />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-2 grid gap-1 text-[11px] text-slate-500 sm:grid-cols-2">
              <li>
                <strong className="text-emerald-400/90">High vol + high quality:</strong> protect /
                model; consider more cohort leads if policy allows.
              </li>
              <li>
                <strong className="text-amber-400/90">High vol + low quality:</strong> intervene
                (coaching, SLA).
              </li>
              <li>
                <strong className="text-sky-400/90">Low vol + high quality:</strong> may absorb
                more if routing is cohort-aligned.
              </li>
              <li>
                <strong className="text-rose-400/90">Low vol + low quality:</strong> deprioritize
                for this cohort; verify attribution first.
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Outcome mix (100%)
              <PlainInfoTooltip label="About outcome stack" body={TIP_OUTCOME_STACK} />
            </h3>
            <p className="mb-2 text-xs text-slate-500">
              Sorted by stalled + no-agent share (highest first). Success · in-flight · stalled ·
              no-agent.
            </p>
            <div className="w-full" style={{ height: Math.max(192, outcomeBars.length * 40) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={outcomeBars}
                  margin={{ top: 4, right: 16, bottom: 4, left: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" horizontal={false} />
                  <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} stroke="#94a3b8" fontSize={10} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={112}
                    stroke="#94a3b8"
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#0f172a",
                      border: "1px solid #334155",
                      borderRadius: 8,
                    }}
                    formatter={(value) => {
                      const n = typeof value === "number" ? value : Number(value);
                      return [`${Number.isFinite(n) ? n : 0}%`, ""];
                    }}
                    labelFormatter={(label, payload) => {
                      const row = payload?.[0]?.payload as AgentOutcomeBarRow | undefined;
                      return row ? `${label} (n=${row.cohort})` : label;
                    }}
                  />
                  <Bar dataKey="successPct" stackId="outcome" fill="#34d399" name="Success" />
                  <Bar dataKey="inFlightPct" stackId="outcome" fill="#38bdf8" name="In flight" />
                  <Bar dataKey="stalledPct" stackId="outcome" fill="#fbbf24" name="Stalled" />
                  <Bar dataKey="noAgentPct" stackId="outcome" fill="#f87171" name="No agent" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
