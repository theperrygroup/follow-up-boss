/**
 * @file apps/web/src/components/IsaPipelineSnapshot.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  IsaPipelineSnapshotAssigneeRow,
  IsaPipelineSnapshotResponse,
} from "@fub-isa/shared/types";
import type { IsaTag } from "@fub-isa/shared/tags";
import { TAG_LABELS } from "@fub-isa/shared/tags";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

const COLLAPSE_TEAM_KEY = "hephaestus_isa_pipeline_team_collapsed";
const COLLAPSE_ASSIGNEE_KEY = "hephaestus_isa_pipeline_assignee_collapsed";

function readCollapsed(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(key: string, v: boolean): void {
  try {
    sessionStorage.setItem(key, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function assigneeLabel(row: IsaPipelineSnapshotAssigneeRow): string {
  if (row.assignee_name?.trim()) return row.assignee_name.trim();
  if (row.assigned_user_id != null) return `User #${row.assigned_user_id}`;
  return "Unassigned";
}

export function IsaPipelineSnapshot({ isaIds }: { isaIds: number[] }) {
  const [collapsedTeam, setCollapsedTeam] = useState(() =>
    readCollapsed(COLLAPSE_TEAM_KEY),
  );
  const [collapsedAssignee, setCollapsedAssignee] = useState(() =>
    readCollapsed(COLLAPSE_ASSIGNEE_KEY),
  );
  const [data, setData] = useState<IsaPipelineSnapshotResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);

  const isaIdsKey = isaIds.join(",");
  const isaIdsRef = useRef(isaIds);
  isaIdsRef.current = isaIds;

  const load = useCallback(async () => {
    try {
      setError(null);
      const ids = isaIdsRef.current;
      const res = await api.isaPipelineSnapshot({
        isaIds: ids.length > 0 ? ids : undefined,
      });
      setData(res);
      setLastOkAt(Date.now());
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [isaIdsKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const tags = data?.tag_order ?? [];
  const totals = data?.totals;
  const rows = data?.rows ?? [];

  const toggleTeam = () => {
    const next = !collapsedTeam;
    setCollapsedTeam(next);
    writeCollapsed(COLLAPSE_TEAM_KEY, next);
  };

  const toggleAssignee = () => {
    const next = !collapsedAssignee;
    setCollapsedAssignee(next);
    writeCollapsed(COLLAPSE_ASSIGNEE_KEY, next);
  };

  const teamCollapsedSummary =
    totals != null ? (
      <span className="tabular-nums text-slate-200">
        {totals.total_distinct_isa_leads.toLocaleString()} distinct leads with any ISA tag ·{" "}
        {tags
          .filter((t) => totals.counts_by_tag[t] > 0)
          .slice(0, 4)
          .map((t) => `${TAG_LABELS[t]} ${totals.counts_by_tag[t]}`)
          .join(" · ")}
        {tags.filter((t) => totals.counts_by_tag[t] > 0).length > 4 ? " · …" : ""}
      </span>
    ) : null;

  return (
    <section className="space-y-4">
      {error && (
        <div className="rounded-lg border border-rose-800/60 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/40 px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleTeam}
            className="flex items-center gap-2 text-left text-sm font-medium text-slate-300 hover:text-slate-100"
            aria-expanded={!collapsedTeam}
          >
            <span className="text-slate-500 transition-transform duration-200">
              {collapsedTeam ? "▸" : "▾"}
            </span>
            ISA pipeline — team tag totals
          </button>
          <span className="text-xs text-slate-500">
            {loading && !data ? "Loading…" : lastOkAt != null ? "Snapshot loaded" : ""}
          </span>
        </div>

        {collapsedTeam && !error && loading && !totals && (
          <p className="text-xs text-slate-500">Loading ISA pipeline snapshot…</p>
        )}

        {collapsedTeam && !error && totals && (
          <p className="text-xs leading-snug text-slate-400">
            <span className="font-medium text-slate-300">D1 snapshot</span>{" "}
            {teamCollapsedSummary}
            <span className="text-slate-500"> · Click header to expand tag grid.</span>
          </p>
        )}

        {!collapsedTeam && totals && (
          <div className="flex flex-wrap gap-2">
            <div className="rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Distinct leads
              </p>
              <p className="text-lg font-semibold tabular-nums text-slate-100">
                {totals.total_distinct_isa_leads.toLocaleString()}
              </p>
            </div>
            {tags.map((t: IsaTag) => (
              <div
                key={t}
                className="min-w-[8rem] rounded-lg border border-slate-700 bg-slate-900/40 px-2 py-2"
                title={t}
              >
                <p className="text-[10px] leading-tight text-slate-500">{TAG_LABELS[t]}</p>
                <p className="text-base font-semibold tabular-nums text-slate-200">
                  {totals.counts_by_tag[t].toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/40 px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleAssignee}
            className="flex items-center gap-2 text-left text-sm font-medium text-slate-300 hover:text-slate-100"
            aria-expanded={!collapsedAssignee}
          >
            <span className="text-slate-500 transition-transform duration-200">
              {collapsedAssignee ? "▸" : "▾"}
            </span>
            ISA pipeline — by assignee
          </button>
        </div>

        {collapsedAssignee && !error && totals && (
          <p className="text-xs leading-snug text-slate-400">
            <span className="font-medium text-slate-300">
              {rows.length.toLocaleString()} assignee bucket
              {rows.length === 1 ? "" : "s"}
            </span>
            <span className="tabular-nums text-slate-200">
              {" "}
              · {totals.total_distinct_isa_leads.toLocaleString()} distinct ISA-tagged leads
            </span>
            {rows[0] != null ? (
              <span className="text-slate-500">
                {" "}
                · Top: {assigneeLabel(rows[0])} ({rows[0].total_distinct_isa_leads})
              </span>
            ) : null}
            <span className="text-slate-500"> · Click header for full table.</span>
          </p>
        )}

        {!collapsedAssignee && data && !error && (
          <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
            <table className="min-w-full border-collapse text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/80">
                  <th className="sticky left-0 z-10 bg-slate-900/95 px-2 py-2 font-medium text-slate-400">
                    Assignee
                  </th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium text-slate-400">
                    ID
                  </th>
                  {tags.map((t: IsaTag) => (
                    <th
                      key={t}
                      className="max-w-[6rem] whitespace-normal px-1 py-2 font-medium text-slate-400"
                      title={t}
                    >
                      {TAG_LABELS[t]}
                    </th>
                  ))}
                  <th className="whitespace-nowrap px-2 py-2 font-medium text-slate-300">
                    Distinct
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.assigned_user_id ?? "unassigned"}
                    className="border-b border-slate-800/80 hover:bg-slate-800/30"
                  >
                    <td className="sticky left-0 z-10 bg-slate-900/90 px-2 py-1.5 text-slate-200">
                      {assigneeLabel(r)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-slate-500">
                      {r.assigned_user_id ?? "—"}
                    </td>
                    {tags.map((t: IsaTag) => (
                      <td key={t} className="px-1 py-1.5 text-center tabular-nums text-slate-300">
                        {r.counts_by_tag[t].toLocaleString()}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-2 py-1.5 font-medium tabular-nums text-slate-100">
                      {r.total_distinct_isa_leads.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 0 && totals ? (
                <tfoot>
                  <tr className="border-t border-slate-600 bg-slate-900/70 font-medium">
                    <td className="sticky left-0 z-10 bg-slate-900/95 px-2 py-2 text-slate-200">
                      TOTAL (sum across assignees)
                    </td>
                    <td className="px-2 py-2 text-slate-500">—</td>
                    {tags.map((t: IsaTag) => (
                      <td key={t} className="px-1 py-2 text-center tabular-nums text-slate-200">
                        {totals.counts_by_tag[t].toLocaleString()}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums text-slate-100">
                      {totals.total_distinct_isa_leads.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        )}
      </div>

      <p className="text-[11px] leading-snug text-slate-600">
        Point-in-time D1 inventory (not filtered by the KPI date range above). Source: Dashboard D1 (
        <code className="rounded bg-slate-900 px-1">leads.tag_state_json</code> +{" "}
        <code className="rounded bg-slate-900 px-1">last_seen_assigned_user_id</code>) synced via webhooks and
        reconcile — may lag Follow Up Boss. For live FUB parity run{" "}
        <code className="rounded bg-slate-900 px-1">npm --workspace apps/api run export:agent-isa-pipeline-counts</code>.
        {data?.generated_at != null ? (
          <>
            {" "}
            Snapshot time: <span className="tabular-nums">{data.generated_at}</span>.
          </>
        ) : null}
      </p>
    </section>
  );
}
