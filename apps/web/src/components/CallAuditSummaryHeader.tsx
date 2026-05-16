/**
 * @file apps/web/src/components/CallAuditSummaryHeader.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import {
  CALL_AUDIT_RATING_ORDER,
  computeCallAuditBreakdown,
  isCallAuditComplete,
  ratingFromFinalScore,
} from "@fub-isa/shared/call-audit-score";
import type { ReactNode } from "react";
import { useState } from "react";
import type { CallAuditApiResponse, IsaSuspiciousRollup } from "../lib/api.js";
import type { AuditHeaderMetrics, AuditListFilter, AuditLookbackDays, IsaCoachingCard, IsaCoachingRow } from "../lib/callAuditSummary.js";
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

function formatSuspiciousRateLine(
  rollup: IsaSuspiciousRollup,
  window: 5 | 7 | 10,
): string {
  if (window === 5) {
    const t = rollup.totalAudited5d;
    if (t <= 0) return "5d rate: —";
    const pct = rollup.rate5d != null ? (rollup.rate5d * 100).toFixed(0) : "—";
    return `5d rate: ${pct}% (${rollup.flagged5d}/${t})`;
  }
  if (window === 7) {
    const t = rollup.totalAudited7d;
    if (t <= 0) return "7d rate: —";
    const pct = rollup.rate7d != null ? (rollup.rate7d * 100).toFixed(0) : "—";
    return `7d rate: ${pct}% (${rollup.flagged7d}/${t})`;
  }
  const t = rollup.totalAudited10d;
  if (t <= 0) return "10d rate: —";
  const pct = rollup.rate10d != null ? (rollup.rate10d * 100).toFixed(0) : "—";
  return `10d rate: ${pct}% (${rollup.flagged10d}/${t})`;
}

function escalationLabel(s: IsaSuspiciousRollup["escalationStatus"]): string {
  if (s === "high_risk_manipulation") return "High risk manipulation";
  if (s === "under_review") return "Under review";
  return "None";
}

function formatPressure30d(rollup: IsaSuspiciousRollup): string {
  const p = rollup.suspiciousPressure30d;
  if (p == null) return "30d recency pressure: —";
  const tier = rollup.suspiciousPressureTier30d ?? "—";
  return `30d recency pressure: ${(p * 100).toFixed(1)}% (${tier})`;
}

const DIM_META: ReadonlyArray<{
  key: keyof Pick<
    IsaCoachingRow,
    | "avgNormQualification"
    | "avgNormTransitionQuality"
    | "avgNormAccentIntelligibility"
    | "avgNormSpeakingSpeed"
    | "avgNormSentiment"
  >;
  short: string;
  label: string;
}> = [
  { key: "avgNormQualification", short: "Qual", label: "Qualification Accuracy" },
  { key: "avgNormTransitionQuality", short: "Trn", label: "Transition Quality" },
  { key: "avgNormAccentIntelligibility", short: "Acc", label: "Accent Intelligibility" },
  { key: "avgNormSpeakingSpeed", short: "Pace", label: "Speaking Speed" },
  { key: "avgNormSentiment", short: "Sent", label: "Sentiment" },
];

export interface CallAuditSummaryHeaderProps {
  metrics: AuditHeaderMetrics;
  /** When a call audit drawer is open, this call’s audit row (for per-call detail on the matching ISA card). */
  openAudit: CallAuditApiResponse | null;
  /** ISA user id for the open drawer row (when any). */
  openIsaUserId: number | null;
  /** Per-ISA roster slots merged with coaching aggregates (placeholders when there are no completed audits yet). */
  coachingCards: IsaCoachingCard[];
  /** Count of filtered feed rows per ISA (`isa_user_id`) for at-a-glance load in the current list. */
  leadCountsByIsa: ReadonlyMap<number, number>;
  filters: AuditListFilter;
  onFiltersChange: (f: AuditListFilter) => void;
  auditorOptions: string[];
  isaOptions: Array<{ id: number; label: string }>;
  dayOptions: string[];
  /** Server rollups for ISAs present in the loaded audit batch (rates + 7d penalty tier). */
  isaSuspiciousRollups?: Record<string, IsaSuspiciousRollup>;
  auditLookbackDays: AuditLookbackDays;
  onAuditLookbackDaysChange: (d: AuditLookbackDays) => void;
  /** Recent calendar days with raw avg final score (visible completed audits). */
  auditDailyTrend: readonly { day: string; avg: number; n: number }[];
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
  coachingCards,
  leadCountsByIsa,
  filters,
  onFiltersChange,
  auditorOptions,
  isaOptions,
  dayOptions,
  isaSuspiciousRollups = {},
  auditLookbackDays,
  onAuditLookbackDaysChange,
  auditDailyTrend,
}: CallAuditSummaryHeaderProps) {
  const [rateWindow, setRateWindow] = useState<5 | 7 | 10>(7);
  const openComplete = openAudit != null && openAudit.auditStatus === "complete";
  const openScoresForComplete =
    openAudit == null
      ? null
      : {
          scoreQualification: openAudit.scoreQualification,
          scoreTransitionQuality: openAudit.scoreTransitionQuality,
          scoreAccentIntelligibility: openAudit.scoreAccentIntelligibility,
          scoreSpeakingSpeed: openAudit.scoreSpeakingSpeed,
          scoreSentiment: openAudit.scoreSentiment,
        };
  const openAuditScoresIncomplete =
    openScoresForComplete != null && !isCallAuditComplete(openScoresForComplete);
  const openBreakdown =
    openComplete && openAudit != null
      ? computeCallAuditBreakdown({
          scoreQualification: openAudit.scoreQualification,
          scoreTransitionQuality: openAudit.scoreTransitionQuality,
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
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[9px] text-slate-600">QA lookback</span>
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${
                  auditLookbackDays === d
                    ? "bg-violet-900/50 text-violet-100 ring-1 ring-violet-600/40"
                    : "text-slate-500 hover:bg-slate-800/80 hover:text-slate-300"
                }`}
                onClick={() => onAuditLookbackDaysChange(d)}
              >
                {d}d
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[9px] text-slate-600">Susp. rate</span>
            {([5, 7, 10] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${
                  rateWindow === d
                    ? "bg-sky-900/50 text-sky-200 ring-1 ring-sky-600/40"
                    : "text-slate-500 hover:bg-slate-800/80 hover:text-slate-300"
                }`}
                onClick={() => setRateWindow(d)}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
        <p className="w-full text-[10px] text-slate-600 sm:w-auto sm:text-right">
          {n} completed audit{n === 1 ? "" : "s"} in {auditLookbackDays}d window
          {metrics.teamAvgScore != null ? (
            <>
              {" "}
              · Current QA (recency): <span className="tabular-nums text-slate-300">{metrics.teamAvgScore.toFixed(1)}</span>
              {metrics.teamRawAvgScore != null ? (
                <span title="Arithmetic mean of final scores in the same window">
                  {" "}
                  · Raw avg: <span className="tabular-nums">{metrics.teamRawAvgScore.toFixed(1)}</span>
                </span>
              ) : null}
              {metrics.lowSampleSize ? (
                <span className="text-amber-300/90"> · Low sample size</span>
              ) : null}
            </>
          ) : null}
        </p>
        <p className="w-full text-[9px] text-slate-600">Weighted toward recent calls (7-day half-life on call date).</p>
        <p className="w-full text-[9px] leading-snug text-slate-600">
          Per-ISA coaching bars use completed audits for each ISA across the selected QA lookback window above — not
          the Historical tag-event date range.
        </p>
        {auditDailyTrend.length > 0 ? (
          <p className="w-full text-[9px] text-slate-500">
            Daily raw avg (recent):{" "}
            {auditDailyTrend
              .slice(0, 5)
              .map((x) => `${x.day} ${x.avg}`)
              .join(" · ")}
          </p>
        ) : null}
      </div>

      {coachingCards.length === 0 ? (
        <p className="mb-3 text-[11px] text-slate-600">
          No ISAs in the roster and no completed audits in this QA lookback. Add active ISAs under Manage ISAs, or
          complete all five scored dimensions on a call to see per-ISA coaching summaries.
        </p>
      ) : (
        <div className="mb-3 grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3">
          {coachingCards.map((isa) => {
            const highlighted = openIsaUserId != null && openIsaUserId === isa.isaUserId;
            const leads = leadCountsByIsa.get(isa.isaUserId) ?? 0;
            if (!isa.hasCoachingData) {
              return (
                <div
                  key={isa.isaUserId}
                  className={`min-w-0 rounded-lg border p-2 ${
                    highlighted
                      ? "border-sky-500/60 bg-slate-900/90 ring-1 ring-sky-500/35"
                      : "border-slate-800/90 bg-slate-950/50"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <IsaMiniGauge score={0} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-slate-200" title={isa.isaLabel}>
                        {isa.isaLabel}
                      </p>
                      <p className="text-[10px] text-slate-500">No audits yet</p>
                      <p className="text-[9px] text-slate-600 tabular-nums">
                        {leads} lead{leads === 1 ? "" : "s"} in current list
                      </p>
                    </div>
                  </div>
                </div>
              );
            }
            const band = ratingFromFinalScore(Math.round(isa.currentQaScore));
            const rollup = isaSuspiciousRollups[String(isa.isaUserId)];
            return (
              <div
                key={isa.isaUserId}
                className={`min-w-0 rounded-lg border p-2 ${
                  highlighted
                    ? "border-sky-500/60 bg-slate-900/90 ring-1 ring-sky-500/35"
                    : "border-slate-800/90 bg-slate-950/50"
                }`}
              >
                <div className="flex items-start gap-2">
                  <IsaMiniGauge score={Math.round(isa.currentQaScore)} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-slate-200" title={isa.isaLabel}>
                      {isa.isaLabel}
                    </p>
                    <p className="text-[10px] text-slate-500" title="Recency-weighted aggregate (primary)">
                      Current QA: {isa.currentQaScore.toFixed(1)} · {RATING_LABEL[band]}
                    </p>
                    <p className="text-[9px] text-slate-600" title="Arithmetic mean in lookback window">
                      {auditLookbackDays}d raw avg: {isa.rawAvgFinalScore.toFixed(1)}
                      {isa.lowSampleSize ? <span className="text-amber-300/90"> · Low sample</span> : null}
                    </p>
                    <p className="text-[9px] text-slate-600">
                      {isa.completedAuditCount} audit{isa.completedAuditCount === 1 ? "" : "s"} ·{" "}
                      <span className="tabular-nums">
                        {leads} lead{leads === 1 ? "" : "s"} in current list
                      </span>
                    </p>
                    {isa.suspiciousFlaggedInView > 0 ? (
                      <p className="text-[9px] text-amber-200/90">
                        Flagged in view: {isa.suspiciousFlaggedInView}
                      </p>
                    ) : null}
                    {rollup != null ? (
                      <div className="mt-1 space-y-0.5 border-t border-slate-800/60 pt-1 text-[8px] leading-snug text-slate-500">
                        <p title="Display-only window; rolling penalty tier stays 7d server-side.">
                          {formatSuspiciousRateLine(rollup, rateWindow)}
                        </p>
                        <p>7d rolling penalty (if flagged): {rollup.rollingPenaltyPoints7d} pts</p>
                        <p>Escalation: {escalationLabel(rollup.escalationStatus)}</p>
                        <p>{formatPressure30d(rollup)}</p>
                      </div>
                    ) : null}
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
                        <li>Transition {openBreakdown.normTransitionQuality}</li>
                        <li>Accent {openBreakdown.normAccentIntelligibility}</li>
                        <li>Pace {openBreakdown.normSpeakingSpeed}</li>
                        <li>Sent {openBreakdown.normSentiment}</li>
                      </ul>
                    </div>
                  ) : null}
                  {highlighted && openAudit != null && openAuditScoresIncomplete ? (
                    <p className="mt-2 text-[9px] text-amber-300/90">
                      {openAudit.suspiciousActivity ? (
                        <>
                          Suspicious activity is flagged — the five scored dimensions are optional. Add scores anytime
                          to populate numeric QA for coaching, or leave them unset until you clear the flag.
                        </>
                      ) : (
                        <>Finish all five scored dimensions on this call to lock its QA score.</>
                      )}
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
          Dimension bars use averages of normalized 0–100 scores from completed audits in the filtered list within the
          selected QA lookback (hidden when an ISA has no audits yet). Weak / normal / strong bands: under 50, 50–79,
          80+. Lead counts reflect rows in the loaded feed after audit filters.
        </p>
      </div>
    </section>
  );
}
