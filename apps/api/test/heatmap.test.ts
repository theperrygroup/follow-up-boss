import { describe, expect, it } from "vitest";
import { computeHourlyHeatmap } from "../src/services/heatmap.js";
import type { Env } from "../src/env.js";

interface TagEvent {
  occurred_at: string;
  isa_user_id: number;
  isa_name: string | null;
  tag: string;
  /** Optional; defaulted to a unique id per row so the first-occurrence
   * GROUP BY (tag, fub_person_id) is just a no-op for tests that don't
   * explicitly exercise the dedup. */
  fub_person_id?: number;
}

/**
 * Build a `D1Database` stub good enough for `computeHourlyHeatmap`.
 *
 * Post-migration-0008 the heatmap reads from `tag_event_log` via the
 * `WITH first_occurrence AS (...)` CTE. The tag list is bound first
 * (one `?` per tag), then `fromIso`, `toIso`, then any optional
 * `isa_user_id` filter ids. We discriminate on a regex and back out the
 * tag count from the `WHERE tag IN (?, ?, ...)` placeholder list.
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
            if (/FROM tag_event_log/i.test(sql)) {
              const m = sql.match(/WHERE tag IN \(([?,\s]+)\)/i);
              const tagCount = m ? m[1]!.split(",").length : 1;
              const tags = new Set(
                (bound.slice(0, tagCount) as string[]).map(String),
              );
              const from = bound[tagCount] as string;
              const to = bound[tagCount + 1] as string;
              const filterIsaIds = bound.slice(tagCount + 2) as number[];

              // Simulate first-occurrence semantics: group log rows by
              // (tag, fub_person_id) and keep the MIN(occurred_at).
              const grouped = new Map<string, TagEvent>();
              let synthetic = 0;
              for (const e of opts.tagEvents) {
                if (!tags.has(e.tag)) continue;
                const personId = e.fub_person_id ?? --synthetic;
                const key = `${e.tag}|${personId}`;
                const cur = grouped.get(key);
                if (!cur || e.occurred_at < cur.occurred_at) grouped.set(key, e);
              }
              const matched = [...grouped.values()].filter((e) => {
                if (e.occurred_at < from) return false;
                if (e.occurred_at >= to) return false;
                if (
                  filterIsaIds.length > 0 &&
                  !filterIsaIds.includes(e.isa_user_id)
                )
                  return false;
                return true;
              });
              return Promise.resolve({
                results: matched.map((e) => ({
                  tag: e.tag,
                  fub_person_id: e.fub_person_id ?? 0,
                  isa_user_id: e.isa_user_id,
                  isa_name: e.isa_name,
                  first_at: e.occurred_at,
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
          tag: "ISA-Viewed",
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
