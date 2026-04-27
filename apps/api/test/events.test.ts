import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { eventsRoute } from "../src/routes/events.js";

interface QueryCapture {
  sql: string;
  params: unknown[];
}

function makeEnv(sampleRows: Record<string, unknown>[]) {
  const queries: QueryCapture[] = [];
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
          if (/FROM tag_events te/i.test(sql)) {
            return Promise.resolve({ results: sampleRows }) as Promise<{ results: T[] }>;
          }
          throw new Error(`Unhandled SQL in test: ${sql}`);
        },
      };
    },
  };

  const env = { DB: db } as unknown as Env;
  return { env, queries };
}

describe("GET /api/events/recent", () => {
  it("returns enriched rows from tag_events", async () => {
    const rows = [
      {
        id: 9,
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 100,
        isa_user_id: 7,
        occurred_at: "2026-04-26T12:00:00.000Z",
        isa_name: "Alex ISA",
        lead_phone: "555-0100",
        lead_email: null,
        lead_source: "Zillow",
        lead_url: "https://example.com/lead",
      },
    ];
    const { env } = makeEnv(rows);

    const res = await eventsRoute.request("http://local/recent?limit=30", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: typeof rows };
    expect(body.rows).toEqual(rows);
  });

  it("uses default limit 50 when limit is omitted", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([50]);
  });

  it("caps limit at 200", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent?limit=9999", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([200]);
  });

  it("falls back to 50 for invalid limit", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent?limit=abc", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([50]);
  });

  it("orders by occurred_at desc then id desc for stable paging", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/ORDER BY te\.occurred_at DESC,\s*te\.id DESC/i);
  });
});
