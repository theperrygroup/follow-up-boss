import type { AgentReceiveLeaderboardRow } from "@fub-isa/shared/types";

interface Props {
  rows: AgentReceiveLeaderboardRow[];
}

export function AgentReceiveLeaderboard({ rows }: Props) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No resolved transfers in this range yet.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-4 py-2 text-left">Agent</th>
            <th className="px-3 py-2 text-right">Transfers Received</th>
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
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
