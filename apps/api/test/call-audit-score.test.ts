import { describe, expect, it } from "vitest";
import {
  categoryWeightedBreakdown,
  computeCallAuditBreakdown,
  computeCallAuditResult,
  computeFinalScore,
  isCallAuditComplete,
  normalizeSoftSkillLikert1to5,
  normalizeStandardLikert1to5,
  ratingFromFinalScore,
  weightedSixMetricAverage,
} from "@fub-isa/shared/call-audit-score";

const all3: import("@fub-isa/shared/call-audit-score").CallAuditScoresInput = {
  scoreQualification: 3,
  scoreHandoff: 3,
  scoreTransfer: 3,
  scoreAccentIntelligibility: 3,
  scoreSpeakingSpeed: 3,
  scoreSentiment: 3,
};

describe("call-audit-score v2", () => {
  it("normalizes standard vs soft skills", () => {
    expect(normalizeStandardLikert1to5(3)).toBe(60);
    expect(normalizeSoftSkillLikert1to5(3)).toBe(70);
    expect(normalizeSoftSkillLikert1to5(5)).toBe(100);
  });

  it("all 3s weighted average rounds to 64 (needs coaching band)", () => {
    expect(weightedSixMetricAverage(all3)).toBeCloseTo(63.8, 5);
    expect(computeFinalScore(all3)).toBe(64);
    expect(ratingFromFinalScore(64)).toBe("needs_coaching");
    const r = computeCallAuditResult(all3);
    expect(r.auditStatus).toBe("complete");
    expect(r.computedFinalScore).toBe(64);
    expect(r.computedFinalRating).toBe("needs_coaching");
  });

  it("all 4s gets +3 core bonus on Q/H/T", () => {
    const all4 = {
      scoreQualification: 4,
      scoreHandoff: 4,
      scoreTransfer: 4,
      scoreAccentIntelligibility: 4,
      scoreSpeakingSpeed: 4,
      scoreSentiment: 4,
    };
    expect(computeFinalScore(all4)).toBe(85);
    expect(computeCallAuditResult(all4).computedFinalRating).toBe("strong");
  });

  it("qualification 1 caps at 64 when weighted would exceed 64", () => {
    const x = {
      scoreQualification: 1,
      scoreHandoff: 5,
      scoreTransfer: 5,
      scoreAccentIntelligibility: 5,
      scoreSpeakingSpeed: 5,
      scoreSentiment: 5,
    };
    expect(computeFinalScore(x)).toBe(64);
  });

  it("transfer 1 caps at 59 when weighted would exceed 59", () => {
    const x = {
      scoreQualification: 5,
      scoreHandoff: 5,
      scoreTransfer: 1,
      scoreAccentIntelligibility: 5,
      scoreSpeakingSpeed: 5,
      scoreSentiment: 5,
    };
    expect(computeFinalScore(x)).toBe(59);
  });

  it("sentiment 1 subtracts 5 after weighting", () => {
    const x = { ...all3, scoreSentiment: 1 };
    expect(computeFinalScore(x)).toBe(52);
  });

  it("incomplete yields draft", () => {
    const partial = {
      scoreQualification: 5,
      scoreHandoff: null,
      scoreTransfer: null,
      scoreAccentIntelligibility: null,
      scoreSpeakingSpeed: null,
      scoreSentiment: null,
    };
    expect(isCallAuditComplete(partial)).toBe(false);
    expect(computeCallAuditResult(partial).auditStatus).toBe("draft");
    expect(computeCallAuditBreakdown(partial)).toBeNull();
  });

  it("categoryWeightedBreakdown sums to weighted average when complete", () => {
    const b = categoryWeightedBreakdown(all3);
    expect(b).not.toBeNull();
    const sum =
      b!.qualification + b!.handoff + b!.transfer + b!.accentIntelligibility + b!.speakingSpeed + b!.sentiment;
    expect(sum).toBeCloseTo(weightedSixMetricAverage(all3)!, 5);
  });

  it("rating bands include acceptable", () => {
    expect(ratingFromFinalScore(90)).toBe("excellent");
    expect(ratingFromFinalScore(80)).toBe("strong");
    expect(ratingFromFinalScore(65)).toBe("acceptable");
    expect(ratingFromFinalScore(50)).toBe("needs_coaching");
    expect(ratingFromFinalScore(49)).toBe("high_risk");
  });
});
