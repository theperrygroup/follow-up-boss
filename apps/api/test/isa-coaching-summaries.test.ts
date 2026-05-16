/**
 * @file apps/api/test/isa-coaching-summaries.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (isa-coaching-summaries.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  aggregateIsaCoachingSummaries,
  ISA_COACHING_SUMMARY_SELECT,
  type IsaCoachingAuditDbRow,
} from "../src/services/isa-coaching-summaries.js";
import { statsRoute } from "../src/routes/stats.js";

describe("aggregateIsaCoachingSummaries", () => {
  const nowMs = Date.parse("2026-06-01T12:00:00.000Z");

  it("aggregates completed five-metric audits per ISA with recency-weighted current QA", () => {
    const rows: IsaCoachingAuditDbRow[] = [
      {
        fub_call_id: 1,
        audit_subject_isa_user_id: 10,
        call_called_at: "2026-05-28T10:00:00.000Z",
        updated_at: "2026-05-28T11:00:00.000Z",
        computed_final_score: 80,
        suspicious_activity: 0,
        score_qualification: 5,
        score_transition_quality: 5,
        score_handoff: null,
        score_transfer: null,
        score_accent_intelligibility: 4,
        score_speaking_speed: 4,
        score_sentiment: 4,
        isa_name: "Alex",
      },
      {
        fub_call_id: 2,
        audit_subject_isa_user_id: 10,
        call_called_at: "2026-05-20T10:00:00.000Z",
        updated_at: "2026-05-20T11:00:00.000Z",
        computed_final_score: 60,
        suspicious_activity: 1,
        score_qualification: 3,
        score_transition_quality: 3,
        score_handoff: null,
        score_transfer: null,
        score_accent_intelligibility: 3,
        score_speaking_speed: 3,
        score_sentiment: 3,
        isa_name: "Alex",
      },
    ];
    const out = aggregateIsaCoachingSummaries(rows, nowMs);
    expect(out).toHaveLength(1);
    const a = out[0]!;
    expect(a.isaUserId).toBe(10);
    expect(a.isaLabel).toBe("Alex");
    expect(a.completedAuditCount).toBe(2);
    expect(a.suspiciousFlaggedInView).toBe(1);
    expect(a.rawAvgFinalScore).toBe(70);
    expect(a.currentQaScore).toBeGreaterThan(60);
    expect(a.avgNormQualification).toBeGreaterThan(0);
  });

  it("skips rows without full five-metric scores", () => {
    const rows: IsaCoachingAuditDbRow[] = [
      {
        fub_call_id: 3,
        audit_subject_isa_user_id: 20,
        call_called_at: "2026-05-28T10:00:00.000Z",
        updated_at: "2026-05-28T11:00:00.000Z",
        computed_final_score: 50,
        suspicious_activity: 0,
        score_qualification: 5,
        score_transition_quality: null,
        score_handoff: 3,
        score_transfer: 3,
        score_accent_intelligibility: null,
        score_speaking_speed: null,
        score_sentiment: null,
        isa_name: "Pat",
      },
    ];
    expect(aggregateIsaCoachingSummaries(rows, nowMs)).toHaveLength(0);
  });
});

describe("GET /api/stats/isa-coaching-summaries", () => {
  it("binds lookback cutoff and returns aggregated rows", async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const sample: IsaCoachingAuditDbRow[] = [
      {
        fub_call_id: 9,
        audit_subject_isa_user_id: 7,
        call_called_at: "2026-05-15T08:00:00.000Z",
        updated_at: "2026-05-15T09:00:00.000Z",
        computed_final_score: 75,
        suspicious_activity: 0,
        score_qualification: 4,
        score_transition_quality: 4,
        score_handoff: null,
        score_transfer: null,
        score_accent_intelligibility: 4,
        score_speaking_speed: 4,
        score_sentiment: 4,
        isa_name: "Jordan",
      },
    ];
    const db = {
      prepare(sql: string) {
        let params: unknown[] = [];
        return {
          bind(...bound: unknown[]) {
            params = bound;
            return this;
          },
          all<T>() {
            queries.push({ sql, params: [...params] });
            return Promise.resolve({ results: sample as T[] });
          },
        };
      },
    };
    const env = { DB: db } as unknown as Env;
    const res = await statsRoute.request(
      "http://local/isa-coaching-summaries?lookbackDays=14",
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: unknown[] };
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.rows.length).toBeGreaterThanOrEqual(1);
    const q = queries.find((x) => x.sql.includes("FROM call_audits ca"));
    expect(q?.sql).toContain("FROM call_audits ca");
    expect(q?.sql).toContain("audit_subject_isa_user_id");
    expect(typeof q?.params[0]).toBe("string");
    expect(q?.sql.trim()).toBe(ISA_COACHING_SUMMARY_SELECT.trim());
  });

  it("returns 400 for invalid lookbackDays", async () => {
    const env = {
      DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) },
    } as unknown as Env;
    const res = await statsRoute.request("http://local/isa-coaching-summaries?lookbackDays=99", {}, env);
    expect(res.status).toBe(400);
  });
});
