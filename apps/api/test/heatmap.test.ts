/**
 * @file apps/api/test/heatmap.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (heatmap.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { parseHeatmapMetric } from "@fub-isa/shared";
import { computeHourlyHeatmap } from "../src/services/heatmap.js";
import { statsRoute } from "../src/routes/stats.js";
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

interface IsaRow {
  fub_user_id: number;
  active: 0 | 1;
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
  isas?: IsaRow[];
}): Env {
  const inferred = new Set(opts.tagEvents.map((e) => e.isa_user_id));
  const isas: IsaRow[] =
    opts.isas ??
    [...inferred].map((id) => ({ fub_user_id: id, active: 1 as const }));
  const rosterIsaIds = new Set(isas.map((i) => i.fub_user_id));
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );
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
              const requiresRosterJoinFo =
                /INNER JOIN isas i\s+ON i\.fub_user_id = fo\.isa_user_id/is.test(sql);
              const requiresActiveJoinFo =
                requiresRosterJoinFo && /i\.active = 1/i.test(sql);
              const allowedRosterIds = requiresActiveJoinFo
                ? activeIsaIds
                : rosterIsaIds;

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
                  requiresRosterJoinFo &&
                  !allowedRosterIds.has(e.isa_user_id)
                ) {
                  return false;
                }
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

  it("touches metric counts first-in-window rows per workflow tag", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-VIEWED",
        },
        {
          occurred_at: "2026-04-20T07:10:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-WORKING",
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

  it("uses APP_TZ (non-UTC) for hour bucketing", async () => {
    const env = makeEnv({
      appTz: "America/Denver",
      tagEvents: [
        {
          // 07:30Z == 01:30 local in Denver on 2026-04-20 (MDT)
          occurred_at: "2026-04-20T07:30:00Z",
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
    const cells = out.rows[0]!.cells;
    expect(cells[1]!.count).toBe(1);
    expect(cells[7]!.count).toBe(0);
  });

  it('metric "all" aggregates across outcome and workflow tags', async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 101,
        },
        {
          occurred_at: "2026-04-20T07:05:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_UNSUCCESSFUL",
          fub_person_id: 102,
        },
        {
          occurred_at: "2026-04-20T07:10:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-WORKING",
          fub_person_id: 103,
        },
        {
          occurred_at: "2026-04-20T07:15:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-RECYCLE",
          fub_person_id: 104,
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "all",
    });
    expect(out.metric).toBe("all");
    expect(out.rows[0]!.cells[7]!.count).toBe(4);
    expect(out.hour_totals[7]).toBe(4);
  });

  it('per-KPI metric "recycled" counts only ISA-RECYCLE rows', async () => {
    const env = makeEnv({
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-RECYCLE",
          fub_person_id: 201,
        },
        {
          occurred_at: "2026-04-20T07:05:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA-WORKING",
          fub_person_id: 202,
        },
        {
          occurred_at: "2026-04-20T07:10:00Z",
          isa_user_id: 1,
          isa_name: "Alex",
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 203,
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "recycled",
    });
    expect(out.metric).toBe("recycled");
    expect(out.rows[0]!.cells[7]!.count).toBe(1);
    expect(out.rows[0]!.total).toBe(1);
  });

  /**
   * Dashboard KPI heatmap scopes to active ISAs (`isas.active = 1`) like pace/leaderboard.
   */
  it("excludes log rows attributed to inactive roster ISAs", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 1, active: 1 },
        { fub_user_id: 2, active: 0 },
      ],
      tagEvents: [
        {
          occurred_at: "2026-04-20T07:00:00Z",
          isa_user_id: 1,
          isa_name: "Active",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
        {
          occurred_at: "2026-04-20T07:30:00Z",
          isa_user_id: 2,
          isa_name: "Inactive",
          tag: "ISA_TRANSFER_SUCCESSFUL",
        },
      ],
    });
    const out = await computeHourlyHeatmap(env, {
      fromIso: FROM,
      toIso: TO,
      metric: "successful",
    });
    const row1 = out.rows.find((r) => r.isa_user_id === 1);
    const row2 = out.rows.find((r) => r.isa_user_id === 2);
    expect(row1?.cells[7]!.count).toBe(1);
    expect(row2).toBeUndefined();
  });
});

describe("parseHeatmapMetric", () => {
  it("defaults unknown, empty, whitespace, and prototype keys to successful", () => {
    expect(parseHeatmapMetric(undefined)).toBe("successful");
    expect(parseHeatmapMetric(null)).toBe("successful");
    expect(parseHeatmapMetric("")).toBe("successful");
    expect(parseHeatmapMetric("   ")).toBe("successful");
    expect(parseHeatmapMetric("not-a-metric")).toBe("successful");
    expect(parseHeatmapMetric("__proto__")).toBe("successful");
    expect(parseHeatmapMetric("constructor")).toBe("successful");
  });

  it("accepts known metrics after trim", () => {
    expect(parseHeatmapMetric("  handoff  ")).toBe("handoff");
    expect(parseHeatmapMetric("all")).toBe("all");
    expect(parseHeatmapMetric("touches")).toBe("touches");
  });
});

describe("GET /hourly-heatmap", () => {
  it("echoes metric successful when metric query is unknown", async () => {
    const env = makeEnv({ tagEvents: [] });
    const res = await statsRoute.request(
      `http://local/hourly-heatmap?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&metric=nope`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { metric: string };
    expect(body.metric).toBe("successful");
  });

  it("echoes metric successful for metric=__proto__", async () => {
    const env = makeEnv({ tagEvents: [] });
    const res = await statsRoute.request(
      `http://local/hourly-heatmap?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&metric=__proto__`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { metric: string };
    expect(body.metric).toBe("successful");
  });
});
