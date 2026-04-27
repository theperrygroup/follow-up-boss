import { useEffect, useState } from "react";
import type {
  AgentReceiveLeaderboardRow,
  TransferReconciliation,
} from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { TrendArrow, TrendSparkline } from "./TrendSparkline.js";

interface Props {
  rows: AgentReceiveLeaderboardRow[];
  /**
   * Range used for the receiving table; we use it to fetch the
   * matching reconciliation report so the footer reflects the same
   * window the table is showing.
   */
  fromIso?: string;
  toIso?: string;
  isaIds?: number[];
}

/**
 * Receiving-agent leaderboard with the reconciliation footer that
 * proves the dashboard's totals add up. The footer pulls
 * `/api/stats/reconciliation` for the same window so a manager can
 * always see why the agent column may be smaller (or larger) than
 * the ISA column on a given day.
 */
export function AgentReceiveLeaderboard({ rows, fromIso, toIso, isaIds = [] }: Props) {
  const [recon, setRecon] = useState<TransferReconciliation | null>(null);
  const [reconError, setReconError] = useState<string | null>(null);
  const isaIdsKey = isaIds.join(",");

  useEffect(() => {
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
  }, [fromIso, toIso, isaIdsKey]);

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="p-6 text-center text-sm text-slate-500">
          No resolved transfers in this range yet.
        </div>
        {recon && <ReconciliationFooter recon={recon} />}
        {reconError && <ReconErrorFooter error={reconError} />}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-4 py-2 text-left">Agent</th>
            <th className="px-3 py-2 text-right">Received</th>
            <th
              className="px-3 py-2 text-right"
              title="Received transfers / day in range"
            >
              Per day
            </th>
            <th
              className="px-3 py-2 text-right"
              title="Resolved / (resolved + monitoring + stale) for this agent"
            >
              Acceptance
            </th>
            <th
              className="px-3 py-2 text-left"
              title="OLS slope on smoothed receiving pace"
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
              <td className="px-3 py-2 text-right tabular-nums font-semibold">
                {r.transfers_received}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {r.transfers_per_day === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  r.transfers_per_day.toFixed(2)
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {r.acceptance_rate === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  `${Math.round(r.acceptance_rate * 100)}%`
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
      {recon && <ReconciliationFooter recon={recon} />}
      {reconError && <ReconErrorFooter error={reconError} />}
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
