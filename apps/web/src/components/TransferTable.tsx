import type { TransferEventDetail, TransferQaStatus } from "@fub-isa/shared/types";
import { FubLeadLink } from "./FubLeadLink.js";

interface Props {
  rows: TransferEventDetail[];
  onQaStatusChange: (transferId: number, qaStatus: TransferQaStatus) => void;
}

function formatStatus(s: TransferEventDetail["status"]): { label: string; cls: string } {
  switch (s) {
    case "monitoring":
      return { label: "Monitoring", cls: "bg-amber-500/10 text-amber-300" };
    case "resolved":
      return { label: "Resolved", cls: "bg-emerald-500/10 text-emerald-300" };
    case "stale":
      return { label: "Stale", cls: "bg-slate-500/10 text-slate-300" };
  }
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatReceivingAgent(r: TransferEventDetail): {
  label: string;
  muted: boolean;
} {
  if (r.transferred_to_agent_name) {
    return { label: r.transferred_to_agent_name, muted: false };
  }
  if (r.transferred_to_agent_id != null) {
    return { label: `(Agent #${r.transferred_to_agent_id})`, muted: true };
  }
  if (r.status === "monitoring") {
    return { label: "Awaiting agent…", muted: true };
  }
  if (r.status === "stale") {
    return { label: "(No agent recorded)", muted: true };
  }
  return { label: "(Unknown agent)", muted: true };
}

function formatQaStatusLabel(status: TransferQaStatus): string {
  switch (status) {
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    default:
      return "Pending";
  }
}

export function TransferTable({ rows, onQaStatusChange }: Props) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No transfer events in this range.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-3 py-2 text-left">When</th>
            <th className="px-3 py-2 text-left">ISA</th>
            <th className="px-3 py-2 text-left">Lead</th>
            <th className="px-3 py-2 text-left">Source</th>
            <th className="px-3 py-2 text-left">Transferred to</th>
            <th className="px-3 py-2 text-left">Status</th>
            <th className="px-3 py-2 text-left">Quality review</th>
            <th className="px-3 py-2 text-left">Calls</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const status = formatStatus(r.status);
            const agent = formatReceivingAgent(r);
            return (
              <tr key={r.id} className="border-t border-slate-800 align-top">
                <td className="px-3 py-2 text-slate-300">
                  {new Date(r.transferred_at).toLocaleString()}
                </td>
                <td className="px-3 py-2 font-medium">
                  {r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}
                </td>
                <td className="px-3 py-2">
                  <a
                    className="text-sky-400 underline-offset-2 hover:underline"
                    href={r.lead.lead_url ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {r.lead.phone ?? r.lead.email ?? `#${r.fub_person_id}`}
                  </a>
                  <FubLeadLink fubPersonId={r.fub_person_id} />
                </td>
                <td className="px-3 py-2 text-slate-400">{r.lead.source ?? "—"}</td>
                <td className="px-3 py-2">
                  {agent.muted ? (
                    <span className="text-slate-500 italic">{agent.label}</span>
                  ) : (
                    agent.label
                  )}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${status.cls}`}
                  >
                    {status.label}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <label className="sr-only" htmlFor={`qa-status-${r.id}`}>
                    Quality review status
                  </label>
                  <select
                    id={`qa-status-${r.id}`}
                    className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                    value={r.qa_status}
                    onChange={(event) => {
                      void onQaStatusChange(r.id, event.target.value as TransferQaStatus);
                    }}
                    aria-label={`Quality review status for transfer ${r.id}`}
                  >
                    <option value="pending">{formatQaStatusLabel("pending")}</option>
                    <option value="approved">{formatQaStatusLabel("approved")}</option>
                    <option value="rejected">{formatQaStatusLabel("rejected")}</option>
                  </select>
                </td>
                <td className="px-3 py-2 text-slate-300">
                  {r.calls.length === 0 ? (
                    <span className="text-slate-500">—</span>
                  ) : (
                    <ul className="space-y-1">
                      {r.calls.map((c) => (
                        <li key={c.fub_call_id} className="text-xs">
                          {new Date(c.called_at).toLocaleTimeString()} ·{" "}
                          {formatDuration(c.duration_seconds)} ·{" "}
                          <span className="text-slate-400">{c.outcome ?? "—"}</span>
                          {c.recording_url && (
                            <>
                              {" "}
                              ·{" "}
                              <a
                                className="text-sky-400 hover:underline"
                                href={c.recording_url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Recording
                              </a>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
