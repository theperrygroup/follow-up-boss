import { describe, expect, it } from "vitest";
import { computeHourlyHeatmap } from "../src/services/heatmap.js";
import type { Env } from "../src/env.js";

interface TagEvent {
  occurred_at: string;
  isa_user_id: number;
  isa_name: string | null;
  tag: string;
}

/**
 * Build a `D1Database` stub good enough for `computeHourlyHeatmap`.
 *
 * The service issues exactly two SQL queries per call:
 *   1. `loadSettings`'s `SELECT key, value_json FROM settings`.
 *   2. The heatmap's `SELECT te.occurred_at, te.isa_user_id, i.name ...
 *       FROM tag_events te INNER JOIN isas i ...`.
 *
 * We discriminate on a regex against the SQL.
 */
function makeEnv(opts: {
  tagEvents: TagEvent[];
  appTz?: string;
}): Env {
  return {
    APP_TZ: opts.appTz ?? "UTC",
    DB: {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...params: unknown[]) {
            bound = params;
            return stmt;
          },
          all() {
            if (/FROM settings/i.test(sql)) {
              return Promise.resolve({ results: [] });
            }
            if (/FROM tag_events te/i.test(sql)) {
              const [from, to] = bound as [string, string];
              const filterIsaIds = (bound as unknown[]).slice(2) as number[];
              const tagFilter = /tag = 'ISA_TRANSFER_SUCCESSFUL'/i.test(sql)
                ? "ISA_TRANSFER_SUCCESSFUL"
                : null;
              const matched = opts.tagEvents.filter((e) => {
                if (e.occurred_at < from) return false;
                if (e.occurred_at >= to) return false;
                if (tagFilter && e.tag !== tagFilter) return false;
                if (
                  filterIsaIds.length > 0 &&
                  !filterIsaIds.includes(e.isa_user_id)
                )
                  return false;
                return true;
              });
              return Promise.resolve({
                results: matched.map((e) => ({
                  occurred_at: e.occurred_at,
                  isa_user_id: e.isa_user_id,
                  isa_name: e.isa_name,
                })),
              });
            }
            throw new Error(`unhandled sql: ${sql}`);
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-23T00:00:00Z"; // 3 calendar days in UTC

describe("computeHourlyHeatmap", () => {
  it("returns a 24-cell row for every active ISA, even when zero rows", async () => {
    const env = makeEnv({ tagEvents: [] });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "successful",
      isaIds: [42],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.isa_user_id).toBe(42);
    expect(out.rows[0]!.cells).toHaveLength(24);
    for (const cell of out.rows[0]!.cells) {
      expect(cell.count).toBe(0);
      expect(cell.trend_slope).toBeNull();
      expect(cell.trend_direction).toBeNull();
    }
  });

  it("buckets transfers by hour-of-day in UTC and sums hour_totals", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:30:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-21T07:45:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-21T07:50:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-22T15:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "successful",
    });
    expect(out.rows).toHaveLength(1);
    const cells = out.rows[0]!.cells;
    expect(cells[7]!.count).toBe(3);
    expect(cells[15]!.count).toBe(1);
    expect(cells[12]!.count).toBe(0);
    expect(out.hour_totals[7]).toBe(3);
    expect(out.hour_totals[15]).toBe(1);
    expect(out.rows[0]!.total).toBe(4);
  });

  it("computes a positive OLS slope when an hour grows over the range", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-21T07:30:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-22T07:30:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-22T07:45:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "successful",
    });
    const cell7 = out.rows[0]!.cells[7]!;
    expect(cell7.count).toBe(3);
    expect(cell7.trend_slope).not.toBeNull();
    expect(cell7.trend_slope!).toBeGreaterThan(0);
    expect(cell7.trend_direction).toBe("up");
  });

  it("emits null trend on a single-day window (n<2)", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:30:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: "2026-04-21T00:00:00Z",
      metric: "successful",
    });
    const cell7 = out.rows[0]!.cells[7]!;
    expect(cell7.count).toBe(1);
    expect(cell7.trend_slope).toBeNull();
    expect(cell7.trend_direction).toBeNull();
  });

  it("filters by isaIds when provided", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-20T08:00:00Z",
          isa_user_id: 2,
          isa_name: "Bea",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "successful",
      isaIds: [1],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.isa_user_id).toBe(1);
  });

  it("touches metric returns counts irrespective of the tag", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_VIEWED",
        },
        {
          occurred_at: "2026-04-20T07:10:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "touches",
    });
    expect(out.rows[0]!.cells[7]!.count).toBe(2);
  });
});
