/**
 * @file apps/web/src/lib/callAuditSummary.test.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { IsaRow } from "@fub-isa/shared/types";
import type { CallAuditApiResponse, RecentEventsRow } from "./api.js";
import {
  buildIsaCoachingCardsForRoster,
  computeAuditHeaderMetrics,
  countRowsByIsaUserId,
  DEFAULT_AUDIT_LIST_FILTER,
  filterRowsByAuditChips,
  type IsaCoachingRow,
} from "./callAuditSummary.js";

function row(partial: Partial<RecentEventsRow> & Pick<RecentEventsRow, "id" | "fub_person_id" | "occurred_at">): RecentEventsRow {
  return {
    tag: "ISA-VIEWED",
    isa_user_id: 1,
    isa_name: "Test ISA",
    lead_phone: null,
    lead_email: null,
    lead_source: null,
    lead_url: null,
    last_outbound_fub_call_id: null,
    last_outbound_called_at: null,
    last_outbound_duration_seconds: null,
    last_outbound_recording_url: null,
    last_outbound_transcript: null,
    ...partial,
  };
}

function isaRow(partial: Partial<IsaRow> & Pick<IsaRow, "fub_user_id">): IsaRow {
  return {
    name: null,
    email: null,
    active: 1,
    departed_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

const sampleCoaching = (isaUserId: number, isaLabel: string, score = 80): IsaCoachingRow => ({
  isaUserId,
  isaLabel,
  completedAuditCount: 2,
  suspiciousFlaggedInView: 0,
  currentQaScore: score,
  rawAvgFinalScore: score,
  lowSampleSize: false,
  avgNormQualification: 70,
  avgNormTransitionQuality: 70,
  avgNormAccentIntelligibility: 70,
  avgNormSpeakingSpeed: 70,
  avgNormSentiment: 70,
});

const completeAudit = (cid: number, rating: CallAuditApiResponse["computedFinalRating"]): CallAuditApiResponse => ({
  fubCallId: cid,
  auditorEmail: "qa@t.test",
  feedContext: "live",
  openedFromTagEventId: 1,
  callCalledAt: "2026-05-01T12:00:00.000Z",
  scoreQualification: 5,
  commentQualification: null,
  scoreTransitionQuality: 5,
  commentTransitionQuality: null,
  scoreHandoff: null,
  commentHandoff: null,
  scoreTransfer: null,
  commentTransfer: null,
  scoreAccentIntelligibility: 5,
  commentAccentIntelligibility: null,
  scoreSpeakingSpeed: 5,
  commentSpeakingSpeed: null,
  scoreSentiment: 5,
  commentSentiment: null,
  overallComment: null,
  computedFinalScore: rating === "excellent" ? 100 : rating === "strong" ? 85 : 70,
  computedFinalRating: rating,
  auditStatus: "complete",
  auditSubjectIsaUserId: null,
  suspiciousActivity: false,
  suspiciousReason: null,
  suspiciousComment: null,
  suspiciousFlaggedAt: null,
  suspiciousFlaggedBy: null,
  suspiciousPenaltyApplied: 0,
  rollingSuspiciousRate7d: null,
  rollingSuspiciousPenaltyApplied: 0,
  suspiciousEscalationStatus: null,
  createdAt: "2026-05-01T12:00:00.000Z",
  updatedAt: "2026-05-01T12:00:00.000Z",
});

describe("callAuditSummary", () => {
  it("computes team average from completed audits only", () => {
    const rows = [
      row({ id: 1, fub_person_id: 1001, occurred_at: "2026-05-10T12:00:00.000Z", last_outbound_fub_call_id: 10 }),
      row({ id: 2, fub_person_id: 1002, occurred_at: "2026-05-10T13:00:00.000Z", last_outbound_fub_call_id: 20 }),
    ];
    const audits = new Map<number, CallAuditApiResponse | null>([
      [10, completeAudit(10, "excellent")],
      [20, { ...completeAudit(20, "strong"), computedFinalScore: 85, computedFinalRating: "strong" }],
    ]);
    const m = computeAuditHeaderMetrics(rows, audits);
    expect(m.completedAuditedCalls).toBe(2);
    expect(m.teamAvgScore).toBe(92.5);
    expect(m.teamRawAvgScore).toBe(92.5);
    expect(m.lowSampleSize).toBe(true);
    expect(m.byRating.excellent).toBe(1);
    expect(m.byRating.strong).toBe(1);
  });

  it("filters by rating band", () => {
    const rows = [
      row({ id: 1, fub_person_id: 1001, occurred_at: "2026-05-10T12:00:00.000Z", last_outbound_fub_call_id: 10, isa_user_id: 7 }),
      row({ id: 2, fub_person_id: 1002, occurred_at: "2026-05-10T13:00:00.000Z", last_outbound_fub_call_id: 20, isa_user_id: 7 }),
    ];
    const audits = new Map<number, CallAuditApiResponse | null>([
      [10, completeAudit(10, "excellent")],
      [20, { ...completeAudit(20, "high_risk"), computedFinalScore: 40, computedFinalRating: "high_risk" }],
    ]);
    const f = { ...DEFAULT_AUDIT_LIST_FILTER, rating: "excellent" as const };
    const out = filterRowsByAuditChips(rows, audits, f);
    expect(out.map((r) => r.id)).toEqual([1]);
  });

  describe("buildIsaCoachingCardsForRoster", () => {
    it("returns coaching-only sorted cards when roster is null", () => {
      const coaching = [sampleCoaching(2, "Zed", 90), sampleCoaching(1, "Amy", 70)];
      const cards = buildIsaCoachingCardsForRoster(null, coaching);
      expect(cards.map((c) => c.isaUserId)).toEqual([1, 2]);
      expect(cards.every((c) => c.hasCoachingData)).toBe(true);
    });

    it("emits placeholders for roster ISAs without coaching and appends coaching-only extras", () => {
      const roster = [
        isaRow({ fub_user_id: 10, name: "Beta" }),
        isaRow({ fub_user_id: 20, name: "Alpha" }),
      ];
      const coaching = [sampleCoaching(20, "Alpha", 88), sampleCoaching(99, "Ghost", 50)];
      const cards = buildIsaCoachingCardsForRoster(roster, coaching);
      expect(cards.map((c) => c.isaLabel)).toEqual(["Alpha", "Beta", "Ghost"]);
      const alpha = cards[0];
      expect(alpha?.hasCoachingData).toBe(true);
      if (alpha?.hasCoachingData) expect(alpha.currentQaScore).toBe(88);
      expect(cards[1]).toMatchObject({
        hasCoachingData: false,
        isaUserId: 10,
        completedAuditCount: 0,
      });
      const ghost = cards[2];
      expect(ghost?.hasCoachingData).toBe(true);
      if (ghost?.hasCoachingData) expect(ghost.isaUserId).toBe(99);
    });

    it("uses empty roster with coaching extras only", () => {
      const coaching = [sampleCoaching(5, "Solo", 77)];
      const cards = buildIsaCoachingCardsForRoster([], coaching);
      expect(cards).toHaveLength(1);
      expect(cards[0]?.hasCoachingData).toBe(true);
    });
  });

  describe("countRowsByIsaUserId", () => {
    it("counts rows per isa_user_id", () => {
      const rows = [
        row({ id: 1, fub_person_id: 1, occurred_at: "2026-05-10T12:00:00.000Z", isa_user_id: 3 }),
        row({ id: 2, fub_person_id: 2, occurred_at: "2026-05-10T12:00:00.000Z", isa_user_id: 3 }),
        row({ id: 3, fub_person_id: 3, occurred_at: "2026-05-10T12:00:00.000Z", isa_user_id: 7 }),
        row({ id: 4, fub_person_id: 4, occurred_at: "2026-05-10T12:00:00.000Z", isa_user_id: null }),
      ];
      const m = countRowsByIsaUserId(rows);
      expect(m.get(3)).toBe(2);
      expect(m.get(7)).toBe(1);
      expect(m.has(0)).toBe(false);
    });
  });
});
