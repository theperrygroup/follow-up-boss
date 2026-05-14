import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import type { AppContext } from "../src/env.js";
import {
  callAuditsRoute,
  type CallAuditResponse,
  type IsaSuspiciousRollup,
} from "../src/routes/call-audits.js";

type CallAuditRow = {
  fub_call_id: number;
  auditor_email: string;
  feed_context: "live" | "historical";
  opened_from_tag_event_id: number | null;
  call_called_at: string | null;
  score_qualification: number | null;
  comment_qualification: string | null;
  score_handoff: number | null;
  comment_handoff: string | null;
  score_transfer: number | null;
  comment_transfer: string | null;
  score_accent_intelligibility: number | null;
  comment_accent_intelligibility: string | null;
  score_speaking_speed: number | null;
  comment_speaking_speed: string | null;
  score_sentiment: number | null;
  comment_sentiment: string | null;
  overall_comment: string | null;
  computed_final_score: number;
  computed_final_rating: string;
  audit_status: string;
  audit_subject_isa_user_id: number | null;
  suspicious_activity: number;
  suspicious_reason: string | null;
  suspicious_comment: string | null;
  suspicious_flagged_at: string | null;
  suspicious_flagged_by: string | null;
  suspicious_penalty_applied: number;
  rolling_suspicious_rate_7d: number | null;
  rolling_suspicious_penalty_applied: number;
  suspicious_escalation_status: string | null;
  created_at: string;
  updated_at: string;
};

function rowFromInsertParams(p: unknown[]): CallAuditRow {
  return {
    fub_call_id: p[0] as number,
    auditor_email: p[1] as string,
    feed_context: p[2] as "live" | "historical",
    opened_from_tag_event_id: p[3] as number | null,
    call_called_at: p[4] as string | null,
    score_qualification: p[5] as number | null,
    comment_qualification: p[6] as string | null,
    score_handoff: p[7] as number | null,
    comment_handoff: p[8] as string | null,
    score_transfer: p[9] as number | null,
    comment_transfer: p[10] as string | null,
    score_accent_intelligibility: p[11] as number | null,
    comment_accent_intelligibility: p[12] as string | null,
    score_speaking_speed: p[13] as number | null,
    comment_speaking_speed: p[14] as string | null,
    score_sentiment: p[15] as number | null,
    comment_sentiment: p[16] as string | null,
    overall_comment: p[17] as string | null,
    computed_final_score: p[18] as number,
    computed_final_rating: p[19] as string,
    audit_status: p[20] as string,
    audit_subject_isa_user_id: p[21] as number | null,
    suspicious_activity: p[22] as number,
    suspicious_reason: p[23] as string | null,
    suspicious_comment: p[24] as string | null,
    suspicious_flagged_at: p[25] as string | null,
    suspicious_flagged_by: p[26] as string | null,
    suspicious_penalty_applied: p[27] as number,
    rolling_suspicious_rate_7d: p[28] as number | null,
    rolling_suspicious_penalty_applied: p[29] as number,
    suspicious_escalation_status: p[30] as string | null,
    created_at: p[31] as string,
    updated_at: p[32] as string,
  };
}

function makeMockEnv(calls: Set<number>, audits: Map<number, CallAuditRow>) {
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          params = [...bound];
          return this;
        },
        first<T>(): Promise<T | null> {
          if (/FROM calls WHERE fub_call_id = \?/i.test(sql)) {
            const id = params[0] as number;
            return Promise.resolve((calls.has(id) ? { ok: 1 } : null) as T | null);
          }
          if (/FROM call_audits WHERE fub_call_id = \?\s*$/i.test(sql)) {
            const id = params[0] as number;
            return Promise.resolve((audits.get(id) ?? null) as T | null);
          }
          if (/SUM\(CASE WHEN audit_status = 'complete'/i.test(sql) && /fub_call_id != \?/i.test(sql)) {
            return Promise.resolve({
              t7: 0,
              f7: 0,
              t10: 0,
              f10: 0,
            } as T);
          }
          throw new Error(`Unhandled first(): ${sql}`);
        },
        all<T>(): Promise<{ results: T[] }> {
          if (/FROM call_audits WHERE fub_call_id IN \(/i.test(sql)) {
            const ids = params as number[];
            const results = ids.map((id) => audits.get(id)).filter(Boolean) as T[];
            return Promise.resolve({ results });
          }
          if (/GROUP BY audit_subject_isa_user_id/i.test(sql)) {
            return Promise.resolve({ results: [] as T[] });
          }
          throw new Error(`Unhandled all(): ${sql}`);
        },
        run(): Promise<void> {
          if (/DELETE FROM call_audits/i.test(sql)) {
            audits.delete(params[0] as number);
            return Promise.resolve();
          }
          if (/INSERT INTO call_audits/i.test(sql)) {
            const row = rowFromInsertParams(params);
            audits.set(row.fub_call_id, row);
            return Promise.resolve();
          }
          throw new Error(`Unhandled run(): ${sql}`);
        },
      };
    },
  };

  const env = {
    DB: db,
    ENVIRONMENT: "development",
  } as unknown as Env;

  return { env, audits };
}

describe("call-audits API", () => {
  it("returns 404 when call does not exist (PUT)", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set(), audits);

    const res = await callAuditsRoute.request(
      "http://local/999",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" },
      env,
    );
    expect(res.status).toBe(404);
  });

  it("returns 404 when call does not exist (DELETE)", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set(), audits);

    const res = await callAuditsRoute.request("http://local/999", { method: "DELETE" }, env);
    expect(res.status).toBe(404);
  });

  it("DELETE removes audit row", async () => {
    const audits = new Map<number, CallAuditRow>([
      [
        42,
        {
          fub_call_id: 42,
          auditor_email: "a@b",
          feed_context: "live",
          opened_from_tag_event_id: null,
          call_called_at: null,
          score_qualification: 4,
          comment_qualification: null,
          score_handoff: 4,
          comment_handoff: null,
          score_transfer: 4,
          comment_transfer: null,
          score_accent_intelligibility: 4,
          comment_accent_intelligibility: null,
          score_speaking_speed: 4,
          comment_speaking_speed: null,
          score_sentiment: 4,
          comment_sentiment: null,
          overall_comment: null,
          computed_final_score: 85,
          computed_final_rating: "strong",
          audit_status: "complete",
          audit_subject_isa_user_id: null,
          suspicious_activity: 0,
          suspicious_reason: null,
          suspicious_comment: null,
          suspicious_flagged_at: null,
          suspicious_flagged_by: null,
          suspicious_penalty_applied: 0,
          rolling_suspicious_rate_7d: null,
          rolling_suspicious_penalty_applied: 0,
          suspicious_escalation_status: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    ]);
    const { env } = makeMockEnv(new Set([42]), audits);

    const app = new Hono<AppContext>();
    app.use("*", async (c, next) => {
      c.set("user", { email: "auditor@test" });
      await next();
    });
    app.route("/", callAuditsRoute);

    const res = await app.request("http://local/42", { method: "DELETE" }, env);
    expect(res.status).toBe(204);
    expect(audits.has(42)).toBe(false);
  });

  it("PUT inserts draft then completes when all six scores set", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set([42]), audits);

    const app = new Hono<AppContext>();
    app.use("*", async (c, next) => {
      c.set("user", { email: "auditor@test" });
      await next();
    });
    app.route("/", callAuditsRoute);

    const res1 = await app.request(
      "http://local/42",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedContext: "historical", scoreQualification: 4 }),
      },
      env,
    );
    expect(res1.status).toBe(200);
    const b1 = (await res1.json()) as CallAuditResponse;
    expect(b1.auditStatus).toBe("draft");
    expect(b1.computedFinalScore).toBe(0);

    const res2 = await app.request(
      "http://local/42",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scoreHandoff: 4,
          scoreTransfer: 4,
          scoreAccentIntelligibility: 4,
          scoreSpeakingSpeed: 4,
          scoreSentiment: 4,
        }),
      },
      env,
    );
    expect(res2.status).toBe(200);
    const b2 = (await res2.json()) as CallAuditResponse;
    expect(b2.auditStatus).toBe("complete");
    expect(b2.computedFinalScore).toBe(85);
    expect(b2.computedFinalRating).toBe("strong");
    expect(b2.auditorEmail).toBe("auditor@test");
  });

  it("rejects suspicious flag when audit incomplete", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set([42]), audits);

    const app = new Hono<AppContext>();
    app.use("*", async (c, next) => {
      c.set("user", { email: "auditor@test" });
      await next();
    });
    app.route("/", callAuditsRoute);

    const res = await app.request(
      "http://local/42",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scoreQualification: 4,
          suspiciousActivity: true,
          suspiciousReason: "Other suspicious pattern",
        }),
      },
      env,
    );
    expect(res.status).toBe(400);
    const j = (await res.json()) as { error?: string };
    expect(j.error).toBe("audit_incomplete_for_suspicious");
  });

  it("POST batch returns audits and isaSuspiciousRollups", async () => {
    const audits = new Map<number, CallAuditRow>([
      [
        7,
        {
          fub_call_id: 7,
          auditor_email: "a@b",
          feed_context: "live",
          opened_from_tag_event_id: null,
          call_called_at: null,
          score_qualification: 3,
          comment_qualification: null,
          score_handoff: 3,
          comment_handoff: null,
          score_transfer: 3,
          comment_transfer: null,
          score_accent_intelligibility: 3,
          comment_accent_intelligibility: null,
          score_speaking_speed: 3,
          comment_speaking_speed: null,
          score_sentiment: 3,
          comment_sentiment: null,
          overall_comment: null,
          computed_final_score: 65,
          computed_final_rating: "acceptable",
          audit_status: "complete",
          audit_subject_isa_user_id: 100,
          suspicious_activity: 0,
          suspicious_reason: null,
          suspicious_comment: null,
          suspicious_flagged_at: null,
          suspicious_flagged_by: null,
          suspicious_penalty_applied: 0,
          rolling_suspicious_rate_7d: null,
          rolling_suspicious_penalty_applied: 0,
          suspicious_escalation_status: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    ]);
    const { env } = makeMockEnv(new Set([7, 8]), audits);

    const res = await callAuditsRoute.request(
      "http://local/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callIds: [7, 8] }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      audits: Record<string, CallAuditResponse | null>;
      isaSuspiciousRollups: Record<string, IsaSuspiciousRollup>;
    };
    expect(body.audits["7"]?.auditStatus).toBe("complete");
    expect(body.audits["8"]).toBeNull();
    expect(body.isaSuspiciousRollups).toEqual({});
  });
});
