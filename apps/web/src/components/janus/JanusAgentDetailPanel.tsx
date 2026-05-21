/**
 * @file apps/web/src/components/janus/JanusAgentDetailPanel.tsx
 * @purpose Expanded agent detail: latest snapshot metrics + sync history.
 * @connections apps/web/src/lib/api.ts (`janus.agentDetail`)
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { useEffect, useState } from "react";
import type { JanusAgentDetailResponse } from "../../lib/api.js";
import { api } from "../../lib/api.js";
import { getErrorMessage } from "../../lib/errors.js";

interface Props {
  agentId: string;
  onClose: () => void;
}

function formatTs(ms: number | null): string {
  if (ms == null) return "—";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

export function JanusAgentDetailPanel({ agentId, onClose }: Props) {
  const [data, setData] = useState<JanusAgentDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void api.janus
      .agentDetail(agentId)
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  if (loading) {
    return (
      <div className="border-t border-slate-800 bg-slate-950/80 px-4 py-3 text-sm text-slate-400">
        Loading details…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-t border-slate-800 bg-slate-950/80 px-4 py-3 text-sm text-red-300">
        {error}
        <button
          type="button"
          onClick={onClose}
          className="ml-3 text-xs text-slate-400 underline hover:text-slate-200"
        >
          Close
        </button>
      </div>
    );
  }

  if (!data) return null;

  const latest = data.latest;

  return (
    <div className="border-t border-slate-800 bg-slate-950/80 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-200">{data.agent.name}</p>
          <p className="font-mono text-[11px] text-slate-500">{data.agent.id}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-400 hover:bg-slate-800"
        >
          Close
        </button>
      </div>

      {latest ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-slate-500">Status</dt>
            <dd className="text-slate-200">{latest.status}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Dials</dt>
            <dd className="text-slate-200">{latest.dials}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Transfers</dt>
            <dd className="text-slate-200">{latest.transfers}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Connect %</dt>
            <dd className="text-slate-200">{latest.connectRate}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Received</dt>
            <dd className="text-slate-200">{latest.receivedAt}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Sync time</dt>
            <dd className="text-slate-200">{formatTs(latest.syncTimestamp)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Subdomain</dt>
            <dd className="text-slate-200">{latest.subdomain}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Dials/hr</dt>
            <dd className="text-slate-200">{latest.dialsPerHour}</dd>
          </div>
        </dl>
      ) : (
        <p className="mt-3 text-xs text-slate-500">No snapshot stored yet.</p>
      )}

      <button
        type="button"
        onClick={() => setHistoryOpen((v) => !v)}
        className="mt-4 text-xs font-medium text-sky-300 hover:text-sky-200"
      >
        {historyOpen ? "Hide" : "Show"} sync history ({data.history.length} rows)
      </button>

      {historyOpen && (
        <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-800">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-500">
              <tr>
                <th className="px-2 py-1.5">Received</th>
                <th className="px-2 py-1.5">Sync timestamp</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={`${h.syncTimestamp}-${h.receivedAt}`} className="border-t border-slate-800/80">
                  <td className="px-2 py-1.5 text-slate-300">{h.receivedAt}</td>
                  <td className="px-2 py-1.5 font-mono text-slate-400">
                    {formatTs(h.syncTimestamp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
