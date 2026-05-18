/**
 * @file apps/web/src/pages/HandoffWorkbackPage.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  FunnelEntryKind,
  HandoffAgentWorkbackAgentRollupRow,
  HandoffAgentWorkbackResponse,
  IsaRow,
} from "@fub-isa/shared/types";
import {
  RangeControls,
  defaultRange,
  type RangeState,
} from "../components/RangeControls.js";
import { PlainInfoTooltip } from "../components/PlainInfoTooltip.js";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { HandoffWorkbackDiagnosticsPanel } from "./handoff-workback/HandoffWorkbackDiagnosticsPanel.js";
import { HandoffWorkbackAgentInsights } from "./handoff-workback/HandoffWorkbackAgentInsights.js";

const TIP_COHORT_ENTERED =
  "Leads in the transfer + handoff cohort after first-occurrence tag dedup in the selected date range and ISA filter.";
const TIP_ISA_COHORT = "Number of cohort leads credited to this ISA.";
const TIP_FIRST_OUT_24H =
  "Count of cohort leads whose first outbound call after entry happened within 24 hours. Uses calls only (not SMS/email). Denominator for the rate is total cohort size.";
const TIP_FIRST_OUT_7D =
  "Fixed 7 calendar days from cohort entry (168h), independent of the engagement activity window setting. First outbound call after entry.";
const TIP_NO_OUT_7D =
  "Cohort leads with no outbound call in the first 7 days after entry (same fixed 168h SLA window).";
const TIP_MEDIAN_FIRST_OUT =
  "Median seconds from cohort entry to first outbound call, among leads who placed at least one outbound call after entry (any delay). Not limited to the engagement activity window.";
const TIP_MEDIAN_FIRST_OUT_ACTIVITY =
  "Median seconds to first outbound among leads whose first outbound falls inside the engagement activity window (N days from settings). Null when no lead qualifies.";
const TIP_P90_FIRST_OUT =
  "90th percentile seconds to first outbound among leads with ≥1 outbound after entry (any delay). Uses linear interpolation on sorted samples (Excel PERCENTILE.INC–style; see diagnostics).";
const TIP_QUAL_7D =
  "Leads with an outbound call at or above the qualifying duration within 7 days of entry (fixed SLA).";
const TIP_NON_ISA_7D =
  "Within 7 days of entry, an outbound call whose attributed user is not the credited ISA (or user id is known and differs).";
const TIP_STAGE_7D =
  "Leads with at least one lead_stage_events row in (entry, entry+7d]. Counts presence, not number of moves.";
const TIP_ACTIVITY_WINDOW_DAYS =
  "Dashboard setting handoffWorkbackActivityWindowDays (1–90). Engagement score, call/SMS/email volume in the receiving-agent table, and cohort totals for outbound in that window use this horizon.";
const TIP_CALLS_WINDOW =
  "Total outbound calls in the activity window across the cohort (sum of per-lead calls after entry, capped at window end).";
const TIP_SMS_TOTAL =
  "Outbound SMS rows in isa_outbound_messages matched by person id, attributed to the receiving agent, within the activity window.";
const TIP_EMAIL_TOTAL =
  "Outbound email rows in isa_outbound_messages matched by person id, attributed to the receiving agent, within the activity window.";
const TIP_TALK_TOTAL =
  "Sum of call duration_seconds for outbound calls in the activity window (cohort-wide).";
const TIP_AVG_TALK =
  "Mean talk seconds per outbound call in the activity window (total seconds ÷ total calls in window).";
const TIP_MEAN_SCORE =
  "Mean of per-lead engagement scores (0–100) over the cohort. Each score uses the activity window and model weights from the API.";
const TIP_COHORT_OUTCOMES =
  "Funnel-aligned buckets using the same ladder as the main funnel: success (closed won / commission), in-flight, fallout without agent (funnel stage 2 not true within attribution rules), fallout stalled (received but no qualifying or outbound touch in the activity window).";
const TIP_SLIPPAGE_MEDIANS =
  "Median hours from entry among leads with the respective signal: first outbound, first qualifying outbound, first appointment created_at (D1).";
const TIP_CHART_HIST =
  "Only leads who eventually placed at least one outbound call after entry. Buckets are time from entry to that first call (not limited to the engagement activity window). Compare to ≤7d SLA tiles for a fixed 7-day touch bar.";
const TIP_COHORT_SELECT =
  "Live transfer = ISA_TRANSFER_SUCCESSFUL first occurrence; handoff = ISA-HANDOFF. Both uses the configured funnel dedup rule when both exist for a person.";
const TIP_ISA_TOUCHED =
  "Leads credited to this ISA with first outbound call within 7 days of entry (fixed SLA).";
const TIP_ISA_MEDIAN =
  "Among those touched within 7d, median seconds from entry to first outbound.";
const TIP_AGENT_TIER =
  "Strongest attribution tier seen across this agent’s cohort rows: Confirmed > Snapshot > Inferred > Unresolved. It is not a distribution.";
const TIP_AGENT_TOUCHED =
  "Same as ≤7d SLA: cohort leads assigned to this receiving agent with first outbound within 7 days of entry.";
const TIP_AGENT_CALLS_WIN =
  "Outbound calls after entry through end of the engagement activity window (see Activity window days). Includes any caller.";
const TIP_AGENT_SMS_EMAIL =
  "Outbound SMS/email in isa_outbound_messages within the activity window, attributed when message user matches the receiving agent.";
const TIP_AGENT_TALK =
  "Sum of duration_seconds for outbound calls in the activity window for this agent’s cohort.";
const TIP_AGENT_OUTCOMES =
  "Counts: success · in-flight · stalled (no qualifying/outbound in window) · no agent (funnel stage 2 false). Unresolved-assignee rows still roll up outcomes for cohort parity.";
const TIP_AGENT_MED_QUAL =
  "Median seconds from entry to first qualifying outbound call in the activity window (per assigned lead).";
const TIP_AGENT_MED_APPT =
  "Median seconds from entry to first appointment created_at at or after entry.";

function formatSec(s: number | null): string {
  if (s == null) return "—";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

function formatHours(h: number | null | undefined): string {
  if (h == null || Number.isNaN(h)) return "—";
  if (h < 24) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

function formatTalkSeconds(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return "0";
  if (total < 3600) return `${Math.round(total / 60)}m`;
  const h = total / 3600;
  return `${h.toFixed(1)}h`;
}

function csvEscapeCell(v: string | number): string {
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const lines = rows.map((cells) => cells.map(csvEscapeCell).join(","));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function KpiHead({ label, tip }: { label: string; tip: string }) {
  return (
    <dt className="flex items-center gap-1 text-xs text-slate-500">
      <span>{label}</span>
      <PlainInfoTooltip label={`About ${label}`} body={tip} />
    </dt>
  );
}

function ThTip({
  label,
  tip,
  children,
}: {
  label: string;
  tip: string;
  children: ReactNode;
}) {
  return (
    <th className="py-2 pr-2 text-right">
      <span className="inline-flex items-center justify-end gap-1 font-medium text-slate-400">
        {children}
        <PlainInfoTooltip label={label} body={tip} />
      </span>
    </th>
  );
}

type AgentSortKey =
  | "name"
  | "cohort"
  | "mean"
  | "success"
  | "calls"
  | "tier";

function tierLabel(t: HandoffAgentWorkbackAgentRollupRow["attribution_tier_primary"]): string {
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

function outcomeCompact(r: HandoffAgentWorkbackAgentRollupRow): string {
  return `${r.outcome_success}·${r.outcome_in_flight}·${r.outcome_fallout_stalled}·${r.outcome_fallout_no_agent}`;
}

function workbackSchemaAtLeast(
  d: HandoffAgentWorkbackResponse | null,
  min: 2 | 3,
): boolean {
  return (d?.schema_version ?? 0) >= min;
}

/** Descending tier sort: Confirmed first. */
const TIER_SORT_RANK: Record<
  HandoffAgentWorkbackAgentRollupRow["attribution_tier_primary"],
  number
> = {
  confirmed: 4,
  snapshot: 3,
  inferred: 2,
  unresolved: 1,
};

export function HandoffWorkbackPage() {
  const [range, setRange] = useState<RangeState>(() => defaultRange());
  const [isas, setIsas] = useState<IsaRow[]>([]);
  const [entryKind, setEntryKind] = useState<FunnelEntryKind>("both");
  const [data, setData] = useState<HandoffAgentWorkbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isaRosterError, setIsaRosterError] = useState<string | null>(null);
  const [agentSort, setAgentSort] = useState<{
    key: AgentSortKey;
    dir: "asc" | "desc";
  }>({ key: "cohort", dir: "desc" });

  const loadIsas = useCallback(() => {
    let cancelled = false;
    setIsaRosterError(null);
    api
      .isas()
      .then((r) => {
        if (!cancelled) setIsas(r.rows);
      })
      .catch((err) => {
        if (!cancelled) setIsaRosterError(getErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return loadIsas();
  }, [loadIsas]);

  const isaIdsKey = range.isaIds.join(",");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .handoffAgentWorkback({
        from: range.fromIso,
        to: range.toIso,
        isaIds: range.isaIds,
        entryKind,
      })
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [range.fromIso, range.toIso, isaIdsKey, entryKind]);

  const chartData = useMemo(
    () =>
      (data?.touch_latency_histogram ?? []).map((b) => ({
        label: b.label,
        count: b.count,
      })),
    [data],
  );

  const activityDays = data?.activity_window_days ?? 14;

  const pctOutbound24h = useMemo(() => {
    if (!data || data.cohort_total <= 0) return null;
    return Math.round((100 * data.with_outbound_within_24h) / data.cohort_total);
  }, [data]);

  const pctOutbound168h = useMemo(() => {
    if (!data || data.cohort_total <= 0) return null;
    return Math.round((100 * data.with_outbound_within_168h) / data.cohort_total);
  }, [data]);

  const avgTalkSecPerCallWindow = useMemo(() => {
    if (!data || !workbackSchemaAtLeast(data, 2)) return null;
    const calls = data.total_outbound_calls_activity_window ?? 0;
    const secs = data.total_outbound_call_seconds_activity_window ?? 0;
    if (calls <= 0) return null;
    return secs / calls;
  }, [data]);

  const unresolvedAssigneeCohort = useMemo(() => {
    const row = data?.by_agent.find((r) => r.isa_user_id === 0);
    return row && row.cohort > 0 ? row.cohort : 0;
  }, [data?.by_agent]);

  const sortedByAgent = useMemo(() => {
    const rows = [...(data?.by_agent ?? [])];
    const mul = agentSort.dir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      switch (agentSort.key) {
        case "name":
          return (
            mul * (a.isa_name ?? "").localeCompare(b.isa_name ?? "", undefined, {
              sensitivity: "base",
            })
          );
        case "tier":
          return mul * (TIER_SORT_RANK[a.attribution_tier_primary] - TIER_SORT_RANK[b.attribution_tier_primary]);
        case "mean": {
          const na = a.engagement_score_mean;
          const nb = b.engagement_score_mean;
          if (na == null && nb == null) return 0;
          if (na == null) return 1;
          if (nb == null) return -1;
          return mul * (na - nb);
        }
        case "success": {
          const ar = a.cohort > 0 ? a.outcome_success / a.cohort : 0;
          const br = b.cohort > 0 ? b.outcome_success / b.cohort : 0;
          return mul * (ar - br);
        }
        case "calls":
          return mul * (a.outbound_calls_after_entry - b.outbound_calls_after_entry);
        case "cohort":
        default:
          return mul * (a.cohort - b.cohort);
      }
    });
    return rows;
  }, [data?.by_agent, agentSort]);

  const exportAgentCsv = useCallback(() => {
    if (!data) return;
    const head = [
      "agent_user_id",
      "agent_name",
      "attribution_tier",
      "cohort",
      "touched_7d_sla",
      `calls_${activityDays}d_window`,
      "call_talk_seconds_window",
      "sms_window",
      "email_window",
      "mean_engagement_score",
      "success_pct",
      "median_sec_first_outbound_7d_sla",
      "median_sec_qualifying_window",
      "median_sec_appointment",
      "outcome_success",
      "outcome_in_flight",
      "outcome_fallout_stalled",
      "outcome_fallout_no_agent",
    ];
    const rows: (string | number)[][] = [
      head,
      ...sortedByAgent.map((r) => {
        const successPct = r.cohort > 0 ? Math.round((100 * r.outcome_success) / r.cohort) : 0;
        return [
          r.isa_user_id,
          r.isa_name ?? "",
          r.attribution_tier_primary,
          r.cohort,
          r.touched_168h,
          workbackSchemaAtLeast(data, 2) ? r.outbound_calls_after_entry : "—",
          workbackSchemaAtLeast(data, 2) ? r.outbound_call_seconds_after_entry : "—",
          workbackSchemaAtLeast(data, 2) ? r.sms_outbound_after_entry : "—",
          workbackSchemaAtLeast(data, 2) ? r.email_outbound_after_entry : "—",
          r.engagement_score_mean != null ? r.engagement_score_mean.toFixed(2) : "—",
          workbackSchemaAtLeast(data, 2) ? `${successPct}` : "—",
          r.median_sec_to_first_outbound ?? "—",
          r.median_sec_to_qualifying ?? "—",
          r.median_sec_to_appointment ?? "—",
          r.outcome_success,
          r.outcome_in_flight,
          r.outcome_fallout_stalled,
          r.outcome_fallout_no_agent,
        ];
      }),
    ];
    downloadCsv(`handoff-workback-agents-${data.from.slice(0, 10)}.csv`, rows);
  }, [data, sortedByAgent, activityDays]);

  const exportIsaCsv = useCallback(() => {
    if (!data) return;
    const rows: (string | number)[][] = [
      ["isa_user_id", "isa_name", "cohort", "touched_7d_sla", "median_sec_first_outbound_7d_sla"],
      ...data.by_isa.map((r) => [
        r.isa_user_id,
        r.isa_name ?? "",
        r.cohort,
        r.touched_168h,
        r.median_sec_to_first_outbound ?? "—",
      ]),
    ];
    downloadCsv(`handoff-workback-isas-${data.from.slice(0, 10)}.csv`, rows);
  }, [data]);

  const toggleAgentSort = (key: AgentSortKey) => {
    setAgentSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" },
    );
  };

  const sortHint = (key: AgentSortKey) =>
    agentSort.key === key ? (agentSort.dir === "desc" ? " ↓" : " ↑") : "";

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-100">
          Handoff &amp; transfer — agent work-back
        </h1>
        <p className="max-w-3xl text-sm text-slate-400">
          Same cohort as the transfer &amp; handoff funnel (first-occurrence tags in range,
          dedup rule below).{" "}
          <strong className="font-medium text-slate-300">Fixed 7-day SLA</strong> metrics (≤7d
          labels) use 168h from entry.{" "}
          <strong className="font-medium text-slate-300">Engagement window</strong> metrics use{" "}
          <code className="text-slate-500">handoffWorkbackActivityWindowDays</code> from server
          settings (shown below when loaded). SLA uses{" "}
          <strong className="font-medium text-slate-300">outbound calls</strong> after entry;
          engagement adds SMS/email from{" "}
          <code className="text-slate-500">isa_outbound_messages</code> (person id in payload),
          stage motion, and funnel milestones. Receiving agents use tiered resolution (transfer
          anchor, snapshot assignee, or lead assignee).
        </p>
        {data && workbackSchemaAtLeast(data, 2) ? (
          <details className="max-w-3xl rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-sm text-slate-400">
            <summary className="cursor-pointer font-medium text-slate-300">
              Definitions (schema v2+)
            </summary>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs">
              <li>
                <strong className="text-slate-300">Schema version</strong> — API field{" "}
                <code className="text-slate-500">schema_version</code> (current:{" "}
                <strong className="text-slate-300">{data.schema_version ?? "—"}</strong>
                ). v3 aligns funnel stage-2 &quot;received&quot; with receiving-agent tiers,
                adds <code className="text-slate-500">workback_diagnostics</code>, linear P90, and{" "}
                <code className="text-slate-500">
                  median_seconds_to_first_outbound_in_activity_window
                </code>
                .
              </li>
              <li>
                <strong className="text-slate-300">Activity window</strong> — post-entry days from
                settings (
                <code className="text-slate-500">handoffWorkbackActivityWindowDays</code>, default
                14). Call/SMS/email counts and engagement score use this window only.
              </li>
              <li>
                <strong className="text-slate-300">Engagement score</strong> — weighted sum (capped
                0–100 per lead); model{" "}
                <code className="text-slate-500">{data.scoring_model_version ?? "—"}</code>.
                Weights returned in JSON for audit (
                {data.scoring_weights
                  ? Object.entries(data.scoring_weights)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(", ")
                  : "—"}
                ).
              </li>
              <li>
                <strong className="text-slate-300">Outcomes</strong> — same ladder as the main
                funnel (see cohort outcome tooltips). &quot;No agent&quot; means funnel stage 2
                (received) is false under current attribution rules, not a separate clock.
              </li>
              <li>
                <strong className="text-slate-300">Slippage medians</strong> — hours from entry to
                first outbound, first qualifying call, and first appointment created (D1 only).
              </li>
            </ul>
          </details>
        ) : null}
      </header>

      <RangeControls value={range} onChange={setRange} isas={isas} />

      {isaRosterError ? (
        <div
          className="rounded-lg border border-amber-800/70 bg-amber-950/25 px-3 py-2 text-sm text-amber-100"
          role="status"
        >
          <strong className="font-medium">ISA roster:</strong> {isaRosterError} — filters may be
          incomplete until this loads.
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-400">
          <span>Cohort</span>
          <PlainInfoTooltip label="About cohort filter" body={TIP_COHORT_SELECT} />
          <select
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            value={entryKind}
            onChange={(e) => setEntryKind(e.target.value as FunnelEntryKind)}
          >
            <option value="both">Live + handoff</option>
            <option value="live">Live transfer only</option>
            <option value="handoff">Handoff only</option>
          </select>
        </label>
        <Link
          to="/"
          className="text-sm text-sky-400 underline-offset-2 hover:text-sky-300 hover:underline"
        >
          Main dashboard (same funnel)
        </Link>
        {data ? (
          <>
            <button
              type="button"
              onClick={exportAgentCsv}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              Export agents CSV
            </button>
            <button
              type="button"
              onClick={exportIsaCsv}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              Export ISAs CSV
            </button>
          </>
        ) : null}
      </div>

      {loading && !data ? (
        <div className="h-48 animate-pulse rounded-xl bg-slate-900/60" />
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-sm text-rose-300">
          {error}
        </div>
      ) : null}
      {data ? (
        <div className={`space-y-6 ${loading ? "opacity-70" : ""}`} aria-busy={loading}>
          {loading ? (
            <p className="text-xs text-slate-500" role="status">
              Updating figures…
            </p>
          ) : null}
          {unresolvedAssigneeCohort > 0 ? (
            <div
              className="rounded-xl border border-amber-800/80 bg-amber-950/30 px-4 py-3 text-sm text-amber-100"
              role="status"
            >
              <strong className="font-medium">Unresolved assignee:</strong>{" "}
              {unresolvedAssigneeCohort} cohort lead
              {unresolvedAssigneeCohort === 1 ? "" : "s"} lack a resolved receiving agent for
              rollups. See the &quot;Unresolved assignee&quot; row in the table below.
            </div>
          ) : null}
          {data.workback_diagnostics ? (
            <HandoffWorkbackDiagnosticsPanel diagnostics={data.workback_diagnostics} />
          ) : null}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Summary
            </h2>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <KpiHead label="Cohort (entered)" tip={TIP_COHORT_ENTERED} />
                <dd className="text-2xl font-semibold text-slate-100">{data.cohort_total}</dd>
              </div>
              <div>
                <KpiHead label="First outbound ≤24h (fixed SLA)" tip={TIP_FIRST_OUT_24H} />
                <dd className="text-2xl font-semibold text-emerald-300">
                  {data.with_outbound_within_24h}
                  <span className="ml-1 text-sm font-normal text-slate-500">
                    / {data.cohort_total || "—"}
                  </span>
                  {pctOutbound24h != null ? (
                    <span className="ml-2 text-sm font-normal text-slate-400">
                      ({pctOutbound24h}%)
                    </span>
                  ) : null}
                </dd>
              </div>
              <div>
                <KpiHead label="First outbound ≤7d (fixed SLA)" tip={TIP_FIRST_OUT_7D} />
                <dd className="text-2xl font-semibold text-sky-300">
                  {data.with_outbound_within_168h}
                  <span className="ml-1 text-sm font-normal text-slate-500">
                    / {data.cohort_total || "—"}
                  </span>
                  {pctOutbound168h != null ? (
                    <span className="ml-2 text-sm font-normal text-slate-400">
                      ({pctOutbound168h}%)
                    </span>
                  ) : null}
                </dd>
              </div>
              <div>
                <KpiHead label="No outbound in 7d (fixed SLA)" tip={TIP_NO_OUT_7D} />
                <dd className="text-2xl font-semibold text-amber-300">
                  {data.no_outbound_touch_168h}
                </dd>
              </div>
              <div>
                <KpiHead label="Median time to first outbound" tip={TIP_MEDIAN_FIRST_OUT} />
                <dd className="text-lg text-slate-100">
                  {formatSec(data.median_seconds_to_first_outbound)}
                </dd>
              </div>
              {workbackSchemaAtLeast(data, 3) ? (
                <div>
                  <KpiHead
                    label={`Median 1st outbound (${activityDays}d window)`}
                    tip={TIP_MEDIAN_FIRST_OUT_ACTIVITY}
                  />
                  <dd className="text-lg text-slate-100">
                    {formatSec(data.median_seconds_to_first_outbound_in_activity_window ?? null)}
                  </dd>
                </div>
              ) : null}
              <div>
                <KpiHead label="P90 time to first outbound" tip={TIP_P90_FIRST_OUT} />
                <dd className="text-lg text-slate-100">
                  {formatSec(data.p90_seconds_to_first_outbound)}
                </dd>
              </div>
              <div>
                <KpiHead label="Qualifying call ≤7d (fixed SLA)" tip={TIP_QUAL_7D} />
                <dd className="text-lg text-slate-100">
                  {data.with_qualifying_call_within_168h}{" "}
                  <span className="text-xs text-slate-500">
                    (≥{data.min_call_duration_seconds}s)
                  </span>
                </dd>
              </div>
              <div>
                <KpiHead label="Non-ISA outbound ≤7d (fixed SLA)" tip={TIP_NON_ISA_7D} />
                <dd className="text-lg text-slate-100">
                  {data.with_non_isa_outbound_within_168h}
                </dd>
              </div>
              <div>
                <KpiHead label="Stage move ≤7d (fixed SLA)" tip={TIP_STAGE_7D} />
                <dd className="text-lg text-slate-100">
                  {data.with_stage_move_within_168h}
                </dd>
              </div>
              {workbackSchemaAtLeast(data, 2) ? (
                <>
                  <div>
                    <KpiHead label="Activity window (days)" tip={TIP_ACTIVITY_WINDOW_DAYS} />
                    <dd className="text-lg text-slate-100">
                      {data.activity_window_days ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead
                      label={`Outbound calls (${activityDays}d window)`}
                      tip={TIP_CALLS_WINDOW}
                    />
                    <dd className="text-lg text-slate-100">
                      {data.total_outbound_calls_activity_window ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead label={`SMS outbound (${activityDays}d window)`} tip={TIP_SMS_TOTAL} />
                    <dd className="text-lg text-slate-100">
                      {data.total_sms_activity_window ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead
                      label={`Email outbound (${activityDays}d window)`}
                      tip={TIP_EMAIL_TOTAL}
                    />
                    <dd className="text-lg text-slate-100">
                      {data.total_email_activity_window ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead label={`Talk time (${activityDays}d window)`} tip={TIP_TALK_TOTAL} />
                    <dd className="text-lg text-slate-100">
                      {formatTalkSeconds(data.total_outbound_call_seconds_activity_window ?? 0)}
                    </dd>
                  </div>
                  <div>
                    <KpiHead
                      label={`Avg talk / outbound call (${activityDays}d)`}
                      tip={TIP_AVG_TALK}
                    />
                    <dd className="text-lg text-slate-100">
                      {avgTalkSecPerCallWindow != null
                        ? `${Math.round(avgTalkSecPerCallWindow)}s`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead label="Mean engagement score" tip={TIP_MEAN_SCORE} />
                    <dd className="text-lg text-slate-100">
                      {data.mean_engagement_score != null
                        ? data.mean_engagement_score.toFixed(1)
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <KpiHead label="Cohort success / in-flight / fallout" tip={TIP_COHORT_OUTCOMES} />
                    <dd className="text-sm leading-relaxed text-slate-100">
                      <span className="text-emerald-300">{data.cohort_success ?? 0}</span>
                      {" / "}
                      <span className="text-sky-300">{data.cohort_in_flight ?? 0}</span>
                      {" / "}
                      <span className="text-amber-300">
                        {(data.cohort_fallout_no_agent ?? 0) + (data.cohort_fallout_stalled ?? 0)}
                      </span>
                      <span className="ml-1 text-xs text-slate-500">
                        (no agent {data.cohort_fallout_no_agent ?? 0}, stalled{" "}
                        {data.cohort_fallout_stalled ?? 0})
                      </span>
                    </dd>
                  </div>
                  <div>
                    <KpiHead label="Median h → 1st out / qualify / appt" tip={TIP_SLIPPAGE_MEDIANS} />
                    <dd className="text-sm text-slate-100">
                      {formatHours(data.median_hours_to_first_outbound)} ·{" "}
                      {formatHours(data.median_hours_to_qualifying)} ·{" "}
                      {formatHours(data.median_hours_to_appointment)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              Dedup: <code className="text-slate-400">{data.entry_dedup_rule}</code>.{" "}
              {data.cohort_rule}
            </p>
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
              <span>Time to first outbound (any delay)</span>
              <PlainInfoTooltip label="About this chart" body={TIP_CHART_HIST} />
            </h2>
            <p className="mb-3 text-xs text-slate-500">
              Denominator: cohort members who eventually placed ≥1 outbound call after entry.
              Buckets are not capped at the {activityDays}-day engagement window.
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: "#94a3b8", fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      background: "#0f172a",
                      border: "1px solid #334155",
                      borderRadius: 8,
                    }}
                    labelStyle={{ color: "#e2e8f0" }}
                    formatter={(value) => {
                      const n = typeof value === "number" ? value : Number(value);
                      return [
                        Number.isFinite(n) ? n : 0,
                        "Leads (first outbound in bucket)",
                      ];
                    }}
                  />
                  <Bar dataKey="count" fill="#38bdf8" name="Leads" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {workbackSchemaAtLeast(data, 2) ? (
            <HandoffWorkbackAgentInsights
              byAgent={data.by_agent}
              richSchema={workbackSchemaAtLeast(data, 2)}
            />
          ) : null}

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Per ISA (credited)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">ISA</th>
                    <ThTip label="About cohort column" tip={TIP_ISA_COHORT}>
                      <span>Cohort</span>
                    </ThTip>
                    <ThTip label="About touched ≤7d" tip={TIP_ISA_TOUCHED}>
                      <span className="text-right">Touched ≤7d (SLA)</span>
                    </ThTip>
                    <th className="py-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <span>Median to 1st out</span>
                        <PlainInfoTooltip label="About median" body={TIP_ISA_MEDIAN} />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_isa.map((r) => (
                    <tr key={r.isa_user_id} className="border-b border-slate-800/80">
                      <td className="py-2 pr-3 text-slate-200">
                        {r.isa_name ?? `User ${r.isa_user_id}`}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.cohort}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-sky-300">
                        {r.touched_168h}
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-300">
                        {formatSec(r.median_sec_to_first_outbound)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Per receiving agent
            </h2>
            <p className="mb-3 text-xs text-slate-500">
              Tiered assignee: live transfer anchor (
              <code className="text-slate-400">transferred_to_agent_id</code> or snapshot{" "}
              <code className="text-slate-400">assignedUserId</code>), handoff first{" "}
              <code className="text-slate-400">lead_assignments</code> in window, else{" "}
              <code className="text-slate-400">leads.last_seen_assigned_user_id</code> when it
              differs from the credited ISA. Names prefer the ISA roster, then snapshot{" "}
              <code className="text-slate-400">assignedTo</code>.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1200px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500">
                    <th className="py-2 pr-2">
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("name")}
                        >
                          Agent{sortHint("name")}
                        </button>
                      </span>
                    </th>
                    <th className="py-2 pr-2">
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("tier")}
                        >
                          Tier{sortHint("tier")}
                        </button>
                        <PlainInfoTooltip label="About tier column" body={TIP_AGENT_TIER} />
                      </span>
                    </th>
                    <th className="py-2 pr-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("cohort")}
                        >
                          Cohort{sortHint("cohort")}
                        </button>
                      </span>
                    </th>
                    <ThTip label="About ≤7d touch" tip={TIP_AGENT_TOUCHED}>
                      <span>≤7d touch (SLA)</span>
                    </ThTip>
                    <th className="py-2 pr-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("calls")}
                        >
                          Calls ({activityDays}d){sortHint("calls")}
                        </button>
                        <PlainInfoTooltip label="About calls column" body={TIP_AGENT_CALLS_WIN} />
                      </span>
                    </th>
                    <ThTip label="About talk time" tip={TIP_AGENT_TALK}>
                      <span>Talk ({activityDays}d)</span>
                    </ThTip>
                    <ThTip label="About SMS / email" tip={TIP_AGENT_SMS_EMAIL}>
                      <span>SMS / email</span>
                    </ThTip>
                    <th className="py-2 pr-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("mean")}
                        >
                          Mean score{sortHint("mean")}
                        </button>
                      </span>
                    </th>
                    <th className="py-2 pr-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="font-medium text-slate-400 hover:text-slate-200"
                          onClick={() => toggleAgentSort("success")}
                        >
                          Success %{sortHint("success")}
                        </button>
                      </span>
                    </th>
                    <ThTip label="Outcomes legend" tip={TIP_AGENT_OUTCOMES}>
                      <span className="text-[11px] font-normal leading-tight">
                        Outcomes
                        <br />
                        S·IF·st·nA
                      </span>
                    </ThTip>
                    <th className="py-2 pr-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1 text-xs font-medium text-slate-400">
                        <span>Med. 1st out (7d SLA)</span>
                        <PlainInfoTooltip
                          label="About median first outbound"
                          body="Among this agent’s cohort leads with first outbound within 7 days of entry, median seconds from entry to that call."
                        />
                      </span>
                    </th>
                    <ThTip label="Median qualifying" tip={TIP_AGENT_MED_QUAL}>
                      <span>Med. qualify</span>
                    </ThTip>
                    <ThTip label="Median appointment" tip={TIP_AGENT_MED_APPT}>
                      <span>Med. appt</span>
                    </ThTip>
                  </tr>
                </thead>
                <tbody>
                  {sortedByAgent.map((r) => {
                    const successPct =
                      r.cohort > 0 ? Math.round((100 * r.outcome_success) / r.cohort) : 0;
                    return (
                      <tr key={r.isa_user_id} className="border-b border-slate-800/80">
                        <td className="py-2 pr-2 text-slate-200">
                          {r.isa_name ?? `User ${r.isa_user_id}`}
                        </td>
                        <td className="py-2 pr-2 text-xs text-slate-400">
                          {tierLabel(r.attribution_tier_primary)}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">{r.cohort}</td>
                        <td className="py-2 pr-2 text-right tabular-nums text-emerald-300">
                          {r.touched_168h}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-300">
                          {workbackSchemaAtLeast(data, 2) ? r.outbound_calls_after_entry : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-400">
                          {workbackSchemaAtLeast(data, 2)
                            ? formatTalkSeconds(r.outbound_call_seconds_after_entry)
                            : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-400">
                          {workbackSchemaAtLeast(data, 2)
                            ? `${r.sms_outbound_after_entry} / ${r.email_outbound_after_entry}`
                            : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-sky-300">
                          {r.engagement_score_mean != null
                            ? r.engagement_score_mean.toFixed(1)
                            : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-emerald-300/90">
                          {workbackSchemaAtLeast(data, 2) ? `${successPct}%` : "—"}
                        </td>
                        <td
                          className="py-2 pr-2 text-right font-mono text-[11px] tabular-nums text-slate-400"
                          title="success · in_flight · stalled · no_agent"
                        >
                          {workbackSchemaAtLeast(data, 2) ? outcomeCompact(r) : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-300">
                          {formatSec(r.median_sec_to_first_outbound)}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-300">
                          {workbackSchemaAtLeast(data, 2)
                            ? formatSec(r.median_sec_to_qualifying)
                            : "—"}
                        </td>
                        <td className="py-2 text-right tabular-nums text-slate-300">
                          {workbackSchemaAtLeast(data, 2)
                            ? formatSec(r.median_sec_to_appointment)
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
