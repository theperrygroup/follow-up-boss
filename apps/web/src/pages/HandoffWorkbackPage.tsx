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

export function HandoffWorkbackPage() {
  const [range, setRange] = useState<RangeState>(() => defaultRange());
  const [isas, setIsas] = useState<IsaRow[]>([]);
  const [entryKind, setEntryKind] = useState<FunnelEntryKind>("both");
  const [data, setData] = useState<HandoffAgentWorkbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-100">
          Handoff &amp; transfer — agent work-back
        </h1>
        <p className="max-w-3xl text-sm text-slate-400">
          Same cohort as the transfer &amp; handoff funnel (first-occurrence tags in range,
          dedup rule below). Measures{" "}
          <strong className="font-medium text-slate-300">outbound calls</strong> on the lead
          after ISA entry time — D1 only; SMS/email agent touches need a future channel
          model.
        </p>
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
              Assignee from live transfer event (anchor) or first{" "}
              <code className="text-slate-400">lead_assignments</code> row within the funnel
              handoff window after entry.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Agent</th>
                    <th className="py-2 pr-3 text-right">Cohort</th>
                    <th className="py-2 text-right">Touched ≤7d</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_agent.map((r) => (
                    <tr key={r.isa_user_id} className="border-b border-slate-800/80">
                      <td className="py-2 pr-3 text-slate-200">
                        {r.isa_name ?? `User ${r.isa_user_id}`}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.cohort}</td>
                      <td className="py-2 text-right tabular-nums text-emerald-300">
                        {r.touched_168h}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
