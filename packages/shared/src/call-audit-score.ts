/**
 * ISA call QA scorecard: six weighted Likert metrics, guardrails, rating bands.
 * Used by the Worker (persisted fields) and the SPA (display / previews).
 */

export type CallAuditRating =
  | "excellent"
  | "strong"
  | "acceptable"
  | "needs_coaching"
  | "high_risk";

export const CALL_AUDIT_RATING_ORDER: readonly CallAuditRating[] = [
  "excellent",
  "strong",
  "acceptable",
  "needs_coaching",
  "high_risk",
] as const;

/** Numeric score 0–100 → band. */
export function ratingFromFinalScore(score: number): CallAuditRating {
  const s = Math.max(0, Math.min(100, score));
  if (s >= 90) return "excellent";
  if (s >= 80) return "strong";
  if (s >= 65) return "acceptable";
  if (s >= 50) return "needs_coaching";
  return "high_risk";
}

export const CALL_AUDIT_RATING_HELPER: Record<CallAuditRating, string> = {
  excellent: "Consistently agent-ready outcomes.",
  strong: "Good performance with minor coaching opportunities.",
  acceptable: "Usable performance with room to grow.",
  needs_coaching: "Important gaps remain; prioritize coaching.",
  high_risk: "Likely harming conversion or agent efficiency.",
};

/** Qualification, Handoff, Transfer: linear 1–5 → 20–100. */
export function normalizeStandardLikert1to5(score: number): number {
  if (score === 1) return 20;
  if (score === 2) return 40;
  if (score === 3) return 60;
  if (score === 4) return 80;
  if (score === 5) return 100;
  return 0;
}

/** Accent Intelligibility, Speaking Speed, Sentiment: 1–5 → per spec. */
export function normalizeSoftSkillLikert1to5(score: number): number {
  if (score === 1) return 20;
  if (score === 2) return 40;
  if (score === 3) return 70;
  if (score === 4) return 85;
  if (score === 5) return 100;
  return 0;
}

export type CallAuditScoresInput = {
  scoreQualification: number | null;
  scoreHandoff: number | null;
  scoreTransfer: number | null;
  scoreAccentIntelligibility: number | null;
  scoreSpeakingSpeed: number | null;
  scoreSentiment: number | null;
};

export type CallAuditBreakdown = {
  normQualification: number;
  normHandoff: number;
  normTransfer: number;
  normAccentIntelligibility: number;
  normSpeakingSpeed: number;
  normSentiment: number;
  /** Rounded weighted sum before caps / penalties / bonus. */
  weightedBeforeGuards: number;
  /** After per-dimension “score = 1” caps only. */
  afterCaps: number;
  sentimentPenaltyApplied: boolean;
  coreBonusApplied: boolean;
};

export function isCallAuditComplete(input: CallAuditScoresInput): boolean {
  return (
    input.scoreQualification != null &&
    input.scoreHandoff != null &&
    input.scoreTransfer != null &&
    input.scoreAccentIntelligibility != null &&
    input.scoreSpeakingSpeed != null &&
    input.scoreSentiment != null
  );
}

function normsFromInput(input: CallAuditScoresInput): {
  nq: number;
  nh: number;
  nt: number;
  na: number;
  ns: number;
  nSent: number;
} | null {
  const { scoreQualification: q, scoreHandoff: h, scoreTransfer: t } = input;
  const a = input.scoreAccentIntelligibility;
  const sp = input.scoreSpeakingSpeed;
  const sent = input.scoreSentiment;
  if (q == null || h == null || t == null || a == null || sp == null || sent == null) {
    return null;
  }
  return {
    nq: normalizeStandardLikert1to5(q),
    nh: normalizeStandardLikert1to5(h),
    nt: normalizeStandardLikert1to5(t),
    na: normalizeSoftSkillLikert1to5(a),
    ns: normalizeSoftSkillLikert1to5(sp),
    nSent: normalizeSoftSkillLikert1to5(sent),
  };
}

/** Weighted average of normalized 0–100 components (before guardrails). */
export function weightedSixMetricAverage(input: CallAuditScoresInput): number | null {
  const n = normsFromInput(input);
  if (n == null) return null;
  return (
    n.nq * 0.24 +
    n.nh * 0.2 +
    n.nt * 0.18 +
    n.na * 0.14 +
    n.ns * 0.1 +
    n.nSent * 0.14
  );
}

function applyGuardrails(
  weightedFloat: number,
  input: CallAuditScoresInput,
): { score: number; breakdown: CallAuditBreakdown } {
  const n = normsFromInput(input)!;
  const q = input.scoreQualification!;
  const h = input.scoreHandoff!;
  const t = input.scoreTransfer!;
  const a = input.scoreAccentIntelligibility!;
  const sp = input.scoreSpeakingSpeed!;
  const sent = input.scoreSentiment!;

  let cap = 100;
  if (q === 1) cap = Math.min(cap, 64);
  if (h === 1) cap = Math.min(cap, 64);
  if (t === 1) cap = Math.min(cap, 59);
  if (a === 1) cap = Math.min(cap, 59);
  if (sp === 1) cap = Math.min(cap, 64);

  const weightedBeforeGuards = Math.round(weightedFloat);
  let s = Math.min(weightedFloat, cap);
  const afterCaps = Math.round(s);
  const sentimentPenaltyApplied = sent === 1;
  if (sentimentPenaltyApplied) {
    s -= 5;
  }
  const coreBonusApplied = q >= 4 && q <= 5 && h >= 4 && h <= 5 && t >= 4 && t <= 5;
  if (coreBonusApplied) {
    s += 3;
  }
  const score = Math.max(0, Math.min(100, Math.round(s)));

  return {
    score,
    breakdown: {
      normQualification: n.nq,
      normHandoff: n.nh,
      normTransfer: n.nt,
      normAccentIntelligibility: n.na,
      normSpeakingSpeed: n.ns,
      normSentiment: n.nSent,
      weightedBeforeGuards,
      afterCaps,
      sentimentPenaltyApplied,
      coreBonusApplied,
    },
  };
}

export function computeFinalScore(input: CallAuditScoresInput): number {
  if (!isCallAuditComplete(input)) return 0;
  const w = weightedSixMetricAverage(input);
  if (w == null) return 0;
  return applyGuardrails(w, input).score;
}

export function computeCallAuditBreakdown(input: CallAuditScoresInput): CallAuditBreakdown | null {
  if (!isCallAuditComplete(input)) return null;
  const w = weightedSixMetricAverage(input);
  if (w == null) return null;
  return applyGuardrails(w, input).breakdown;
}

export function computeCallAuditResult(input: CallAuditScoresInput): {
  auditStatus: "draft" | "complete";
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
  breakdown: CallAuditBreakdown | null;
} {
  if (!isCallAuditComplete(input)) {
    return {
      auditStatus: "draft",
      computedFinalScore: 0,
      computedFinalRating: "high_risk",
      breakdown: null,
    };
  }
  const w = weightedSixMetricAverage(input)!;
  const { score, breakdown } = applyGuardrails(w, input);
  return {
    auditStatus: "complete",
    computedFinalScore: score,
    computedFinalRating: ratingFromFinalScore(score),
    breakdown,
  };
}

/** @deprecated Use weightedSixMetricAverage — kept name for gradual migration. */
export function weightedCategoryAverage(input: CallAuditScoresInput): number | null {
  return weightedSixMetricAverage(input);
}

/** Per-category weighted contribution to the pre-guardrail sum (each 0–weight*100). */
export function categoryWeightedBreakdown(input: CallAuditScoresInput): {
  qualification: number;
  handoff: number;
  transfer: number;
  accentIntelligibility: number;
  speakingSpeed: number;
  sentiment: number;
} | null {
  const n = normsFromInput(input);
  if (n == null) return null;
  return {
    qualification: n.nq * 0.24,
    handoff: n.nh * 0.2,
    transfer: n.nt * 0.18,
    accentIntelligibility: n.na * 0.14,
    speakingSpeed: n.ns * 0.1,
    sentiment: n.nSent * 0.14,
  };
}
