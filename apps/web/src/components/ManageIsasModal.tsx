/**
 * @file apps/web/src/components/ManageIsasModal.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { IsaRow } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function ManageIsasModal({ open, onClose }: Props) {
  const [rows, setRows] = useState<IsaRow[]>([]);
  const [search, setSearch] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [savingIds, setSavingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .isasAll()
      .then((r) => {
        if (cancelled) return;
        setRows(r.rows);
        setLastRefreshedAt(new Date());
      })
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const name = (r.name ?? "").toLowerCase();
      const email = (r.email ?? "").toLowerCase();
      const idStr = String(r.fub_user_id);
      return name.includes(q) || email.includes(q) || idStr.includes(q);
    });
  }, [rows, search]);

  const activeCount = useMemo(
    () => rows.reduce((acc, r) => acc + (r.active === 1 ? 1 : 0), 0),
    [rows],
  );

  const refresh = async () => {
    setSyncing(true);
    setError(null);
    try {
      await api.syncIsas();
      const r = await api.isasAll();
      setRows(r.rows);
      setLastRefreshedAt(new Date());
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  };

  const toggleActive = async (row: IsaRow, next: boolean) => {
    const id = row.fub_user_id;
    const prevActive = row.active;
    setRows((cur) =>
      cur.map((r) =>
        r.fub_user_id === id ? { ...r, active: next ? 1 : 0 } : r,
      ),
    );
    setSavingIds((cur) => {
      const n = new Set(cur);
      n.add(id);
      return n;
    });
    try {
      await api.updateIsa(id, { active: next });
    } catch (err) {
      setRows((cur) =>
        cur.map((r) =>
          r.fub_user_id === id ? { ...r, active: prevActive } : r,
        ),
      );
      setError(getErrorMessage(err));
    } finally {
      setSavingIds((cur) => {
        const n = new Set(cur);
        n.delete(id);
        return n;
      });
    }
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
              Pick which Follow Up Boss users appear in the dashboard ISA filter.
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {lastRefreshedAt
                ? `Last refreshed ${lastRefreshedAt.toLocaleString()}`
                : "Not refreshed yet"}
              {" · "}
              {activeCount} of {rows.length} shown on dashboard
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={refresh}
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
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, or user ID…"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-600 focus:outline-none"
          />
        </div>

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
                : "No users match that search."}
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {filtered.map((r) => {
                const checked = r.active === 1;
                const saving = savingIds.has(r.fub_user_id);
                return (
                  <li
                    key={r.fub_user_id}
                    className="flex items-center gap-3 px-5 py-2.5 hover:bg-slate-900/60"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={saving}
                        onChange={(e) => toggleActive(r, e.target.checked)}
                        className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-600"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-100">
                          {r.name ?? `User #${r.fub_user_id}`}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {r.email ?? `#${r.fub_user_id}`}
                        </p>
                      </div>
                    </label>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                        checked
                          ? "bg-emerald-900/60 text-emerald-300"
                          : "bg-slate-800 text-slate-500"
                      }`}
                    >
                      {saving ? "…" : checked ? "Shown" : "Hidden"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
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
