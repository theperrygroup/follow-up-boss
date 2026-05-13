import { useCallback, useEffect, useMemo, useState } from "react";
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
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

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

export function HandoffWorkbackPage() {
  const [range, setRange] = useState<RangeState>(() => defaultRange());
  const [isas, setIsas] = useState<IsaRow[]>([]);
  const [entryKind, setEntryKind] = useState<FunnelEntryKind>("both");
  const [data, setData] = useState<HandoffAgentWorkbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agentSort, setAgentSort] = useState<{
    key: AgentSortKey;
    dir: "asc" | "desc";
  }>({ key: "cohort", dir: "desc" });

  const loadIsas = useCallback(() => {
    let cancelled = false;
    api
      .isas()
      .then((r) => {
        if (!cancelled) setIsas(r.rows);
      })
      .catch(() => {
        /* roster best-effort */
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
          return mul * tierLabel(a.attribution_tier_primary).localeCompare(
            tierLabel(b.attribution_tier_primary),
          );
        case "mean": {
          const av = a.engagement_score_mean ?? -1;
          const bv = b.engagement_score_mean ?? -1;
          return mul * (av - bv);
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
          dedup rule below). SLA uses{" "}
          <strong className="font-medium text-slate-300">outbound calls</strong> after entry;
          engagement adds SMS/email from{" "}
          <code className="text-slate-500">isa_outbound_messages</code> (person id in payload),
          stage motion, and funnel milestones. Receiving agents use tiered resolution (transfer
          anchor, snapshot assignee, or lead assignee).
        </p>
        {data?.schema_version === 2 ? (
          <details className="max-w-3xl rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-sm text-slate-400">
            <summary className="cursor-pointer font-medium text-slate-300">
              Definitions (schema v2)
            </summary>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs">
              <li>
                <strong className="text-slate-300">Activity window</strong> — post-entry days
                from settings (
                <code className="text-slate-500">handoffWorkbackActivityWindowDays</code>, default
                14). Call/SMS/email counts and engagement score use this window only.
              </li>
              <li>
                <strong className="text-slate-300">Engagement score</strong> — weighted sum
                (capped 0–100 per lead); model{" "}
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
                <strong className="text-slate-300">Outcomes</strong> — aligned with the 12-stage
                funnel: success = closed won and/or commission; fallout (no agent) = not received
                within 7d; fallout (stalled) = received but no outbound call or qualifying touch in
                the activity window; in-flight = otherwise.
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

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-400">
          Cohort
          <select
            className="ml-2 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            value={entryKind}
            onChange={(e) => setEntryKind(e.target.value as FunnelEntryKind)}
          >
            <option value="both">Live + handoff</option>
            <option value="live">Live transfer only</option>
            <option value="handoff">Handoff only</option>
          </select>
        </label>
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
        <div className={`space-y-6 ${loading ? "opacity-60" : ""}`}>
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Summary
            </h2>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs text-slate-500">Cohort (entered)</dt>
                <dd className="text-2xl font-semibold text-slate-100">{data.cohort_total}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">First outbound ≤24h</dt>
                <dd className="text-2xl font-semibold text-emerald-300">
                  {data.with_outbound_within_24h}
                  <span className="ml-1 text-sm font-normal text-slate-500">
                    / {data.cohort_total || "—"}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">First outbound ≤7d</dt>
                <dd className="text-2xl font-semibold text-sky-300">
                  {data.with_outbound_within_168h}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">No outbound in 7d (stale)</dt>
                <dd className="text-2xl font-semibold text-amber-300">
                  {data.no_outbound_touch_168h}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Median time to first outbound</dt>
                <dd className="text-lg text-slate-100">
                  {formatSec(data.median_seconds_to_first_outbound)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">P90 time to first outbound</dt>
                <dd className="text-lg text-slate-100">
                  {formatSec(data.p90_seconds_to_first_outbound)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Qualifying call ≤7d</dt>
                <dd className="text-lg text-slate-100">
                  {data.with_qualifying_call_within_168h}{" "}
                  <span className="text-xs text-slate-500">
                    (≥{data.min_call_duration_seconds}s)
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Non-ISA outbound ≤7d</dt>
                <dd className="text-lg text-slate-100">
                  {data.with_non_isa_outbound_within_168h}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Stage move ≤7d</dt>
                <dd className="text-lg text-slate-100">
                  {data.with_stage_move_within_168h}
                </dd>
              </div>
              {data.schema_version === 2 ? (
                <>
                  <div>
                    <dt className="text-xs text-slate-500">Activity window (days)</dt>
                    <dd className="text-lg text-slate-100">
                      {data.activity_window_days ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Outbound calls (window)</dt>
                    <dd className="text-lg text-slate-100">
                      {data.total_outbound_calls_activity_window ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Mean engagement score</dt>
                    <dd className="text-lg text-slate-100">
                      {data.mean_engagement_score != null
                        ? data.mean_engagement_score.toFixed(1)
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Cohort success / in-flight / fallout</dt>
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
                    <dt className="text-xs text-slate-500">Median h → 1st out / qualify / appt</dt>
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
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Time to first outbound (cohort members who placed any outbound call after
              entry)
            </h2>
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
                  />
                  <Bar dataKey="count" fill="#38bdf8" name="Leads" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
              Per ISA (credited)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">ISA</th>
                    <th className="py-2 pr-3 text-right">Cohort</th>
                    <th className="py-2 pr-3 text-right">Touched ≤7d</th>
                    <th className="py-2 text-right">Median to 1st out</th>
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
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500">
                    <th className="py-2 pr-2">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("name")}
                      >
                        Agent{sortHint("name")}
                      </button>
                    </th>
                    <th className="py-2 pr-2">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("tier")}
                      >
                        Tier{sortHint("tier")}
                      </button>
                    </th>
                    <th className="py-2 pr-2 text-right">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("cohort")}
                      >
                        Cohort{sortHint("cohort")}
                      </button>
                    </th>
                    <th className="py-2 pr-2 text-right">≤7d touch</th>
                    <th className="py-2 pr-2 text-right">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("calls")}
                      >
                        Calls (win){sortHint("calls")}
                      </button>
                    </th>
                    <th className="py-2 pr-2 text-right">SMS / email</th>
                    <th className="py-2 pr-2 text-right">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("mean")}
                      >
                        Mean score{sortHint("mean")}
                      </button>
                    </th>
                    <th className="py-2 pr-2 text-right">
                      <button
                        type="button"
                        className="font-medium text-slate-400 hover:text-slate-200"
                        onClick={() => toggleAgentSort("success")}
                      >
                        Success %{sortHint("success")}
                      </button>
                    </th>
                    <th className="py-2 text-right">Med. 1st out</th>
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
                          {data.schema_version === 2 ? r.outbound_calls_after_entry : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-400">
                          {data.schema_version === 2
                            ? `${r.sms_outbound_after_entry} / ${r.email_outbound_after_entry}`
                            : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-sky-300">
                          {r.engagement_score_mean != null
                            ? r.engagement_score_mean.toFixed(1)
                            : "—"}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums text-emerald-300/90">
                          {data.schema_version === 2 ? `${successPct}%` : "—"}
                        </td>
                        <td className="py-2 text-right tabular-nums text-slate-300">
                          {formatSec(r.median_sec_to_first_outbound)}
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
