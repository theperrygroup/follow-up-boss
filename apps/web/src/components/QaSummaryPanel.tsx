import type { QaSummaryResponse } from "@fub-isa/shared/types";

interface Props {
  data: QaSummaryResponse | null;
  loading: boolean;
}

/**
 * Read-only roll-up of transfer QA labels for the active range (`transfer_events`
 * joined to ISA roster; respects ISA chips — not gated to `isas.active = 1` alone).
 */
export function QaSummaryPanel({ data, loading }: Props) {
  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-500">
        Loading QA summary…
      </div>
    );
  }
  if (!data || data.total === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-500">
        No transfer events with QA data in this range.
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <h3 className="text-sm font-medium text-slate-200">Quality review (transfer events)</h3>
      <div className="flex flex-wrap gap-3 text-sm">
        <span className="rounded-md border border-slate-700 bg-slate-950/50 px-2.5 py-1 text-amber-200/90">
          Pending: <strong className="tabular-nums">{data.pending}</strong>
        </span>
        <span className="rounded-md border border-slate-700 bg-slate-950/50 px-2.5 py-1 text-emerald-200/90">
          Approved: <strong className="tabular-nums">{data.approved}</strong>
        </span>
        <span className="rounded-md border border-slate-700 bg-slate-950/50 px-2.5 py-1 text-rose-200/90">
          Rejected: <strong className="tabular-nums">{data.rejected}</strong>
        </span>
        <span className="text-slate-500">Total: {data.total}</span>
      </div>
      {data.by_isa.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[320px] text-left text-xs text-slate-300">
            <thead>
              <tr className="border-b border-slate-800 text-slate-500">
                <th className="py-1.5 pr-2 font-medium">ISA</th>
                <th className="px-1 py-1.5 text-right font-medium">Pending</th>
                <th className="px-1 py-1.5 text-right font-medium">Appr.</th>
                <th className="px-1 py-1.5 text-right font-medium">Rej.</th>
                <th className="py-1.5 pl-1 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.by_isa.map((row) => (
                <tr key={row.isa_user_id} className="border-b border-slate-800/60">
                  <td className="max-w-[12rem] truncate py-1.5 pr-2" title={row.isa_name ?? ""}>
                    {row.isa_name ?? `ISA ${row.isa_user_id}`}
                  </td>
                  <td className="px-1 py-1.5 text-right tabular-nums">{row.pending}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums">{row.approved}</td>
                  <td className="px-1 py-1.5 text-right tabular-nums">{row.rejected}</td>
                  <td className="py-1.5 pl-1 text-right tabular-nums text-slate-400">
                    {row.total}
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
