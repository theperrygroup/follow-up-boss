/**
 * @file apps/api/test/call-audit-score.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (call-audit-score.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  applySuspiciousAndRollingPenalties,
  categoryWeightedBreakdown,
  computeCallAuditBreakdown,
  computeCallAuditResult,
  computeFinalScore,
  FAKE_OR_NON_SUBSTANTIVE_REASON,
  isCallAuditComplete,
  isCallAuditPersistComplete,
  normalizeSoftSkillLikert1to5,
  normalizeStandardLikert1to5,
  normalizeTransitionQualityLikert1to5,
  ratingFromFinalScore,
  rollingPenaltyFromRate7d,
  weightedFiveMetricAverage,
  weightedSixMetricAverage,
} from "@fub-isa/shared/call-audit-score";

const all3: import("@fub-isa/shared/call-audit-score").CallAuditScoresInput = {
  scoreQualification: 3,
  scoreTransitionQuality: 3,
  scoreAccentIntelligibility: 3,
  scoreSpeakingSpeed: 3,
  scoreSentiment: 3,
};

describe("call-audit-score v2", () => {
  it("normalizes standard vs soft skills vs transition", () => {
    expect(normalizeStandardLikert1to5(3)).toBe(60);
    expect(normalizeSoftSkillLikert1to5(3)).toBe(70);
    expect(normalizeTransitionQualityLikert1to5(3)).toBe(70);
    expect(normalizeSoftSkillLikert1to5(5)).toBe(100);
  });

  it("all 3s weighted average and final score in needs coaching band", () => {
    expect(weightedFiveMetricAverage(all3)).toBeCloseTo(64.4, 5);
    expect(weightedSixMetricAverage(all3)).toBeCloseTo(64.4, 5);
    expect(computeFinalScore(all3)).toBe(64);
    expect(ratingFromFinalScore(64)).toBe("needs_coaching");
    const r = computeCallAuditResult(all3);
    expect(r.auditStatus).toBe("complete");
    expect(r.computedFinalScore).toBe(64);
    expect(r.computedFinalRating).toBe("needs_coaching");
  });

  it("all 4s gets +3 core bonus on Qual + Transition", () => {
    const all4 = {
      scoreQualification: 4,
      scoreTransitionQuality: 4,
      scoreAccentIntelligibility: 4,
      scoreSpeakingSpeed: 4,
      scoreSentiment: 4,
    };
    expect(computeFinalScore(all4)).toBe(83);
    expect(computeCallAuditResult(all4).computedFinalRating).toBe("strong");
  });

  it("qualification 1 caps at 64 when weighted would exceed 64", () => {
    const x = {
      scoreQualification: 1,
      scoreTransitionQuality: 5,
      scoreAccentIntelligibility: 5,
      scoreSpeakingSpeed: 5,
      scoreSentiment: 5,
    };
    expect(computeFinalScore(x)).toBe(64);
  });

  it("transition quality 1 caps at 59 when weighted would exceed 59", () => {
    const x = {
      scoreQualification: 5,
      scoreTransitionQuality: 1,
      scoreAccentIntelligibility: 5,
      scoreSpeakingSpeed: 5,
      scoreSentiment: 5,
    };
    expect(computeFinalScore(x)).toBe(59);
  });

  it("sentiment 1 lowers weighted norm and subtracts 5 after weighting", () => {
    const x = { ...all3, scoreSentiment: 1 };
    // Norm 1 → 20 (vs 70 @3) in the 14% sentiment slot, then −5 penalty.
    expect(computeFinalScore(x)).toBe(52);
  });

  it("incomplete yields draft", () => {
    const partial = {
      scoreQualification: 5,
      scoreTransitionQuality: null,
      scoreAccentIntelligibility: null,
      scoreSpeakingSpeed: null,
      scoreSentiment: null,
    };
    expect(isCallAuditComplete(partial)).toBe(false);
    expect(computeCallAuditResult(partial).auditStatus).toBe("draft");
    expect(computeCallAuditBreakdown(partial)).toBeNull();
  });

  it("isCallAuditPersistComplete: full scores or suspicious with valid reason", () => {
    expect(isCallAuditPersistComplete(all3, false, null)).toBe(true);
    const partial = {
      scoreQualification: 5,
      scoreTransitionQuality: null,
      scoreAccentIntelligibility: null,
      scoreSpeakingSpeed: null,
      scoreSentiment: null,
    };
    expect(isCallAuditPersistComplete(partial, false, null)).toBe(false);
    expect(isCallAuditPersistComplete(partial, true, "Other suspicious pattern")).toBe(true);
    expect(isCallAuditPersistComplete(partial, true, null)).toBe(false);
  });

  it("categoryWeightedBreakdown sums to weighted average when complete", () => {
    const b = categoryWeightedBreakdown(all3);
    expect(b).not.toBeNull();
    const sum =
      b!.qualification +
      b!.transitionQuality +
      b!.accentIntelligibility +
      b!.speakingSpeed +
      b!.sentiment;
    expect(sum).toBeCloseTo(weightedFiveMetricAverage(all3)!, 5);
  });

  it("rating bands include acceptable", () => {
    expect(ratingFromFinalScore(90)).toBe("excellent");
    expect(ratingFromFinalScore(80)).toBe("strong");
    expect(ratingFromFinalScore(65)).toBe("acceptable");
    expect(ratingFromFinalScore(50)).toBe("needs_coaching");
    expect(ratingFromFinalScore(49)).toBe("high_risk");
  });

  it("applySuspicious: −15 then rating cap at needs_coaching when flagged (non-fake)", () => {
    const out = applySuspiciousAndRollingPenalties({
      baseScore: 90,
      baseRating: "excellent",
      suspiciousActivityFlag: true,
      suspiciousReason: "Other suspicious pattern",
      rollingPenaltyPoints: 0,
    });
    expect(out.suspiciousPenaltyApplied).toBe(15);
    expect(out.finalScore).toBe(75);
    expect(out.finalRating).toBe("needs_coaching");
  });

  it("applySuspicious: fake reason caps score and forces high_risk", () => {
    const out = applySuspiciousAndRollingPenalties({
      baseScore: 90,
      baseRating: "excellent",
      suspiciousActivityFlag: true,
      suspiciousReason: FAKE_OR_NON_SUBSTANTIVE_REASON,
      rollingPenaltyPoints: 0,
    });
    expect(out.finalScore).toBeLessThanOrEqual(49);
    expect(out.finalRating).toBe("high_risk");
  });

  it("applySuspicious: order is −15, fake cap, then rolling subtract", () => {
    const out = applySuspiciousAndRollingPenalties({
      baseScore: 100,
      baseRating: "excellent",
      suspiciousActivityFlag: true,
      suspiciousReason: FAKE_OR_NON_SUBSTANTIVE_REASON,
      rollingPenaltyPoints: 7,
    });
    expect(out.finalScore).toBe(42);
    expect(out.finalRating).toBe("high_risk");
  });

  it("rollingPenaltyFromRate7d returns 0 when total < 8", () => {
    expect(rollingPenaltyFromRate7d(0.5, 7)).toBe(0);
    expect(rollingPenaltyFromRate7d(0.11, 8)).toBe(3);
  });
});
