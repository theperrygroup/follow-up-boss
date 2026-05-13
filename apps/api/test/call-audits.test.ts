import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import type { AppContext } from "../src/env.js";
import { callAuditsRoute, type CallAuditResponse } from "../src/routes/call-audits.js";

type CallAuditRow = {
  fub_call_id: number;
  auditor_email: string;
  feed_context: "live" | "historical";
  opened_from_tag_event_id: number | null;
  call_called_at: string | null;
  score_qualification: number | null;
  accent_qualification: string | null;
  comment_qualification: string | null;
  score_handoff: number | null;
  accent_handoff: string | null;
  comment_handoff: string | null;
  score_transfer: number | null;
  accent_transfer: string | null;
  comment_transfer: string | null;
  overall_comment: string | null;
  computed_final_score: number;
  computed_final_rating: string;
  audit_status: string;
  created_at: string;
  updated_at: string;
};

function makeMockEnv(calls: Set<number>, audits: Map<number, CallAuditRow>) {
  const queries: { sql: string; params: unknown[] }[] = [];

  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          params = bound;
          return this;
        },
        first<T>(): Promise<T | null> {
          queries.push({ sql, params: [...params] });
          if (/FROM calls WHERE fub_call_id = \?/i.test(sql)) {
            const id = params[0] as number;
            return Promise.resolve((calls.has(id) ? { ok: 1 } : null) as T | null);
          }
          if (/FROM call_audits WHERE fub_call_id = \?\s*$/i.test(sql)) {
            const id = params[0] as number;
            return Promise.resolve((audits.get(id) ?? null) as T | null);
          }
          throw new Error(`Unhandled first(): ${sql}`);
        },
        all<T>(): Promise<{ results: T[] }> {
          queries.push({ sql, params: [...params] });
          if (!/FROM call_audits WHERE fub_call_id IN \(/i.test(sql)) {
            throw new Error(`Unhandled all(): ${sql}`);
          }
          const ids = params as number[];
          const results = ids.map((id) => audits.get(id)).filter(Boolean) as T[];
          return Promise.resolve({ results });
        },
        run(): Promise<void> {
          queries.push({ sql, params: [...params] });
          if (!/INSERT INTO call_audits/i.test(sql)) {
            throw new Error(`Unhandled run(): ${sql}`);
          }
          const p = params;
          const row: CallAuditRow = {
            fub_call_id: p[0] as number,
            auditor_email: p[1] as string,
            feed_context: p[2] as "live" | "historical",
            opened_from_tag_event_id: p[3] as number | null,
            call_called_at: p[4] as string | null,
            score_qualification: p[5] as number | null,
            accent_qualification: p[6] as string | null,
            comment_qualification: p[7] as string | null,
            score_handoff: p[8] as number | null,
            accent_handoff: p[9] as string | null,
            comment_handoff: p[10] as string | null,
            score_transfer: p[11] as number | null,
            accent_transfer: p[12] as string | null,
            comment_transfer: p[13] as string | null,
            overall_comment: p[14] as string | null,
            computed_final_score: p[15] as number,
            computed_final_rating: p[16] as string,
            audit_status: p[17] as string,
            created_at: p[18] as string,
            updated_at: p[19] as string,
          };
          audits.set(row.fub_call_id, row);
          return Promise.resolve();
        },
      };
    },
  };

  const env = {
    DB: db,
    ENVIRONMENT: "development",
  } as unknown as Env;

  return { env, queries, audits };
}

describe("call-audits API", () => {
  it("returns 404 when call does not exist", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set(), audits);

    const res = await callAuditsRoute.request(
      "http://local/999",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" },
      env,
    );
    expect(res.status).toBe(404);
  });

  it("PUT inserts draft then completes when all scores and accents set", async () => {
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
          accentQualification: "good",
          accentHandoff: "agent_ready",
          accentTransfer: "follow_up_set",
        }),
      },
      env,
    );
    expect(res2.status).toBe(200);
    const b2 = (await res2.json()) as CallAuditResponse;
    expect(b2.auditStatus).toBe("complete");
    expect(b2.computedFinalScore).toBe(80);
    expect(b2.computedFinalRating).toBe("strong");
    expect(b2.auditorEmail).toBe("auditor@test");
  });

  it("POST batch returns audits keyed by id", async () => {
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
          accent_qualification: "good",
          comment_qualification: null,
          score_handoff: 3,
          accent_handoff: "agent_ready",
          comment_handoff: null,
          score_transfer: 3,
          accent_transfer: "follow_up_set",
          comment_transfer: null,
          overall_comment: null,
          computed_final_score: 60,
          computed_final_rating: "needs_coaching",
          audit_status: "complete",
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
    const body = (await res.json()) as { audits: Record<string, CallAuditResponse | null> };
    expect(body.audits["7"]?.auditStatus).toBe("complete");
    expect(body.audits["8"]).toBeNull();
  });

  it("rejects invalid transfer accent", async () => {
    const audits = new Map<number, CallAuditRow>();
    const { env } = makeMockEnv(new Set([1]), audits);

    const res = await callAuditsRoute.request(
      "http://local/1",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accentTransfer: "nope" }),
      },
      env,
    );
    expect(res.status).toBe(400);
  });
});
