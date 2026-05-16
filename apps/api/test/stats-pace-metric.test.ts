/**
 * @file apps/api/test/stats-pace-metric.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (stats-pace-metric.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { computeIsaPace } from "../src/services/pace.js";
import { selectFirstOccurrenceRows } from "../src/services/tag-events-log.js";

interface TagEvent {
  occurred_at: string;
  isa_user_id: number;
  isa_name: string | null;
  tag: string;
  fub_person_id?: number;
}

interface IsaRow {
  fub_user_id: number;
  name: string | null;
  active: 0 | 1;
}

/** Minimal D1 stub matching heatmap/pace `tag_event_log` first_occurrence reads + settings + isas roster. */
function makeEnv(opts: { tagEvents: TagEvent[]; isas?: IsaRow[] }): Env {
  const inferred = new Set(opts.tagEvents.map((e) => e.isa_user_id));
  const isas: IsaRow[] =
    opts.isas ??
    [...inferred].map((id) => ({
      fub_user_id: id,
      name: `ISA ${id}`,
      active: 1 as const,
    }));

  const rosterIsaIds = new Set(isas.map((i) => i.fub_user_id));
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );

  return {
    APP_TZ: "UTC",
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
            if (/SELECT fub_user_id, name FROM isas WHERE active = 1/i.test(sql)) {
              let rows = isas.filter((i) => i.active === 1 && i.fub_user_id != null);
              const inIdx = sql.indexOf("IN (");
              if (inIdx !== -1 && bound.length > 0) {
                const allowed = new Set(bound as number[]);
                rows = rows.filter((r) => allowed.has(r.fub_user_id));
              }
              return Promise.resolve({
                results: rows.map((r) => ({
                  fub_user_id: r.fub_user_id,
                  name: r.name,
                })),
              });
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

const FROM = "2026-04-01T00:00:00Z";
const TO = "2026-04-30T23:59:59Z";

describe("computeIsaPace paceMetric", () => {
  it("defaults to successful and counts ISA_TRANSFER_SUCCESSFUL only", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          isa_name: "A",
          occurred_at: "2026-04-10T12:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 3,
          isa_user_id: 10,
          isa_name: "A",
          occurred_at: "2026-04-12T12:00:00Z",
        },
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 2,
          isa_user_id: 10,
          isa_name: "A",
          occurred_at: "2026-04-11T12:00:00Z",
        },
      ],
    });

    const pace = await computeIsaPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
      paceMetric: "successful",
    });

    expect(pace.paceMetric).toBe("successful");
    const row = pace.series.find((s) => s.isa_user_id === 10);
    expect(row).toBeDefined();
    const totalRaw = row!.raw.reduce(
      (acc, v) => acc + (typeof v === "number" ? v : 0),
      0,
    );
    expect(totalRaw).toBeGreaterThan(0);
    const handoffOnly = await computeIsaPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
      paceMetric: "handoff",
    });
    expect(handoffOnly.paceMetric).toBe("handoff");
    const rowH = handoffOnly.series.find((s) => s.isa_user_id === 10);
    expect(rowH).toBeDefined();
    const totalHandoff = rowH!.raw.reduce(
      (acc, v) => acc + (typeof v === "number" ? v : 0),
      0,
    );
    expect(totalHandoff).toBeGreaterThan(0);
    expect(totalRaw).toBe(2);
    expect(totalHandoff).toBe(1);
  });

  it("handoff pace totals match selectFirstOccurrenceRows row count for same window", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 101,
          isa_user_id: 20,
          isa_name: "B",
          occurred_at: "2026-04-05T10:00:00Z",
        },
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 102,
          isa_user_id: 20,
          isa_name: "B",
          occurred_at: "2026-04-06T10:00:00Z",
        },
      ],
    });

    const rows = await selectFirstOccurrenceRows(
      env,
      { fromIso: FROM, toIso: TO, tag: "ISA-HANDOFF" },
      { joinIsaRoster: true, requireActiveIsa: true },
    );
    expect(rows).toHaveLength(2);

    const pace = await computeIsaPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
      paceMetric: "handoff",
    });

    let bucketHits = 0;
    for (const s of pace.series) {
      for (const v of s.raw) {
        if (typeof v === "number" && v > 0) bucketHits += v;
      }
    }
    expect(bucketHits).toBe(2);
  });

  it("daily granularity: zero-count buckets plot as 0 on raw; team median still uses math nulls", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          isa_name: "A",
          occurred_at: "2026-04-26T12:00:00Z",
        },
      ],
    });
    const from = "2026-04-25T00:00:00.000Z";
    const to = "2026-04-28T00:00:00.000Z";
    const pace = await computeIsaPace(env, {
      fromIso: from,
      toIso: to,
      granularity: "day",
      paceMetric: "successful",
    });
    const row = pace.series.find((s) => s.isa_user_id === 10);
    expect(row).toBeDefined();
    expect(row!.raw.some((v) => v === 0)).toBe(true);
    expect(row!.raw.filter((v) => v === 1)).toHaveLength(1);
    expect(pace.team.median.some((v) => v === null)).toBe(true);
    expect(pace.team.median.filter((v) => v === 1)).toHaveLength(1);
  });

  it("hourly granularity: zero buckets stay null on raw (gaps preserved)", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          isa_name: "A",
          occurred_at: "2026-04-26T12:00:00Z",
        },
      ],
    });
    const pace = await computeIsaPace(env, {
      fromIso: "2026-04-26T00:00:00.000Z",
      toIso: "2026-04-27T00:00:00.000Z",
      granularity: "hour",
      paceMetric: "successful",
    });
    const row = pace.series.find((s) => s.isa_user_id === 10);
    expect(row).toBeDefined();
    expect(row!.raw.some((v) => v === null)).toBe(true);
    expect(row!.raw.some((v) => typeof v === "number" && v > 0)).toBe(true);
    expect(row!.raw.some((v) => v === 0)).toBe(false);
  });
});
