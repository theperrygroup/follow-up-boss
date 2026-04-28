import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import type { IsaTag } from "@fub-isa/shared/tags";
import { statsRoute } from "../src/routes/stats.js";

interface FoRow {
  tag: IsaTag;
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  first_at: string;
}

interface QueryCapture {
  sql: string;
  params: unknown[];
}

/**
 * D1 stub for `GET /api/stats/transfers`: first query is the
 * `first_occurrence` SELECT from `tag-events-log.ts`; second is optional
 * `SELECT fub_user_id, name FROM isas WHERE fub_user_id IN (...)`.
 */
function makeEnv(seedRows: FoRow[]) {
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
          if (/WITH first_occurrence(_raw)? AS/i.test(sql)) {
            const tag = params[0] as IsaTag;
            const fromIso = params[1] as string;
            const toIso = params[2] as string;
            const isaFilter = params.slice(3) as number[];
            let rows = seedRows.filter(
              (r) =>
                r.tag === tag &&
                r.first_at >= fromIso &&
                r.first_at < toIso,
            );
            if (isaFilter.length > 0) {
              rows = rows.filter(
                (r) =>
                  r.isa_user_id != null && isaFilter.includes(r.isa_user_id),
              );
            }
            return Promise.resolve({ results: rows as T[] });
          }
          if (/FROM isas WHERE fub_user_id IN/i.test(sql)) {
            const ids = params as number[];
            const results = ids.map((fub_user_id) => {
              const hit = seedRows.find((r) => r.isa_user_id === fub_user_id);
              return {
                fub_user_id,
                name:
                  fub_user_id === 10
                    ? "Alex"
                    : fub_user_id === 101
                      ? "Pat"
                      : (hit?.isa_name ?? null),
              };
            });
            return Promise.resolve({ results: results as T[] });
          }
          throw new Error(`Unhandled SQL in stats-transfers test: ${sql.slice(0, 160)}`);
        },
      };
    },
  };
  const env = { DB: db, APP_TZ: "UTC" } as unknown as Env;
  return { env, queries };
}

const FROM = "2026-04-26T00:00:00.000Z";
const TO = "2026-04-27T00:00:00.000Z";

describe("GET /transfers", () => {
  it("echoes a valid tag and aggregates rows for that tag", async () => {
    const seed: FoRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 1,
        isa_user_id: 10,
        isa_name: null,
        first_at: "2026-04-26T15:00:00.000Z",
      },
    ];
    const { env } = makeEnv(seed);

    const res = await statsRoute.request(
      `http://local/transfers?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&granularity=day&tag=ISA-Working`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tag: IsaTag;
      rows: Array<{ bucket: string; isa_user_id: number | null; count: number }>;
    };
    expect(body.tag).toBe("ISA-Working");
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]!.count).toBe(1);
    expect(body.rows[0]!.isa_user_id).toBe(10);
  });

  it("falls back to ISA_TRANSFER_SUCCESSFUL when tag is invalid", async () => {
    const seed: FoRow[] = [
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 2,
        isa_user_id: 10,
        isa_name: null,
        first_at: "2026-04-26T12:00:00.000Z",
      },
    ];
    const { env } = makeEnv(seed);

    const res = await statsRoute.request(
      `http://local/transfers?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&granularity=day&tag=NotARealTag`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tag: IsaTag; rows: unknown[] };
    expect(body.tag).toBe("ISA_TRANSFER_SUCCESSFUL");
    expect(body.rows).toHaveLength(1);
  });

  it("passes isaId into the first-occurrence query", async () => {
    const seed: FoRow[] = [
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 3,
        isa_user_id: 101,
        isa_name: null,
        first_at: "2026-04-26T08:00:00.000Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 4,
        isa_user_id: 10,
        isa_name: null,
        first_at: "2026-04-26T09:00:00.000Z",
      },
    ];
    const { env, queries } = makeEnv(seed);

    const res = await statsRoute.request(
      `http://local/transfers?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&granularity=day&isaId=101`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const fo = queries.find((q) => /WITH first_occurrence(_raw)? AS/i.test(q.sql));
    expect(fo).toBeDefined();
    expect(fo!.params[0]).toBe("ISA_TRANSFER_SUCCESSFUL");
    // Chip filter uses cohort EXISTS (ISA_TAGS + duplicate window + isa id tail).
    expect(fo!.params[fo!.params.length - 1]).toBe(101);

    const body = (await res.json()) as {
      rows: Array<{ isa_user_id: number | null; count: number }>;
    };
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]!.isa_user_id).toBe(101);
    expect(body.rows[0]!.count).toBe(1);
  });
});
