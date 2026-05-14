import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import { CALL_AUDIT_RATING_ORDER, computeCallAuditBreakdown, ratingFromFinalScore } from "@fub-isa/shared/call-audit-score";
import type { ReactNode } from "react";
import type { CallAuditApiResponse } from "../lib/api.js";
import type { AuditHeaderMetrics, AuditListFilter, IsaCoachingRow } from "../lib/callAuditSummary.js";
import { coachingBandForNorm } from "../lib/callAuditSummary.js";

function barClassForBand(band: ReturnType<typeof coachingBandForNorm>): string {
  if (band === "strong") return "bg-emerald-500/85";
  if (band === "normal") return "bg-amber-500/80";
  return "bg-rose-500/75";
}

function IsaMiniGauge({ score }: { score: number }) {
  const s = Math.max(0, Math.min(100, score));
  const arcLen = 157;
  const dash = (s / 100) * arcLen;
  const stroke =
    s >= 90 ? "#6ee7b7" : s >= 80 ? "#7dd3fc" : s >= 65 ? "#5eead4" : s >= 50 ? "#fcd34d" : "#fb7185";
  return (
    <svg viewBox="0 0 120 70" className="h-10 w-16 shrink-0" aria-hidden>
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
      />
    </svg>
  );
}

const RATING_LABEL: Record<CallAuditRating, string> = {
  excellent: "Excellent",
  strong: "Strong",
  acceptable: "Acceptable",
  needs_coaching: "Needs Coaching",
  high_risk: "High Risk",
};

const DIM_META: ReadonlyArray<{
  key: keyof Pick<
    IsaCoachingRow,
    | "avgNormQualification"
    | "avgNormHandoff"
    | "avgNormTransfer"
    | "avgNormAccentIntelligibility"
    | "avgNormSpeakingSpeed"
    | "avgNormSentiment"
  >;
  short: string;
  label: string;
}> = [
  { key: "avgNormQualification", short: "Qual", label: "Qualification Accuracy" },
  { key: "avgNormHandoff", short: "Hand", label: "Handoff Quality" },
  { key: "avgNormTransfer", short: "Xfer", label: "Transfer Execution" },
  { key: "avgNormAccentIntelligibility", short: "Acc", label: "Accent Clarity" },
  { key: "avgNormSpeakingSpeed", short: "Pace", label: "Speaking Speed" },
  { key: "avgNormSentiment", short: "Sent", label: "Sentiment" },
];

export interface CallAuditSummaryHeaderProps {
  metrics: AuditHeaderMetrics;
  /** When a call audit drawer is open, this call’s audit row (for per-call detail on the matching ISA card). */
  openAudit: CallAuditApiResponse | null;
  /** ISA user id for the open drawer row (when any). */
  openIsaUserId: number | null;
  /** Per-ISA coaching aggregates from completed audits in the filtered list. */
  coachingByIsa: IsaCoachingRow[];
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
  openIsaUserId,
  coachingByIsa,
  filters,
  onFiltersChange,
  auditorOptions,
  isaOptions,
  dayOptions,
}: CallAuditSummaryHeaderProps) {
  const openComplete = openAudit != null && openAudit.auditStatus === "complete";
  const openDraft = openAudit != null && openAudit.auditStatus === "draft";
  const openBreakdown =
    openComplete && openAudit != null
      ? computeCallAuditBreakdown({
          scoreQualification: openAudit.scoreQualification,
          scoreHandoff: openAudit.scoreHandoff,
          scoreTransfer: openAudit.scoreTransfer,
          scoreAccentIntelligibility: openAudit.scoreAccentIntelligibility,
          scoreSpeakingSpeed: openAudit.scoreSpeakingSpeed,
          scoreSentiment: openAudit.scoreSentiment,
        })
      : null;

  const n = metrics.completedAuditedCalls;

  return (
    <section className="rounded-lg border border-slate-800/90 bg-gradient-to-br from-slate-950/95 to-slate-900/70 p-3 ring-1 ring-slate-800/60">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Coaching by ISA</p>
        <p className="text-[10px] text-slate-600">
          {n} completed audit{n === 1 ? "" : "s"}
          {metrics.teamAvgScore != null ? ` · team avg ${metrics.teamAvgScore.toFixed(1)}` : ""}
        </p>
      </div>

      {coachingByIsa.length === 0 ? (
        <p className="mb-3 text-[11px] text-slate-600">
          No completed audits in this filtered view. Complete a six-metric audit on a call to see per-ISA coaching
          summaries.
        </p>
      ) : (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {coachingByIsa.map((isa) => {
            const highlighted = openIsaUserId != null && openIsaUserId === isa.isaUserId;
            const band = ratingFromFinalScore(Math.round(isa.avgFinalScore));
            return (
              <div
                key={isa.isaUserId}
                className={`min-w-[11rem] max-w-[13rem] shrink-0 rounded-lg border p-2 ${
                  highlighted
                    ? "border-sky-500/60 bg-slate-900/90 ring-1 ring-sky-500/35"
                    : "border-slate-800/90 bg-slate-950/50"
                }`}
              >
                <div className="flex items-start gap-2">
                  <IsaMiniGauge score={Math.round(isa.avgFinalScore)} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-slate-200">{isa.isaLabel}</p>
                    <p className="text-[10px] text-slate-500">
                      {isa.avgFinalScore.toFixed(1)} · {RATING_LABEL[band]}
                    </p>
                    <p className="text-[9px] text-slate-600">{isa.completedAuditCount} audit(s)</p>
                  </div>
                </div>
                <div className="mt-2 space-y-1">
                  {DIM_META.map(({ key, short, label }) => {
                    const v = isa[key];
                    const b = coachingBandForNorm(v);
                    return (
                      <div key={key} className="flex items-center gap-1" title={`${label}: ${v} (${b})`}>
                        <span className="w-7 shrink-0 text-[9px] text-slate-500">{short}</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full ${barClassForBand(b)}`}
                            style={{ width: `${Math.min(100, v)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <details className="mt-2 border-t border-slate-800/80 pt-1.5">
                  <summary className="cursor-pointer text-[10px] font-medium text-sky-400/90 hover:text-sky-300">
                    Details
                  </summary>
                  <ul className="mt-1.5 space-y-0.5 text-[9px] text-slate-400">
                    {DIM_META.map(({ key, label }) => (
                      <li key={key}>
                        {label}: <span className="tabular-nums text-slate-300">{isa[key]}</span>
                      </li>
                    ))}
                  </ul>
                  {highlighted && openComplete && openAudit != null && openBreakdown != null ? (
                    <div className="mt-2 rounded border border-sky-900/50 bg-sky-950/20 p-1.5 text-[9px] text-slate-400">
                      <p className="font-medium text-sky-200/90">Open call</p>
                      <p className="tabular-nums text-slate-300">
                        Final {openAudit.computedFinalScore} · {RATING_LABEL[openAudit.computedFinalRating]}
                      </p>
                      <ul className="mt-1 space-y-0.5">
                        <li>Qual {openBreakdown.normQualification}</li>
                        <li>Hand {openBreakdown.normHandoff}</li>
                        <li>Xfer {openBreakdown.normTransfer}</li>
                        <li>Accent {openBreakdown.normAccentIntelligibility}</li>
                        <li>Pace {openBreakdown.normSpeakingSpeed}</li>
                        <li>Sent {openBreakdown.normSentiment}</li>
                      </ul>
                    </div>
                  ) : null}
                  {highlighted && openDraft ? (
                    <p className="mt-2 text-[9px] text-amber-300/90">
                      Finish all six metric scores on this call to lock its QA score.
                    </p>
                  ) : null}
                </details>
              </div>
            );
          })}
        </div>
      )}

      <div className="border-t border-slate-800/80 pt-2">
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
          Bars use averages of normalized 0–100 scores from completed audits in the filtered list. Weak / normal /
          strong bands: under 50, 50–79, 80+.
        </p>
      </div>
    </section>
  );
}
