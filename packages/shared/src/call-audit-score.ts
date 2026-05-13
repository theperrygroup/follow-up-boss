/**
 * ISA call QA scorecard: weighted category scores, transfer accent modifiers, rating bands.
 * Used by the Worker (persisted fields) and the SPA (display / previews).
 */

export const QUALIFICATION_ACCENTS = ["good", "bad", "unclear"] as const;
export type QualificationAccent = (typeof QUALIFICATION_ACCENTS)[number];

export const HANDOFF_ACCENTS = [
  "agent_ready",
  "partially_ready",
  "missing_key_context",
  "poor_notes_or_summary",
] as const;
export type HandoffAccent = (typeof HANDOFF_ACCENTS)[number];

export const TRANSFER_ACCENTS = [
  "live_transfer_completed",
  "good_delayed_handoff",
  "follow_up_set",
  "opportunity_lost",
] as const;
export type TransferAccent = (typeof TRANSFER_ACCENTS)[number];

export type CallAuditRating = "excellent" | "strong" | "needs_coaching" | "high_risk";

export const CALL_AUDIT_RATING_ORDER: readonly CallAuditRating[] = [
  "excellent",
  "strong",
  "needs_coaching",
  "high_risk",
] as const;

/** Numeric score 0–100 → band (before display labels). */
export function ratingFromFinalScore(score: number): CallAuditRating {
  const s = Math.max(0, Math.min(100, score));
  if (s >= 90) return "excellent";
  if (s >= 75) return "strong";
  if (s >= 60) return "needs_coaching";
  return "high_risk";
}

export const CALL_AUDIT_RATING_HELPER: Record<CallAuditRating, string> = {
  excellent: "Consistently agent-ready outcomes.",
  strong: "Good performance with minor coaching opportunities.",
  needs_coaching: "Usable performance, but important gaps remain.",
  high_risk: "Likely harming conversion or agent efficiency.",
};

/** Map 1–5 Likert to 20–100 for weighted average. */
export function normalizeLikert1to5(score: number): number {
  if (score === 1) return 20;
  if (score === 2) return 40;
  if (score === 3) return 60;
  if (score === 4) return 80;
  if (score === 5) return 100;
  return 0;
}

export function transferAccentModifier(accent: TransferAccent | null): number {
  if (accent == null) return 0;
  if (accent === "live_transfer_completed") return 5;
  if (accent === "good_delayed_handoff") return 2;
  if (accent === "opportunity_lost") return -5;
  return 0;
}

export type CallAuditScoresInput = {
  scoreQualification: number | null;
  scoreHandoff: number | null;
  scoreTransfer: number | null;
  accentQualification: QualificationAccent | null;
  accentHandoff: HandoffAccent | null;
  accentTransfer: TransferAccent | null;
};

export function isCallAuditComplete(input: CallAuditScoresInput): boolean {
  return (
    input.scoreQualification != null &&
    input.scoreHandoff != null &&
    input.scoreTransfer != null &&
    input.accentQualification != null &&
    input.accentHandoff != null &&
    input.accentTransfer != null
  );
}

/**
 * Weighted score before transfer-accent modifier (each category 20–100 normalized).
 */
export function weightedCategoryAverage(input: CallAuditScoresInput): number | null {
  const { scoreQualification, scoreHandoff, scoreTransfer } = input;
  if (
    scoreQualification == null ||
    scoreHandoff == null ||
    scoreTransfer == null
  ) {
    return null;
  }
  const q = normalizeLikert1to5(scoreQualification);
  const h = normalizeLikert1to5(scoreHandoff);
  const t = normalizeLikert1to5(scoreTransfer);
  return q * 0.4 + h * 0.35 + t * 0.25;
}

/** Per-category contribution to the weighted average (sums to weighted pre-bonus when complete). */
export function categoryWeightedBreakdown(input: CallAuditScoresInput): {
  qualification: number;
  handoff: number;
  transfer: number;
} | null {
  const w = weightedCategoryAverage(input);
  if (w == null) return null;
  const q = input.scoreQualification != null ? normalizeLikert1to5(input.scoreQualification) * 0.4 : 0;
  const h = input.scoreHandoff != null ? normalizeLikert1to5(input.scoreHandoff) * 0.35 : 0;
  const t = input.scoreTransfer != null ? normalizeLikert1to5(input.scoreTransfer) * 0.25 : 0;
  return { qualification: q, handoff: h, transfer: t };
}

export function computeFinalScore(input: CallAuditScoresInput): number {
  const base = weightedCategoryAverage(input);
  if (base == null) return 0;
  const mod = transferAccentModifier(input.accentTransfer);
  return Math.max(0, Math.min(100, Math.round(base + mod)));
}

export function computeCallAuditResult(input: CallAuditScoresInput): {
  auditStatus: "draft" | "complete";
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
} {
  if (!isCallAuditComplete(input)) {
    return {
      auditStatus: "draft",
      computedFinalScore: 0,
      computedFinalRating: "high_risk",
    };
  }
  const computedFinalScore = computeFinalScore(input);
  return {
    auditStatus: "complete",
    computedFinalScore,
    computedFinalRating: ratingFromFinalScore(computedFinalScore),
  };
}

export function isQualificationAccent(s: string | null | undefined): s is QualificationAccent {
  return s != null && (QUALIFICATION_ACCENTS as readonly string[]).includes(s);
}

export function isHandoffAccent(s: string | null | undefined): s is HandoffAccent {
  return s != null && (HANDOFF_ACCENTS as readonly string[]).includes(s);
}

export function isTransferAccent(s: string | null | undefined): s is TransferAccent {
  return s != null && (TRANSFER_ACCENTS as readonly string[]).includes(s);
}
