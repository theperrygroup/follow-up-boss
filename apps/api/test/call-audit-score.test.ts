import { describe, expect, it } from "vitest";
import {
  computeCallAuditResult,
  computeFinalScore,
  isCallAuditComplete,
  ratingFromFinalScore,
  transferAccentModifier,
  weightedCategoryAverage,
} from "@fub-isa/shared/call-audit-score";

const completeNeutral = {
  scoreQualification: 3,
  scoreHandoff: 3,
  scoreTransfer: 3,
  accentQualification: "good" as const,
  accentHandoff: "agent_ready" as const,
  accentTransfer: "follow_up_set" as const,
};

describe("call-audit-score", () => {
  it("weighted average for all 3s is 60 with no transfer modifier", () => {
    expect(weightedCategoryAverage(completeNeutral)).toBe(60);
    expect(transferAccentModifier("follow_up_set")).toBe(0);
    expect(computeFinalScore(completeNeutral)).toBe(60);
    expect(computeCallAuditResult(completeNeutral)).toEqual({
      auditStatus: "complete",
      computedFinalScore: 60,
      computedFinalRating: "needs_coaching",
    });
  });

  it("live transfer completed adds +5 capped at 100", () => {
    const all5 = {
      ...completeNeutral,
      scoreQualification: 5,
      scoreHandoff: 5,
      scoreTransfer: 5,
      accentTransfer: "live_transfer_completed" as const,
    };
    expect(weightedCategoryAverage(all5)).toBe(100);
    expect(computeFinalScore(all5)).toBe(100);
    expect(computeCallAuditResult(all5).computedFinalRating).toBe("excellent");
  });

  it("opportunity lost subtracts 5 (clamped low)", () => {
    const poor = {
      scoreQualification: 1,
      scoreHandoff: 1,
      scoreTransfer: 1,
      accentQualification: "bad" as const,
      accentHandoff: "poor_notes_or_summary" as const,
      accentTransfer: "opportunity_lost" as const,
    };
    expect(weightedCategoryAverage(poor)).toBe(20);
    expect(computeFinalScore(poor)).toBe(15);
    expect(ratingFromFinalScore(15)).toBe("high_risk");
  });

  it("good delayed handoff adds +2", () => {
    const mid = {
      ...completeNeutral,
      accentTransfer: "good_delayed_handoff" as const,
    };
    expect(computeFinalScore(mid)).toBe(62);
  });

  it("incomplete input yields draft and zero score", () => {
    const partial = {
      scoreQualification: 5,
      scoreHandoff: null,
      scoreTransfer: null,
      accentQualification: null,
      accentHandoff: null,
      accentTransfer: null,
    };
    expect(isCallAuditComplete(partial)).toBe(false);
    expect(computeCallAuditResult(partial)).toEqual({
      auditStatus: "draft",
      computedFinalScore: 0,
      computedFinalRating: "high_risk",
    });
  });
});
