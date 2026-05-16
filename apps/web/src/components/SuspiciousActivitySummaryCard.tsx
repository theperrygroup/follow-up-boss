/**
 * @file apps/web/src/components/SuspiciousActivitySummaryCard.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { SuspiciousActivitySummary } from "../lib/api.js";

interface Props {
  data: SuspiciousActivitySummary | null;
  loading: boolean;
}

function tierLabel(t: NonNullable<SuspiciousActivitySummary["recencyWeightedSuspiciousPressureTier30d"]>): string {
  switch (t) {
    case "normal":
      return "Normal";
    case "watch":
      return "Watch";
    case "concern":
      return "Concern";
    case "high_risk":
      return "High risk";
    default:
      return String(t);
  }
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
        30d suspicious pressure is recency-weighted (recent audits count more).
      </p>
      <div className="flex flex-wrap gap-3 text-sm">
        {data.recencyWeightedSuspiciousPressure30d != null && data.recencyWeightedSuspiciousPressureTier30d != null ? (
          <span className="rounded-md border border-violet-800/50 bg-violet-950/30 px-2.5 py-1 text-violet-100/90">
            Suspicious pressure (30d, weighted):{" "}
            <strong className="tabular-nums">
              {(data.recencyWeightedSuspiciousPressure30d * 100).toFixed(1)}%
            </strong>{" "}
            · {tierLabel(data.recencyWeightedSuspiciousPressureTier30d)}
          </span>
        ) : null}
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
