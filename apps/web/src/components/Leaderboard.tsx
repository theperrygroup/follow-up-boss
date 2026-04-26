import type { LeaderboardRow } from "@fub-isa/shared/types";

interface Props {
  rows: LeaderboardRow[];
}

export function Leaderboard({ rows }: Props) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No ISA activity in this range yet.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-4 py-2 text-left">ISA</th>
            <th className="px-3 py-2 text-right">Successful</th>
            <th className="px-3 py-2 text-right">Realtor Unavail.</th>
            <th className="px-3 py-2 text-right">Unsuccessful</th>
            <th className="px-3 py-2 text-right">Working</th>
            <th className="px-3 py-2 text-right">Recycled</th>
            <th className="px-3 py-2 text-right">Viewed</th>
            <th className="px-3 py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr
              key={`${r.isa_user_id}-${idx}`}
              className="border-t border-slate-800 hover:bg-slate-900/40"
            >
              <td className="px-4 py-2 font-medium">
                {r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-emerald-400">
                {r.successful}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-amber-400">
                {r.attempted_unavailable}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-red-400">
                {r.unsuccessful}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{r.working}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.recycled}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                {r.viewed}
              </td>
              <td className="px-3 py-2 text-right tabular-nums font-semibold">
                {r.total_touches}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
