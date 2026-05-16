/**
 * @file apps/web/src/components/AgentReceiveLeaderboard.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useState } from "react";
import type {
  AgentReceiveLeaderboardRow,
  ReceivingAgentLeaderboardDiagnostics,
  TransferReconciliation,
} from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { TrendArrow, TrendSparkline } from "./TrendSparkline.js";

interface Props {
  rows: AgentReceiveLeaderboardRow[];
  diagnostics?: ReceivingAgentLeaderboardDiagnostics | null;
  /**
   * Range used for the receiving table; we use it to fetch the
   * matching reconciliation report so the footer reflects the same
   * window the table is showing.
   */
  fromIso?: string;
  toIso?: string;
  isaIds?: number[];
  /**
   * When set (including `null`), skips fetching `/api/stats/reconciliation`
   * and uses this value — e.g. same payload as the KPI section from Dashboard.
   */
  sharedReconciliation?: TransferReconciliation | null;
}

function tierLabel(t: AgentReceiveLeaderboardRow["primary_attribution_tier"]): string {
  switch (t) {
    case "confirmed":
      return "Confirmed";
    case "snapshot":
      return "Snapshot";
    case "inferred":
      return "Inferred";
    default:
      return t;
  }
}

function pctDisplay(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return "—";
  return `${(p * 100).toFixed(1)}%`;
}

function pctExactTitle(p: number | null): string | undefined {
  if (p === null || !Number.isFinite(p)) return undefined;
  return `${(p * 100).toFixed(2)}% (exact)`;
}

/**
 * Receiving-agent leaderboard with the reconciliation footer that
 * proves the dashboard's totals add up. The footer pulls
 * `/api/stats/reconciliation` for the same window so a manager can
 * always see why the agent column may be smaller (or larger) than
 * the ISA column on a given day.
 */
export function AgentReceiveLeaderboard({
  rows,
  diagnostics,
  fromIso,
  toIso,
  isaIds = [],
  sharedReconciliation,
}: Props) {
  const [recon, setRecon] = useState<TransferReconciliation | null>(null);
  const [reconError, setReconError] = useState<string | null>(null);
  const isaIdsKey = isaIds.join(",");

  useEffect(() => {
    if (sharedReconciliation !== undefined) {
      setRecon(sharedReconciliation);
      setReconError(null);
      return;
    }
    if (!fromIso || !toIso) return;
    let cancelled = false;
    setRecon(null);
    setReconError(null);
    api
      .reconciliation(fromIso, toIso, { isaIds })
      .then((r) => {
        if (!cancelled) setRecon(r);
      })
      .catch((err) => {
        if (!cancelled) setReconError(getErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso, isaIdsKey, sharedReconciliation]);

  if (rows.length === 0) {
    const cohort = diagnostics?.cohortTransferCount ?? 0;
    const emptyMsg =
      cohort > 0
        ? "No receiving agents could be attributed for the selected ISAs in this range."
        : "No ISA-attributed successful transfers in this range.";
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="p-6 text-center text-sm text-slate-500">{emptyMsg}</div>
        {cohort > 0 && diagnostics && (
          <AttributionDiagnostics diagnostics={diagnostics} variant="prominent" />
        )}
        {recon && <ReconciliationFooter recon={recon} />}
        {reconError && <ReconErrorFooter error={reconError} />}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      {diagnostics && (
        <div className="border-b border-slate-800 px-3 py-2 text-xs text-slate-500">
          Showing top{" "}
          <strong className="text-slate-300">{diagnostics.displayedAgentRows}</strong> of{" "}
          <strong className="text-slate-300">{diagnostics.distinctAgentsBeforeCut}</strong>{" "}
          receiving agents ({diagnostics.topPercentCutoffRule}).
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-4 py-2 text-left">Agent</th>
            <th
              className="px-3 py-2 text-right"
              title="Confirmed resolved TE vs inferred (snapshot + lead)"
            >
              Received
            </th>
            <th
              className="px-3 py-2 text-right"
              title="Share of attributed receiving volume in cohort. Cell shows one decimal; hover for two decimals."
            >
              Share
            </th>
            <th
              className="px-3 py-2 text-left"
              title="Dominant attribution tier for this agent"
            >
              Tier
            </th>
            <th
              className="px-3 py-2 text-right"
              title="Received transfers / day in range"
            >
              Per day
            </th>
            <th
              className="px-3 py-2 text-right"
              title="Resolved / (resolved + monitoring + stale) for this agent on transfer_events. Cell shows one decimal; hover for two decimals."
            >
              Acceptance
            </th>
            <th
              className="px-3 py-2 text-left"
              title="OLS slope on smoothed receiving pace (TE-backed)"
            >
              Trend
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr
              key={`${r.agent_user_id}-${idx}`}
              className="border-t border-slate-800 hover:bg-slate-900/40"
            >
              <td className="px-4 py-2 font-medium">
                {r.agent_name ?? `User #${r.agent_user_id}`}
              </td>
              <td
                className="px-3 py-2 text-right tabular-nums font-semibold"
                title={`Confirmed (resolved TE): ${r.transfers_received_confirmed} · Inferred: ${r.transfers_received_inferred}`}
              >
                {r.transfers_received}
                <span className="block text-[10px] font-normal text-slate-500">
                  {r.transfers_received_confirmed}c · {r.transfers_received_inferred}i
                </span>
              </td>
              <td
                className="px-3 py-2 text-right tabular-nums text-slate-300"
                title={pctExactTitle(r.pct_share_of_attributed)}
              >
                {pctDisplay(r.pct_share_of_attributed)}
              </td>
              <td className="px-3 py-2">
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
                  {tierLabel(r.primary_attribution_tier)}
                </span>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {r.transfers_per_day === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  r.transfers_per_day.toFixed(2)
                )}
              </td>
              <td
                className="px-3 py-2 text-right tabular-nums"
                title={pctExactTitle(r.acceptance_rate)}
              >
                {r.acceptance_rate === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  pctDisplay(r.acceptance_rate)
                )}
              </td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <TrendArrow direction={r.trend_direction} />
                  <TrendSparkline
                    values={r.sparkline}
                    direction={r.trend_direction}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {diagnostics && <AttributionDiagnostics diagnostics={diagnostics} variant="compact" />}
      {recon && <ReconciliationFooter recon={recon} />}
      {reconError && <ReconErrorFooter error={reconError} />}
    </div>
  );
}

function AttributionDiagnostics({
  diagnostics,
  variant,
}: {
  diagnostics: ReceivingAgentLeaderboardDiagnostics;
  variant: "compact" | "prominent";
}) {
  const box =
    variant === "prominent"
      ? "mx-4 mb-4 rounded border border-amber-900/50 bg-amber-950/20 p-3 text-xs text-amber-100/90"
      : "border-t border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-500";
  return (
    <div className={box}>
      <div className="font-medium text-slate-400">Attribution diagnostics</div>
      <div className="mt-1 grid gap-0.5 font-mono">
        <span>
          ISA filter chips:{" "}
          {diagnostics.selectedIsaFilterCount === 0 ? "all roster" : diagnostics.selectedIsaFilterCount}
        </span>
        <span>Cohort transfers (ISA successes in range): {diagnostics.cohortTransferCount}</span>
        <span>
          Tier — confirmed: {diagnostics.tierConfirmedCount}, snapshot: {diagnostics.tierSnapshotCount},
          inferred (lead): {diagnostics.tierInferredCount}, unresolved: {diagnostics.unresolvedTransferCount}
        </span>
        <span>Attributed total: {diagnostics.totalAttributedTransfers}</span>
        <span>
          Rows shown: {diagnostics.displayedAgentRows} / {diagnostics.distinctAgentsBeforeCut} agents —{" "}
          {diagnostics.topPercentCutoffRule}
        </span>
      </div>
    </div>
  );
}

function ReconciliationFooter({ recon }: { recon: TransferReconciliation }) {
  const mismatchClass =
    recon.netMismatch > 0
      ? "text-amber-300"
      : recon.netMismatch < 0
        ? "text-rose-300"
        : "text-emerald-300";
  return (
    <div className="border-t border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>
          ISA-generated <strong className="text-slate-200">{recon.isaGeneratedTotal}</strong>
        </span>
        <span>
          Agent-received{" "}
          <strong className="text-slate-200">{recon.agentReceivedTotal}</strong>
        </span>
        <span className={mismatchClass}>
          Net mismatch{" "}
          <strong>
            {recon.netMismatch > 0 ? `+${recon.netMismatch}` : recon.netMismatch}
          </strong>
        </span>
        <span>
          In flight{" "}
          <strong className="text-slate-200">{recon.inFlightMonitoring}</strong>
        </span>
        <span>
          Stale unreceived{" "}
          <strong className="text-slate-200">{recon.staleUnreceived}</strong>
        </span>
        <span>
          Tagged w/o transfer-event{" "}
          <strong className="text-slate-200">{recon.taggedWithoutTransferEvent}</strong>
        </span>
        <span>
          Received w/o tag{" "}
          <strong className="text-slate-200">{recon.receivedWithoutTag}</strong>
        </span>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Leaderboard counts may include inferred receiving agents; Agent-received above counts resolved{" "}
        <code className="text-slate-400">transfer_events</code> only.
      </p>
      {recon.agentReceivedTotal === 0 && recon.isaGeneratedTotal > 0 && (
        <p className="mt-2 text-[11px] text-slate-500">
          Net mismatch matches ISA-generated because Agent-received is zero until FUB resolves transfers (
          <span className="text-slate-400">transferred_to_agent_id</span> on resolved rows). Check in
          flight, stale unreceived, and tagged-without-transfer-event above.
        </p>
      )}
    </div>
  );
}

function ReconErrorFooter({ error }: { error: string }) {
  return (
    <div className="border-t border-slate-800 bg-slate-950/50 p-3 text-xs text-rose-400">
      Reconciliation unavailable: {error}
    </div>
  );
}
