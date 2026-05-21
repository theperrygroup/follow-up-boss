/**
 * @file apps/web/src/components/ManageIsasModal.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-19
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { IsaActivationHint, IsaRow } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

interface Props {
  open: boolean;
  onClose: () => void;
}

type RosterSegment = "current" | "departed" | "hidden" | "all";

function rosterSegment(row: IsaRow): "current" | "departed" | "hidden" {
  if (row.active === 0) return "hidden";
  if (row.departed_at != null && row.departed_at.length > 0) return "departed";
  return "current";
}

function formatDepartedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

export function ManageIsasModal({ open, onClose }: Props) {
  const [rows, setRows] = useState<IsaRow[]>([]);
  const [hints, setHints] = useState<IsaActivationHint[]>([]);
  const [segment, setSegment] = useState<RosterSegment>("current");
  const [search, setSearch] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [savingIds, setSavingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const hintsById = useMemo(() => {
    const m = new Map<number, IsaActivationHint>();
    for (const h of hints) m.set(h.fub_user_id, h);
    return m;
  }, [hints]);

  const loadRoster = async () => {
    const [isaRes, hintRes] = await Promise.all([api.isasAll(), api.isaActivationHints()]);
    setRows(isaRes.rows);
    setHints(hintRes.rows);
    setLastRefreshedAt(new Date());
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setToast(null);
    void loadRoster()
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    const t = window.setTimeout(() => searchRef.current?.focus(), 50);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.clearTimeout(t);
    };
  }, [open, onClose]);

  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      const ah = hintsById.get(a.fub_user_id);
      const bh = hintsById.get(b.fub_user_id);
      const aNeeds =
        a.active === 0 &&
        (ah?.has_recent_calls_7d === true || ah?.has_recent_tag_events_7d === true);
      const bNeeds =
        b.active === 0 &&
        (bh?.has_recent_calls_7d === true || bh?.has_recent_tag_events_7d === true);
      if (aNeeds !== bNeeds) return aNeeds ? -1 : 1;
      return (a.name ?? "").localeCompare(b.name ?? "");
    });
  }, [rows, hintsById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedRows.filter((r) => {
      if (segment !== "all" && rosterSegment(r) !== segment) return false;
      if (!q) return true;
      const name = (r.name ?? "").toLowerCase();
      const email = (r.email ?? "").toLowerCase();
      const idStr = String(r.fub_user_id);
      return name.includes(q) || email.includes(q) || idStr.includes(q);
    });
  }, [sortedRows, search, segment]);

  const counts = useMemo(() => {
    let current = 0;
    let departed = 0;
    let hidden = 0;
    for (const r of rows) {
      const seg = rosterSegment(r);
      if (seg === "current") current++;
      else if (seg === "departed") departed++;
      else hidden++;
    }
    return { current, departed, hidden };
  }, [rows]);

  const activationHintCount = useMemo(
    () =>
      hints.filter(
        (h) => h.has_recent_calls_7d || h.has_recent_tag_events_7d,
      ).length,
    [hints],
  );

  const refresh = async () => {
    setSyncing(true);
    setError(null);
    setToast(null);
    try {
      await api.syncIsas();
      await loadRoster();
      const freshHints = await api.isaActivationHints();
      const n = freshHints.rows.filter(
        (h) => h.has_recent_calls_7d || h.has_recent_tag_events_7d,
      ).length;
      if (n > 0) {
        setToast(`${n} user${n === 1 ? "" : "s"} have recent activity and need activation for Live activity.`);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  };

  const patchIsa = async (
    id: number,
    patch: { active?: boolean; departed_at?: string | null },
    optimistic: (row: IsaRow) => IsaRow,
  ) => {
    const prev = rows.find((r) => r.fub_user_id === id);
    setRows((cur) => cur.map((r) => (r.fub_user_id === id ? optimistic(r) : r)));
    setSavingIds((cur) => {
      const n = new Set(cur);
      n.add(id);
      return n;
    });
    try {
      await api.updateIsa(id, patch);
    } catch (err) {
      if (prev) {
        setRows((cur) => cur.map((r) => (r.fub_user_id === id ? prev : r)));
      }
      setError(getErrorMessage(err));
    } finally {
      setSavingIds((cur) => {
        const n = new Set(cur);
        n.delete(id);
        return n;
      });
    }
  };

  const toggleActive = async (row: IsaRow, next: boolean) => {
    const id = row.fub_user_id;
    await patchIsa(
      id,
      next ? { active: true, departed_at: null } : { active: false },
      (r) => ({
        ...r,
        active: next ? 1 : 0,
        departed_at: next ? null : r.departed_at,
      }),
    );
  };

  const markDeparted = async (row: IsaRow) => {
    const at = new Date().toISOString();
    await patchIsa(
      row.fub_user_id,
      { active: true, departed_at: at },
      (r) => ({ ...r, active: 1, departed_at: at }),
    );
  };

  const restoreFromDeparted = async (row: IsaRow) => {
    await patchIsa(
      row.fub_user_id,
      { departed_at: null },
      (r) => ({ ...r, departed_at: null }),
    );
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Manage ISAs</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Pick which Follow Up Boss users appear on the dashboard and Live activity feed.
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {lastRefreshedAt
                ? `Last refreshed ${lastRefreshedAt.toLocaleString()}`
                : "Not refreshed yet"}
              {" · "}
              {counts.current} current · {counts.departed} departed · {counts.hidden} hidden
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void refresh()}
              disabled={syncing || loading}
              className="rounded-lg border border-sky-700 bg-sky-900/40 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-900/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {syncing ? "Refreshing…" : "Refresh from FUB"}
            </button>
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              ✕
            </button>
          </div>
        </header>

        <div className="border-b border-slate-800 px-5 py-3">
          <div
            className="mb-3 inline-flex rounded-full border border-slate-700/90 bg-slate-950/80 p-0.5"
            role="tablist"
            aria-label="Roster segment"
          >
            {(
              [
                ["current", "Current"],
                ["departed", "Departed"],
                ["hidden", "Hidden"],
                ["all", "All"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={segment === id}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  segment === id
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-500 hover:text-slate-300"
                }`}
                onClick={() => setSegment(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, or user ID…"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-600 focus:outline-none"
          />
        </div>

        {toast && (
          <div className="border-b border-amber-900/50 bg-amber-950/40 px-5 py-2 text-xs text-amber-200">
            {toast}
          </div>
        )}

        {error && (
          <div className="border-b border-red-900/60 bg-red-950/40 px-5 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {loading && rows.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              Loading users…
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              {rows.length === 0
                ? 'No users yet — click "Refresh from FUB" to pull the user list.'
                : "No users match this filter."}
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {filtered.map((r) => {
                const seg = rosterSegment(r);
                const checked = r.active === 1 && seg === "current";
                const saving = savingIds.has(r.fub_user_id);
                const hint = hintsById.get(r.fub_user_id);
                const needsActivation =
                  r.active === 0 &&
                  (hint?.has_recent_calls_7d === true ||
                    hint?.has_recent_tag_events_7d === true);
                return (
                  <li
                    key={r.fub_user_id}
                    className="flex flex-col gap-2 px-5 py-2.5 hover:bg-slate-900/60 sm:flex-row sm:items-center"
                  >
                    <label className="flex flex-1 cursor-pointer items-start gap-3 sm:items-center">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={saving || seg === "departed"}
                        onChange={(e) => toggleActive(r, e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-600 sm:mt-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-100">
                          {r.name ?? `User #${r.fub_user_id}`}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {r.email ?? `#${r.fub_user_id}`}
                        </p>
                        {needsActivation ? (
                          <p className="mt-1 text-[10px] font-medium text-amber-400/90">
                            Recent activity — activate to show on Live activity
                          </p>
                        ) : null}
                      </div>
                    </label>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 pl-7 sm:pl-0">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                          seg === "current"
                            ? "bg-emerald-900/60 text-emerald-300"
                            : seg === "departed"
                              ? "bg-amber-900/40 text-amber-300"
                              : "bg-slate-800 text-slate-500"
                        }`}
                      >
                        {seg === "departed" && r.departed_at
                          ? `Departed ${formatDepartedAt(r.departed_at)}`
                          : seg === "current"
                            ? "Active"
                            : seg === "departed"
                              ? "Departed"
                              : "Hidden"}
                      </span>
                      {seg === "current" ? (
                        <button
                          type="button"
                          disabled={saving}
                          className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:border-amber-700/60 hover:text-amber-200 disabled:opacity-50"
                          onClick={() => void markDeparted(r)}
                        >
                          Mark departed
                        </button>
                      ) : null}
                      {seg === "departed" ? (
                        <button
                          type="button"
                          disabled={saving}
                          className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:border-emerald-700/60 hover:text-emerald-200 disabled:opacity-50"
                          onClick={() => void restoreFromDeparted(r)}
                        >
                          Restore
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-slate-800 px-5 py-3">
          {activationHintCount > 0 && segment !== "hidden" ? (
            <p className="text-[10px] text-amber-400/80">
              {activationHintCount} inactive with recent activity
            </p>
          ) : (
            <span />
          )}
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
