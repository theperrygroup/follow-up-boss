import type { SuspiciousActivitySummary } from "../lib/api.js";

interface Props {
  data: SuspiciousActivitySummary | null;
  loading: boolean;
}

/** Team-wide suspicious call QA signals (rolling 7d / 10d windows from the API). */
export function SuspiciousActivitySummaryCard({ data, loading }: Props) {
  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-500">
        Loading suspicious activity summary…
      </div>
    );
  }
  if (!data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-500">
        Suspicious activity summary unavailable.
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <h3 className="text-sm font-medium text-slate-200">Suspicious call audits</h3>
      <p className="text-[11px] text-slate-500">
        Rolling windows from the server (last 7d for flagged call count; per-ISA escalation uses 7d and 10d rules).
      </p>
      <div className="flex flex-wrap gap-3 text-sm">
        <span className="rounded-md border border-amber-800/50 bg-amber-950/30 px-2.5 py-1 text-amber-100/90">
          Flagged calls (7d): <strong className="tabular-nums">{data.totalFlaggedCalls7d}</strong>
        </span>
        <span className="rounded-md border border-orange-800/50 bg-orange-950/25 px-2.5 py-1 text-orange-100/90">
          ISAs under review: <strong className="tabular-nums">{data.isasUnderReview}</strong>
        </span>
        <span className="rounded-md border border-rose-800/50 bg-rose-950/30 px-2.5 py-1 text-rose-100/90">
          High-risk manipulation: <strong className="tabular-nums">{data.isasHighRiskManipulation}</strong>
        </span>
      </div>
    </div>
  );
}
