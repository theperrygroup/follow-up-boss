/**
 * @file apps/api/test/qa-summary.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (qa-summary.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { statsRoute } from "../src/routes/stats.js";
import { computeQaSummary } from "../src/services/qa-summary.js";

function makeQaEnv() {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          params = bound;
          return this;
        },
        all<T>(): Promise<{ results: T[] }> {
          queries.push({ sql, params: [...params] });
          if (sql.includes("i.name AS isa_name")) {
            return Promise.resolve({
              results: [
                {
                  isa_user_id: 100,
                  isa_name: "Isa One",
                  qa_status: "pending",
                  cnt: 2,
                },
                {
                  isa_user_id: 100,
                  isa_name: "Isa One",
                  qa_status: "approved",
                  cnt: 1,
                },
                { isa_user_id: 200, isa_name: "Isa Two", qa_status: "pending", cnt: 1 },
                { isa_user_id: 200, isa_name: "Isa Two", qa_status: "rejected", cnt: 1 },
                { isa_user_id: 200, isa_name: "Isa Two", qa_status: "approved", cnt: 1 },
              ],
            } as { results: T[] });
          }
          if (sql.includes("GROUP BY te.qa_status")) {
            return Promise.resolve({
              results: [
                { qa_status: "pending", cnt: 3 },
                { qa_status: "approved", cnt: 2 },
                { qa_status: "rejected", cnt: 1 },
              ],
            } as { results: T[] });
          }
          throw new Error(`Unhandled SQL in test: ${sql.slice(0, 120)}`);
        },
      };
    },
  };
  return { env: { DB: db, APP_TZ: "UTC" } as unknown as Env, queries };
}

function makeEmptyQaEnv(): Env {
  const db = {
    prepare(sql: string) {
      return {
        bind() {
          return {
            all<T>(): Promise<{ results: T[] }> {
              if (/GROUP BY te\.qa_status/i.test(sql)) {
                return Promise.resolve({ results: [] as T[] });
              }
              if (/GROUP BY te\.isa_user_id/i.test(sql)) {
                return Promise.resolve({ results: [] as T[] });
              }
              throw new Error(`Unhandled SQL in empty qa test: ${sql.slice(0, 120)}`);
            },
          };
        },
      };
    },
  };
  return { DB: db, APP_TZ: "UTC" } as unknown as Env;
}

describe("computeQaSummary", () => {
  it("returns zero totals when transfer_events is empty (same range as KPIs still allowed)", async () => {
    const env = makeEmptyQaEnv();
    const out = await computeQaSummary(
      env,
      "2026-04-01T00:00:00.000Z",
      "2026-04-30T00:00:00.000Z",
      [],
    );
    expect(out.total).toBe(0);
    expect(out.pending).toBe(0);
    expect(out.by_isa).toHaveLength(0);
  });

  it("joins only active ISAs (active = 1 on roster)", async () => {
    const { env, queries } = makeQaEnv();
    await computeQaSummary(env, "2026-04-01T00:00:00.000Z", "2026-04-30T00:00:00.000Z", []);
    expect(queries.length).toBeGreaterThanOrEqual(2);
    for (const q of queries) {
      expect(q.sql).toMatch(/active\s*=\s*1/);
    }
  });

  it("returns totals and per-isa breakdown", async () => {
    const { env } = makeQaEnv();
    const out = await computeQaSummary(env, "2026-04-01T00:00:00.000Z", "2026-04-30T00:00:00.000Z", []);
    expect(out.pending).toBe(3);
    expect(out.approved).toBe(2);
    expect(out.rejected).toBe(1);
    expect(out.total).toBe(6);
    expect(out.by_isa).toHaveLength(2);
    const row100 = out.by_isa.find((r) => r.isa_user_id === 100)!;
    expect(row100.total).toBe(3);
    expect(row100.pending).toBe(2);
    expect(row100.approved).toBe(1);
    const row200 = out.by_isa.find((r) => r.isa_user_id === 200)!;
    expect(row200.total).toBe(3);
    expect(row200.rejected).toBe(1);
  });
});

describe("GET /api/stats/qa-summary", () => {
  it("returns JSON with totals and by_isa", async () => {
    const { env } = makeQaEnv();
    const res = await statsRoute.request(
      "http://local/qa-summary?from=2026-04-01T00:00:00.000Z&to=2026-04-15T00:00:00.000Z",
      {},
      env,
    );
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      pending: number;
      approved: number;
      total: number;
      by_isa: Array<{ isa_user_id: number; total: number }>;
    };
    expect(j.total).toBe(6);
    expect(j.pending).toBe(3);
    expect(j.by_isa.length).toBeGreaterThan(0);
  });
});
