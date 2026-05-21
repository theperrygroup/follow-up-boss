/**
 * @file apps/api/test/isas.test.ts
 * @purpose Vitest coverage for ISA roster routes (departed_at, activation-hints).
 * @connections apps/api/src/routes/isas.ts
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-19
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { isasRoute } from "../src/routes/isas.js";

type IsaRow = {
  fub_user_id: number;
  name: string | null;
  email: string | null;
  active: 0 | 1;
  departed_at: string | null;
  created_at: string;
};

function makeEnv(opts: {
  isas?: IsaRow[];
  run?: (sql: string, params: unknown[]) => Promise<unknown>;
}) {
  const isas = opts.isas ?? [];
  const env = {
    DB: {
      prepare(sql: string) {
        let params: unknown[] = [];
        const stmt = {
          bind(...bound: unknown[]) {
            params = bound;
            return stmt;
          },
          all<T>() {
            if (/FROM isas i\s+WHERE i\.active = 0/i.test(sql)) {
              return Promise.resolve({
                results: isas
                  .filter((r) => r.active === 0)
                  .map((r) => ({
                    fub_user_id: r.fub_user_id,
                    name: r.name,
                    has_recent_calls_7d: 0 as const,
                    has_recent_tag_events_7d: 0 as const,
                    last_activity_at: null,
                  })),
              }) as Promise<{ results: T[] }>;
            }
            if (/FROM isas/i.test(sql) && /departed_at IS NULL/i.test(sql)) {
              return Promise.resolve({
                results: isas.filter(
                  (r) => r.active === 1 && (r.departed_at == null || r.departed_at === ""),
                ),
              }) as Promise<{ results: T[] }>;
            }
            if (/FROM isas/i.test(sql)) {
              return Promise.resolve({ results: isas }) as Promise<{ results: T[] }>;
            }
            return Promise.resolve({ results: [] }) as Promise<{ results: T[] }>;
          },
          run() {
            if (opts.run) return opts.run(sql, params);
            return Promise.resolve({ meta: { changes: 1 } });
          },
        };
        return stmt;
      },
    },
    FOLLOW_UP_BOSS_API_KEY: "test",
    FUB_BASE_URL: "https://api.followupboss.com/v1",
  } as unknown as Env;
  return env;
}

describe("GET /api/isas", () => {
  const rows: IsaRow[] = [
    {
      fub_user_id: 1,
      name: "Active ISA",
      email: null,
      active: 1,
      departed_at: null,
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      fub_user_id: 2,
      name: "Departed ISA",
      email: null,
      active: 1,
      departed_at: "2026-05-01T00:00:00Z",
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      fub_user_id: 3,
      name: "Hidden",
      email: null,
      active: 0,
      departed_at: null,
      created_at: "2026-01-01T00:00:00Z",
    },
  ];

  it("default list excludes departed ISAs", async () => {
    const env = makeEnv({ isas: rows });
    const res = await isasRoute.request("http://local/", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: IsaRow[] };
    expect(body.rows.map((r) => r.fub_user_id)).toEqual([1]);
  });

  it("include=all returns full roster with departed_at", async () => {
    const env = makeEnv({ isas: rows });
    const res = await isasRoute.request("http://local/?include=all", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: IsaRow[] };
    expect(body.rows).toHaveLength(3);
    expect(body.rows.find((r) => r.fub_user_id === 2)?.departed_at).toBe(
      "2026-05-01T00:00:00Z",
    );
  });
});

describe("PUT /api/isas/:id", () => {
  it("sets and clears departed_at", async () => {
    const runs: Array<{ sql: string; params: unknown[] }> = [];
    const env = makeEnv({
      run: async (sql, params) => {
        runs.push({ sql, params });
        return { meta: { changes: 1 } };
      },
    });

    let res = await isasRoute.request(
      "http://local/428",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departed_at: "2026-05-19T12:00:00Z" }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(runs[0]?.sql).toMatch(/departed_at = \?/i);
    expect(runs[0]?.params).toContain("2026-05-19T12:00:00Z");

    res = await isasRoute.request(
      "http://local/428",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departed_at: null }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(runs[1]?.params).toContain(null);
  });
});

describe("GET /api/isas/activation-hints", () => {
  it("returns hints for inactive roster users only", async () => {
    const env = makeEnv({
      isas: [
        {
          fub_user_id: 10,
          name: "Inactive",
          email: null,
          active: 0,
          departed_at: null,
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          fub_user_id: 11,
          name: "Active",
          email: null,
          active: 1,
          departed_at: null,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    const res = await isasRoute.request("http://local/activation-hints", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      rows: Array<{ fub_user_id: number; has_recent_calls_7d: boolean }>;
    };
    expect(body.rows.every((r) => r.fub_user_id === 10 || r.fub_user_id !== 11)).toBe(true);
    expect(body.rows.some((r) => r.fub_user_id === 10)).toBe(true);
  });
});
