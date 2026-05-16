/**
 * @file packages/shared/src/call-audit-score.ts
 * @purpose Deterministic call QA scoring: Likert metrics, weights, suspicious penalties, and rating bands.
 * @connections apps/api call-audits routes, apps/web CallAuditDrawer, packages/shared/call-audit-recency.ts
 * @owner ISA Dashboard / Call QA
 * @last-reviewed 2026-05-15
 */

/**
 * ISA call QA scorecard: five weighted Likert metrics, guardrails, rating bands.
 * Transition Quality replaces legacy Handoff + Transfer (see legacyTransitionScoreFromHandoffTransfer).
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

/** Qualification Accuracy: linear 1–5 → 20–100. */
export function normalizeStandardLikert1to5(score: number): number {
  if (score === 1) return 20;
  if (score === 2) return 40;
  if (score === 3) return 60;
  if (score === 4) return 80;
  if (score === 5) return 100;
  return 0;
}

/** Transition Quality: 1–5 → per spec (20, 40, 70, 85, 100). */
export function normalizeTransitionQualityLikert1to5(score: number): number {
  if (score === 1) return 20;
  if (score === 2) return 40;
  if (score === 3) return 70;
  if (score === 4) return 85;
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

/**
 * Backfill Transition Likert (1–5) from legacy Handoff + Transfer when `score_transition_quality` is null.
 * Average of both when both exist; single when one exists; null if neither.
 */
export function legacyTransitionScoreFromHandoffTransfer(
  handoff: number | null,
  transfer: number | null,
): number | null {
  if (handoff != null && transfer != null) {
    const avg = (handoff + transfer) / 2;
    return Math.min(5, Math.max(1, Math.round(avg)));
  }
  if (handoff != null) return handoff;
  if (transfer != null) return transfer;
  return null;
}

export type CallAuditScoresInput = {
  scoreQualification: number | null;
  scoreTransitionQuality: number | null;
  scoreAccentIntelligibility: number | null;
  scoreSpeakingSpeed: number | null;
  scoreSentiment: number | null;
};

export type CallAuditBreakdown = {
  normQualification: number;
  normTransitionQuality: number;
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
    input.scoreTransitionQuality != null &&
    input.scoreAccentIntelligibility != null &&
    input.scoreSpeakingSpeed != null &&
    input.scoreSentiment != null
  );
}

function normsFromInput(input: CallAuditScoresInput): {
  nq: number;
  nTr: number;
  na: number;
  ns: number;
  nSent: number;
} | null {
  const { scoreQualification: q, scoreTransitionQuality: tr } = input;
  const a = input.scoreAccentIntelligibility;
  const sp = input.scoreSpeakingSpeed;
  const sent = input.scoreSentiment;
  if (q == null || tr == null || a == null || sp == null || sent == null) {
    return null;
  }
  return {
    nq: normalizeStandardLikert1to5(q),
    nTr: normalizeTransitionQualityLikert1to5(tr),
    na: normalizeSoftSkillLikert1to5(a),
    ns: normalizeSoftSkillLikert1to5(sp),
    nSent: normalizeSoftSkillLikert1to5(sent),
  };
}

/** Weighted average of normalized 0–100 components (before guardrails). */
export function weightedFiveMetricAverage(input: CallAuditScoresInput): number | null {
  const n = normsFromInput(input);
  if (n == null) return null;
  return (
    n.nq * 0.28 +
    n.nTr * 0.3 +
    n.na * 0.14 +
    n.ns * 0.1 +
    n.nSent * 0.14
  );
}

/** @deprecated Use weightedFiveMetricAverage */
export function weightedSixMetricAverage(input: CallAuditScoresInput): number | null {
  return weightedFiveMetricAverage(input);
}

function applyGuardrails(
  weightedFloat: number,
  input: CallAuditScoresInput,
): { score: number; breakdown: CallAuditBreakdown } {
  const n = normsFromInput(input)!;
  const q = input.scoreQualification!;
  const tr = input.scoreTransitionQuality!;
  const a = input.scoreAccentIntelligibility!;
  const sp = input.scoreSpeakingSpeed!;
  const sent = input.scoreSentiment!;

  let cap = 100;
  if (q === 1) cap = Math.min(cap, 64);
  if (tr === 1) cap = Math.min(cap, 59);
  if (a === 1) cap = Math.min(cap, 59);
  if (sp === 1) cap = Math.min(cap, 64);

  const weightedBeforeGuards = Math.round(weightedFloat);
  let s = Math.min(weightedFloat, cap);
  const afterCaps = Math.round(s);
  const sentimentPenaltyApplied = sent === 1;
  if (sentimentPenaltyApplied) {
    s -= 5;
  }
  const coreBonusApplied = q >= 4 && q <= 5 && tr >= 4 && tr <= 5;
  if (coreBonusApplied) {
    s += 3;
  }
  const score = Math.max(0, Math.min(100, Math.round(s)));

  return {
    score,
    breakdown: {
      normQualification: n.nq,
      normTransitionQuality: n.nTr,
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
  const w = weightedFiveMetricAverage(input);
  if (w == null) return 0;
  return applyGuardrails(w, input).score;
}

export function computeCallAuditBreakdown(input: CallAuditScoresInput): CallAuditBreakdown | null {
  if (!isCallAuditComplete(input)) return null;
  const w = weightedFiveMetricAverage(input);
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

/**
 * True when the Worker should persist `audit_status: complete`:
 * all five Likerts set, OR suspicious activity is on with a valid reason (suspicious-only completion).
 */
export function isCallAuditPersistComplete(
  scores: CallAuditScoresInput,
  suspiciousActivity: boolean,
  suspiciousReason: string | null,
): boolean {
  return isCallAuditComplete(scores) || (suspiciousActivity && isSuspiciousReason(suspiciousReason));
}

/** Base score/rating after five metrics, weights, guardrails, sentiment penalty, core bonus (no suspicious logic). */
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
  const w = weightedFiveMetricAverage(input)!;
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

/** @deprecated Use weightedFiveMetricAverage */
export function weightedCategoryAverage(input: CallAuditScoresInput): number | null {
  return weightedFiveMetricAverage(input);
}

/** Per-category weighted contribution to the pre-guardrail sum (each 0–weight*100). */
export function categoryWeightedBreakdown(input: CallAuditScoresInput): {
  qualification: number;
  transitionQuality: number;
  accentIntelligibility: number;
  speakingSpeed: number;
  sentiment: number;
} | null {
  const n = normsFromInput(input);
  if (n == null) return null;
  return {
    qualification: n.nq * 0.28,
    transitionQuality: n.nTr * 0.3,
    accentIntelligibility: n.na * 0.14,
    speakingSpeed: n.ns * 0.1,
    sentiment: n.nSent * 0.14,
  };
}
