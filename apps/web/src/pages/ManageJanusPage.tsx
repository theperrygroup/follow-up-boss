/**
 * @file apps/web/src/pages/ManageJanusPage.tsx
 * @purpose Admin page: issue Janus sync keys, copy webhook URL, rotate/revoke agents.
 * @connections apps/web/src/lib/api.ts, apps/web/src/components/janus/*
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { JanusAgentLive, JanusAgentPublic } from "@fub-isa/shared/janus";
import { JanusAgentTable } from "../components/janus/JanusAgentTable.js";
import { JanusSetupCard } from "../components/janus/JanusSetupCard.js";
import { JanusTokenRevealDialog } from "../components/janus/JanusTokenRevealDialog.js";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

type PendingToken = {
  agentName: string;
  plaintextToken: string;
  instructions: string;
};

type ConfirmAction =
  | { kind: "rotate"; agent: JanusAgentPublic }
  | { kind: "revoke"; agent: JanusAgentPublic };

export function ManageJanusPage() {
  const [agents, setAgents] = useState<JanusAgentPublic[]>([]);
  const [liveAgents, setLiveAgents] = useState<JanusAgentLive[]>([]);
  const [liveAsOf, setLiveAsOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [createName, setCreateName] = useState("");
  const [createSubdomain, setCreateSubdomain] = useState("");
  const [creating, setCreating] = useState(false);

  const [pendingToken, setPendingToken] = useState<PendingToken | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const loadAll = useCallback(async () => {
    const [listRes, liveRes] = await Promise.all([
      api.janus.listAgents(),
      api.janus.live(),
    ]);
    setAgents(listRes.agents);
    setLiveAgents(liveRes.agents);
    setLiveAsOf(liveRes.asOf);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadAll()
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const name = createName.trim();
    if (!name) return;
    setCreating(true);
    setError(null);
    try {
      const subdomain = createSubdomain.trim();
      const res = await api.janus.createAgent(
        subdomain.length > 0 ? { name, subdomain } : { name },
      );
      setPendingToken({
        agentName: res.agent.name,
        plaintextToken: res.plaintextToken,
        instructions: res.instructions,
      });
      setCreateName("");
      setCreateSubdomain("");
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    const { agent } = confirmAction;
    setConfirmAction(null);
    setBusyId(agent.id);
    setError(null);
    try {
      if (confirmAction.kind === "rotate") {
        const res = await api.janus.rotateAgent(agent.id);
        setPendingToken({
          agentName: res.agent.name,
          plaintextToken: res.plaintextToken,
          instructions: res.instructions,
        });
      } else {
        await api.janus.revokeAgent(agent.id);
      }
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleTokenAcknowledge = () => {
    setPendingToken(null);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 lg:px-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Manage Janus</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Issue per-ISA Dashboard Sync Keys and monitor extension ingest. Dashboard
            operators only — ISAs paste keys you provide into the Janus extension.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading || refreshing}
          className="rounded-lg border border-sky-700 bg-sky-900/40 px-4 py-2 text-sm font-medium text-sky-100 hover:bg-sky-900/70 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      <div className="space-y-6">
        <JanusSetupCard />

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
          <h2 className="text-base font-semibold text-slate-100">Create agent</h2>
          <p className="mt-1 text-sm text-slate-400">
            Registers a new ISA in Janus ingest and issues their first sync key.
          </p>
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-slate-400">
              <span>Name</span>
              <input
                required
                aria-label="Name"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="Jane Doe"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs text-slate-400">
              <span>Subdomain (optional)</span>
              <input
                aria-label="Subdomain (optional)"
                value={createSubdomain}
                onChange={(e) => setCreateSubdomain(e.target.value)}
                placeholder="theperry2"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <button
              type="submit"
              disabled={creating || !createName.trim()}
              className="rounded-lg border border-emerald-800 bg-emerald-900/50 px-4 py-2 text-sm font-medium text-emerald-100 hover:bg-emerald-900/80 disabled:opacity-50"
            >
              {creating ? "Creating…" : "Create & issue key"}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">Syncing today</h2>
            {liveAsOf && (
              <p className="text-xs text-slate-500">As of {liveAsOf}</p>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Active agents with at least one snapshot received today (UTC). Confirms the
            extension is posting successfully.
          </p>
          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading…</p>
          ) : liveAgents.length === 0 ? (
            <p className="mt-4 text-sm text-amber-200/80">
              No snapshots today — verify webhook URL, sync key, and extension
              host_permissions.
            </p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-2">
              {liveAgents.map((a) => (
                <li
                  key={a.agentId}
                  className="rounded-lg border border-emerald-900/50 bg-emerald-950/30 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-emerald-100">{a.name}</span>
                  <span className="ml-2 text-emerald-200/70">{a.dials} dials</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <JanusAgentTable
          agents={agents}
          loading={loading}
          busyId={busyId}
          onRotate={(agent) => setConfirmAction({ kind: "rotate", agent })}
          onRevoke={(agent) => setConfirmAction({ kind: "revoke", agent })}
        />
      </div>

      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-950 p-5">
            <h3 className="text-lg font-semibold text-slate-100">
              {confirmAction.kind === "rotate" ? "Rotate sync key?" : "Revoke agent?"}
            </h3>
            <p className="mt-2 text-sm text-slate-400">
              {confirmAction.kind === "rotate" ? (
                <>
                  A new key will be issued for <strong>{confirmAction.agent.name}</strong>.
                  The old key stops working immediately. You must send the new key to the
                  ISA.
                </>
              ) : (
                <>
                  <strong>{confirmAction.agent.name}</strong> will be revoked. Their
                  extension will receive 401 on sync until a new agent is created.
                </>
              )}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void runConfirmedAction()}
                className={[
                  "rounded-lg px-4 py-2 text-sm font-medium",
                  confirmAction.kind === "revoke"
                    ? "bg-red-900/80 text-red-100 hover:bg-red-900"
                    : "bg-sky-900/80 text-sky-100 hover:bg-sky-900",
                ].join(" ")}
              >
                {confirmAction.kind === "rotate" ? "Rotate key" : "Revoke"}
              </button>
            </div>
          </div>
        </div>
      )}

      <JanusTokenRevealDialog
        open={pendingToken != null}
        agentName={pendingToken?.agentName ?? ""}
        plaintextToken={pendingToken?.plaintextToken ?? ""}
        instructions={pendingToken?.instructions ?? ""}
        onAcknowledge={handleTokenAcknowledge}
      />
    </div>
  );
}
