/**
 * @file apps/web/src/components/janus/JanusAgentTable.tsx
 * @purpose Janus agent roster table with segment filter, search, and row actions.
 * @connections apps/web/src/pages/ManageJanusPage.tsx, JanusAgentDetailPanel.tsx
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { Fragment, useMemo, useState } from "react";
import type { JanusAgentPublic } from "@fub-isa/shared/janus";
import { JanusAgentDetailPanel } from "./JanusAgentDetailPanel.js";

export type JanusRosterSegment = "active" | "revoked" | "all";

interface Props {
  agents: JanusAgentPublic[];
  loading: boolean;
  busyId: string | null;
  onRotate: (agent: JanusAgentPublic) => void;
  onRevoke: (agent: JanusAgentPublic) => void;
}

function formatRelative(iso: string | null): string {
  if (iso == null) return "Never";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return iso;
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return new Date(t).toLocaleDateString();
}

function formatSyncMs(ms: number | null): string {
  if (ms == null) return "—";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

export function JanusAgentTable({
  agents,
  loading,
  busyId,
  onRotate,
  onRevoke,
}: Props) {
  const [segment, setSegment] = useState<JanusRosterSegment>("active");
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let active = 0;
    let revoked = 0;
    for (const a of agents) {
      if (a.status === "active") active++;
      else revoked++;
    }
    return { active, revoked };
  }, [agents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (segment === "active" && a.status !== "active") return false;
      if (segment === "revoked" && a.status !== "revoked") return false;
      if (!q) return true;
      const name = a.name.toLowerCase();
      const id = a.id.toLowerCase();
      const prefix = (a.tokenPrefix ?? "").toLowerCase();
      const sub = (a.subdomain ?? "").toLowerCase();
      return (
        name.includes(q) ||
        id.includes(q) ||
        prefix.includes(q) ||
        sub.includes(q)
      );
    });
  }, [agents, segment, search]);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/40">
      <div className="border-b border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-100">Janus agents</h2>
          <p className="text-xs text-slate-500">
            {counts.active} active · {counts.revoked} revoked
          </p>
        </div>
        <div
          className="mt-3 inline-flex rounded-full border border-slate-700/90 bg-slate-950/80 p-0.5"
          role="tablist"
          aria-label="Agent segment"
        >
          {(
            [
              ["active", "Active"],
              ["revoked", "Revoked"],
              ["all", "All"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={segment === key}
              onClick={() => setSegment(key)}
              className={[
                "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                segment === key
                  ? "bg-slate-700 text-slate-100"
                  : "text-slate-400 hover:text-slate-200",
              ].join(" ")}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Search name, id, key prefix…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="mt-3 w-full max-w-md rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600"
        />
      </div>

      {loading ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">Loading agents…</p>
      ) : filtered.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">
          No agents match this filter.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Subdomain</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Key prefix</th>
                <th className="px-4 py-2 font-medium">Last seen</th>
                <th className="px-4 py-2 font-medium">Dials today</th>
                <th className="px-4 py-2 font-medium">Latest sync</th>
                <th className="px-4 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((agent) => {
                const isBusy = busyId === agent.id;
                const isActive = agent.status === "active";
                const expanded = detailId === agent.id;
                return (
                  <Fragment key={agent.id}>
                    <tr
                      className="border-b border-slate-800/80 hover:bg-slate-900/50"
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-200">{agent.name}</td>
                      <td className="px-4 py-2.5 text-slate-400">
                        {agent.subdomain ?? "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={[
                            "inline-block rounded-full px-2 py-0.5 text-[11px] font-medium",
                            isActive
                              ? "bg-emerald-900/50 text-emerald-200"
                              : "bg-slate-800 text-slate-400",
                          ].join(" ")}
                        >
                          {agent.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-400">
                        {agent.tokenPrefix ?? "—"}
                      </td>
                      <td
                        className="px-4 py-2.5 text-slate-400"
                        title={agent.lastSeenAt ?? undefined}
                      >
                        {formatRelative(agent.lastSeenAt)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {agent.dialsToday ?? "—"}
                      </td>
                      <td
                        className="px-4 py-2.5 text-slate-400"
                        title={formatSyncMs(agent.latestSyncTimestamp)}
                      >
                        {agent.latestSyncTimestamp != null
                          ? formatRelative(
                              new Date(agent.latestSyncTimestamp).toISOString(),
                            )
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setDetailId(expanded ? null : agent.id)
                            }
                            className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                          >
                            {expanded ? "Hide" : "Details"}
                          </button>
                          {isActive && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onRotate(agent)}
                                className="rounded border border-sky-800/80 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-900/40 disabled:opacity-50"
                              >
                                Rotate key
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onRevoke(agent)}
                                className="rounded border border-red-900/80 px-2 py-1 text-[11px] text-red-200 hover:bg-red-950/50 disabled:opacity-50"
                              >
                                Revoke
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={8} className="p-0">
                          <JanusAgentDetailPanel
                            agentId={agent.id}
                            onClose={() => setDetailId(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
