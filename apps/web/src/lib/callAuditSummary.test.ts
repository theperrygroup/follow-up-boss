import { describe, expect, it } from "vitest";
import type { CallAuditApiResponse, RecentEventsRow } from "./api.js";
import {
  computeAuditHeaderMetrics,
  DEFAULT_AUDIT_LIST_FILTER,
  filterRowsByAuditChips,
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

const completeAudit = (cid: number, rating: CallAuditApiResponse["computedFinalRating"]): CallAuditApiResponse => ({
  fubCallId: cid,
  auditorEmail: "qa@t.test",
  feedContext: "live",
  openedFromTagEventId: 1,
  callCalledAt: "2026-05-01T12:00:00.000Z",
  scoreQualification: 5,
  commentQualification: null,
  scoreHandoff: 5,
  commentHandoff: null,
  scoreTransfer: 5,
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
});
