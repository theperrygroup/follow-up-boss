import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import { CALL_AUDIT_RATING_HELPER, CALL_AUDIT_RATING_ORDER } from "@fub-isa/shared/call-audit-score";
import type { ReactNode } from "react";
import type { CallAuditApiResponse } from "../lib/api.js";
import type { AuditHeaderMetrics, AuditListFilter } from "../lib/callAuditSummary.js";
import { formatPct } from "../lib/callAuditSummary.js";

function ratingMeterClass(score: number): string {
  if (score >= 90) return "text-emerald-300";
  if (score >= 75) return "text-sky-300";
  if (score >= 60) return "text-amber-300";
  return "text-rose-300";
}

function SemicircleGauge({ score }: { score: number }) {
  const s = Math.max(0, Math.min(100, score));
  const arcLen = 157;
  const dash = (s / 100) * arcLen;
  const stroke =
    s >= 90 ? "#6ee7b7" : s >= 75 ? "#7dd3fc" : s >= 60 ? "#fcd34d" : "#fb7185";
  return (
    <svg viewBox="0 0 120 70" className="h-14 w-24 shrink-0" aria-hidden>
      <path
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke="rgb(30 41 59)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke={stroke}
        strokeWidth="10"
        strokeLinecap="round"
        pathLength={arcLen}
        strokeDasharray={`${dash} ${arcLen}`}
        className="transition-[stroke-dasharray] duration-300 ease-out"
      />
    </svg>
  );
}

const RATING_LABEL: Record<CallAuditRating, string> = {
  excellent: "Excellent",
  strong: "Strong",
  needs_coaching: "Needs Coaching",
  high_risk: "High Risk",
};

export interface CallAuditSummaryHeaderProps {
  metrics: AuditHeaderMetrics;
  /** When a call audit drawer is open, show this call’s score in the gauge. */
  openAudit: CallAuditApiResponse | null;
  filters: AuditListFilter;
  onFiltersChange: (f: AuditListFilter) => void;
  auditorOptions: string[];
  isaOptions: Array<{ id: number; label: string }>;
  dayOptions: string[];
}

function Chip({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
        active
          ? "border-sky-500/70 bg-sky-950/50 text-sky-100 ring-1 ring-sky-500/30"
          : "border-slate-700 bg-slate-900/80 text-slate-400 hover:border-slate-600 hover:text-slate-200"
      }`}
    >
      {children}
    </button>
  );
}

export function CallAuditSummaryHeader({
  metrics,
  openAudit,
  filters,
  onFiltersChange,
  auditorOptions,
  isaOptions,
  dayOptions,
}: CallAuditSummaryHeaderProps) {
  const openComplete = openAudit != null && openAudit.auditStatus === "complete";
  const openDraft = openAudit != null && openAudit.auditStatus === "draft";
  const gaugeScore = openComplete
    ? openAudit.computedFinalScore
    : openDraft
      ? Math.round(metrics.teamAvgScore ?? 0)
      : metrics.teamAvgScore != null
        ? Math.round(metrics.teamAvgScore)
        : 0;
  const gaugeLabel = openComplete
    ? `${openAudit.computedFinalScore} · ${RATING_LABEL[openAudit.computedFinalRating]}`
    : openDraft
      ? `Audit in progress (preview uses team avg ${metrics.teamAvgScore?.toFixed(1) ?? "—"})`
      : metrics.teamAvgScore != null
        ? `Team avg ${metrics.teamAvgScore.toFixed(1)}`
        : "No completed audits in view";

  const helper = openComplete
    ? CALL_AUDIT_RATING_HELPER[openAudit.computedFinalRating]
    : openDraft
      ? "Finish all three scores and accents to lock this call’s QA score."
      : metrics.teamAvgScore != null
        ? "Average of completed audits in the filtered list."
        : "Complete an audit to populate this header.";

  const n = metrics.completedAuditedCalls;
  const distTotal = CALL_AUDIT_RATING_ORDER.reduce((a, k) => a + metrics.byRating[k], 0);

  return (
    <section className="rounded-lg border border-slate-800/90 bg-gradient-to-br from-slate-950/95 to-slate-900/70 p-3 ring-1 ring-slate-800/60">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex items-center gap-3">
          <SemicircleGauge score={gaugeScore} />
          <div>
            <p className={`text-xl font-bold tabular-nums ${ratingMeterClass(gaugeScore)}`}>{gaugeScore}</p>
            <p className="text-[11px] font-medium text-slate-300">{gaugeLabel}</p>
            <p className="mt-0.5 max-w-[14rem] text-[10px] leading-snug text-slate-500">{helper}</p>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Rating mix (completed)</p>
          {distTotal > 0 ? (
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
              {CALL_AUDIT_RATING_ORDER.map((k) => {
                const c = metrics.byRating[k];
                if (c === 0) return null;
                const w = (c / distTotal) * 100;
                const bg =
                  k === "excellent"
                    ? "bg-emerald-500/80"
                    : k === "strong"
                      ? "bg-sky-500/80"
                      : k === "needs_coaching"
                        ? "bg-amber-500/80"
                        : "bg-rose-500/80";
                return (
                  <div
                    key={k}
                    className={`h-full ${bg} transition-all duration-300`}
                    style={{ width: `${w}%` }}
                    title={`${RATING_LABEL[k]}: ${c}`}
                  />
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-slate-600">No distribution yet.</p>
          )}
          <div className="flex flex-wrap gap-2 text-[10px] text-slate-400">
            <span className="rounded border border-emerald-800/50 bg-emerald-950/30 px-1.5 py-0.5 text-emerald-200/90">
              Live wins {metrics.liveTransferWins}
              <span className="text-slate-500"> ({formatPct(metrics.liveTransferWins, n)})</span>
            </span>
            <span className="rounded border border-sky-800/50 bg-sky-950/30 px-1.5 py-0.5 text-sky-200/90">
              Good delayed {metrics.goodDelayedHandoffs}
              <span className="text-slate-500"> ({formatPct(metrics.goodDelayedHandoffs, n)})</span>
            </span>
            <span className="rounded border border-rose-800/50 bg-rose-950/30 px-1.5 py-0.5 text-rose-200/90">
              Failed handoff {metrics.failedHandoffs}
              <span className="text-slate-500"> ({formatPct(metrics.failedHandoffs, n)})</span>
            </span>
            <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-slate-300">
              High risk {metrics.highRiskCount}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 border-t border-slate-800/80 pt-2">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Filters</p>
        <div className="flex flex-wrap gap-1">
          <Chip active={filters.rating === "all"} onClick={() => onFiltersChange({ ...filters, rating: "all" })}>
            All ratings
          </Chip>
          {CALL_AUDIT_RATING_ORDER.map((k) => (
            <Chip
              key={k}
              active={filters.rating === k}
              onClick={() => onFiltersChange({ ...filters, rating: k })}
            >
              {RATING_LABEL[k]}
            </Chip>
          ))}
        </div>
        {auditorOptions.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            <Chip
              active={filters.auditor === "all"}
              onClick={() => onFiltersChange({ ...filters, auditor: "all" })}
            >
              All auditors
            </Chip>
            {auditorOptions.map((em) => (
              <Chip
                key={em}
                active={filters.auditor === em}
                onClick={() => onFiltersChange({ ...filters, auditor: em })}
              >
                {em}
              </Chip>
            ))}
          </div>
        ) : null}
        {isaOptions.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            <Chip active={filters.isa === "all"} onClick={() => onFiltersChange({ ...filters, isa: "all" })}>
              All ISAs
            </Chip>
            {isaOptions.map((x) => (
              <Chip
                key={x.id}
                active={filters.isa === x.id}
                onClick={() => onFiltersChange({ ...filters, isa: x.id })}
              >
                {x.label}
              </Chip>
            ))}
          </div>
        ) : null}
        {dayOptions.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            <Chip active={filters.day === "all"} onClick={() => onFiltersChange({ ...filters, day: "all" })}>
              All days
            </Chip>
            {dayOptions.slice(0, 14).map((d) => (
              <Chip
                key={d}
                active={filters.day === d}
                onClick={() => onFiltersChange({ ...filters, day: d })}
              >
                {d}
              </Chip>
            ))}
          </div>
        ) : null}
        <p className="mt-2 text-[10px] text-slate-600">
          Rates use completed audits in the filtered list as the denominator ({n}).
        </p>
      </div>
    </section>
  );
}
