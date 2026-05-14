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

/** Exact labels for suspicious reason dropdown + DB (enforce in Worker). */
export const SUSPICIOUS_REASONS = [
  "Fake or non-substantive call",
  "Repeated metric inflation pattern",
  "Suspected scripted or coached responses",
  "Call length or timing anomaly",
  "Mismatch between transcript and scores",
  "Other suspicious pattern",
] as const;

export type SuspiciousReason = (typeof SUSPICIOUS_REASONS)[number];

export const FAKE_OR_NON_SUBSTANTIVE_REASON: SuspiciousReason = "Fake or non-substantive call";

export function isSuspiciousReason(s: string | null | undefined): s is SuspiciousReason {
  return s != null && (SUSPICIOUS_REASONS as readonly string[]).includes(s);
}

/** Base score/rating after six metrics, weights, guardrails, sentiment penalty, core bonus (no suspicious logic). */
export function computeBaseCallAuditResult(input: CallAuditScoresInput): {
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

const RATING_RANK: Record<CallAuditRating, number> = {
  excellent: 4,
  strong: 3,
  acceptable: 2,
  needs_coaching: 1,
  high_risk: 0,
};

function capRatingAtNeedsCoaching(r: CallAuditRating): CallAuditRating {
  if (RATING_RANK[r] > RATING_RANK.needs_coaching) return "needs_coaching";
  return r;
}

export type ApplySuspiciousPenaltiesInput = {
  baseScore: number;
  baseRating: CallAuditRating;
  suspiciousActivityFlag: boolean;
  suspiciousReason: string | null;
  rollingPenaltyPoints: number;
};

export type ApplySuspiciousPenaltiesOutput = {
  finalScore: number;
  finalRating: CallAuditRating;
  suspiciousPenaltyApplied: number;
  rollingSuspiciousPenaltyApplied: number;
};

/**
 * Order per spec: base → −15 if flagged → fake caps score at 49 (before rolling) → subtract rolling → clamp 0–100 → derive rating from score → fake forces high_risk; else if flagged cap rating upward at needs_coaching only.
 */
export function applySuspiciousAndRollingPenalties(
  input: ApplySuspiciousPenaltiesInput,
): ApplySuspiciousPenaltiesOutput {
  const fake =
    input.suspiciousActivityFlag &&
    input.suspiciousReason === FAKE_OR_NON_SUBSTANTIVE_REASON;

  let score = input.baseScore;
  let suspiciousPenaltyApplied = 0;
  if (input.suspiciousActivityFlag) {
    score -= 15;
    suspiciousPenaltyApplied = 15;
  }

  if (fake) {
    score = Math.min(score, 49);
  }

  score -= Math.max(0, input.rollingPenaltyPoints);
  score = Math.max(0, Math.min(100, Math.round(score)));

  let finalRating = ratingFromFinalScore(score);
  if (fake) {
    finalRating = "high_risk";
  } else if (input.suspiciousActivityFlag) {
    finalRating = capRatingAtNeedsCoaching(finalRating);
  }

  return {
    finalScore: score,
    finalRating,
    suspiciousPenaltyApplied,
    rollingSuspiciousPenaltyApplied: Math.max(0, input.rollingPenaltyPoints),
  };
}

/** Rolling 7d tier penalty from flagged rate; returns 0 if totalAudited7d < 8. */
export function rollingPenaltyFromRate7d(rate7d: number, totalAudited7d: number): number {
  if (totalAudited7d < 8) return 0;
  const r = Math.max(0, Math.min(1, rate7d));
  if (r < 0.1) return 0;
  if (r < 0.15) return 3;
  if (r < 0.2) return 7;
  if (r < 0.25) return 12;
  return 20;
}

/** Same as computeBaseCallAuditResult — use computeBase + applySuspiciousAndRollingPenalties when persisting flagged audits. */
export function computeCallAuditResult(input: CallAuditScoresInput): {
  auditStatus: "draft" | "complete";
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
  breakdown: CallAuditBreakdown | null;
} {
  return computeBaseCallAuditResult(input);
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
