/**
 * @file apps/api/test/leaderboard-zero-fill.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (leaderboard-zero-fill.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

/**
 * Regression test for the ISA leaderboard's zero-fill behavior introduced
 * by the 2026-04-27 validity fix. The endpoint must return one row per
 * curated active ISA (`isas.active = 1`) — even ISAs with no first-occurrence
 * activity in the range — so the chosen empty-state UX ("All valid ISAs …
 * empty rows render with 0/—") is honored. Inactive ISAs and unknown
 * `isa_user_id`s must NOT surface as rows.
 *
 * The mock here understands the three SQL shapes the route emits:
 *  1. The first-occurrence aggregation from `computeIsaLeaderboardCounts`.
 *  2. The pace pipeline reads in `computeIsaPace` (one selectFirstOccurrenceRows
 *     call + one active-roster seed `SELECT fub_user_id, name FROM isas WHERE
 *     active = 1`).
 *  3. The `computeReceivingAgentLeaderboard` cohort uses the same
 *     `selectFirstOccurrenceRows` shape as `computeIsaPace` (handled above).
 *  4. The `loadActiveLeaderboardRoster` zero-fill `SELECT ... FROM isas
 *     WHERE active = 1`.
 *
 * Plus the agent-pace and agent-acceptance reads. We mock just enough to
 * keep the route happy while asserting the leaderboard's row shape.
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { statsRoute } from "../src/routes/stats.js";
import type { LeaderboardRow } from "@fub-isa/shared/types";

interface IsaRow {
  fub_user_id: number;
  name: string | null;
  active: 0 | 1;
}

interface TagEvent {
  tag: string;
  fub_person_id: number;
  isa_user_id: number;
  occurred_at: string;
}

function makeEnv(state: { isas: IsaRow[]; tagEvents: TagEvent[] }): Env {
  const activeIsaIds = new Set(
    state.isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );
  const isaNameById = new Map(state.isas.map((i) => [i.fub_user_id, i.name]));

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
          first<T>() {
            if (/FROM settings/i.test(sql)) return Promise.resolve(null as T | null);
            // Summary-style queries are not used by /leaderboard.
            return Promise.resolve(null as T | null);
          },
          all<T>(): Promise<{ results: T[] }> {
            if (/FROM settings/i.test(sql)) {
              return Promise.resolve({ results: [] as T[] });
            }
            // Active-roster zero-fill load (`loadActiveLeaderboardRoster` and
            // `loadActiveRosterForSeed`).
            if (
              /FROM isas\s+WHERE active = 1\s+AND fub_user_id IS NOT NULL/i.test(
                sql,
              )
            ) {
              const params = bound as number[];
              const filter = params.length > 0 ? new Set(params) : null;
              const rows = state.isas
                .filter(
                  (i) =>
                    i.active === 1 &&
                    (filter === null || filter.has(i.fub_user_id)),
                )
                .map((i) => ({ fub_user_id: i.fub_user_id, name: i.name }));
              return Promise.resolve({ results: rows as T[] });
            }
            // computeIsaLeaderboardCounts — chip filter uses `GROUP BY dim.isa_dim`.
            if (
              /WITH first_occurrence(_raw)? AS/i.test(sql) &&
              /SUM\(CASE WHEN fo\.tag/i.test(sql) &&
              /GROUP BY dim\.isa_dim/i.test(sql)
            ) {
              return Promise.resolve({ results: [] as T[] });
            }
            // computeIsaLeaderboardCounts — `GROUP BY fo.isa_user_id, i.name`.
            if (
              /WITH first_occurrence(_raw)? AS/i.test(sql) &&
              /SUM\(CASE WHEN fo\.tag/i.test(sql) &&
              /GROUP BY fo\.isa_user_id/i.test(sql)
            ) {
              const params = bound as unknown[];
              const isaTagCount = params.length - 2 - extraIsaParamCount(sql, params);
              const fromIso = String(params[isaTagCount]);
              const toIso = String(params[isaTagCount + 1]);
              const counts = aggregateLeaderboardCounts(
                state.tagEvents,
                state.isas,
                fromIso,
                toIso,
                /i\.active = 1/i.test(sql),
              );
              return Promise.resolve({ results: counts as T[] });
            }
            // selectFirstOccurrenceRows — bag form for computeIsaPace.
            if (
              /WITH first_occurrence(_raw)? AS/i.test(sql) &&
              /SELECT fo\.tag/i.test(sql)
            ) {
              const params = bound as unknown[];
              const isaTagCount = params.length - 2 - extraIsaParamCount(sql, params);
              const fromIso = String(params[isaTagCount]);
              const toIso = String(params[isaTagCount + 1]);
              const requireActive = /i\.active = 1/i.test(sql);
              const rows = state.tagEvents
                .filter((e) => e.tag === "ISA_TRANSFER_SUCCESSFUL")
                .filter((e) => e.occurred_at >= fromIso && e.occurred_at < toIso)
                .filter((e) =>
                  requireActive ? activeIsaIds.has(e.isa_user_id) : true,
                )
                .map((e) => ({
                  tag: e.tag,
                  fub_person_id: e.fub_person_id,
                  isa_user_id: e.isa_user_id,
                  isa_name: isaNameById.get(e.isa_user_id) ?? null,
                  first_at: e.occurred_at,
                }));
              return Promise.resolve({ results: rows as T[] });
            }
            // Agent-pace + acceptance reads.
            if (/FROM transfer_events te/i.test(sql)) {
              return Promise.resolve({ results: [] as T[] });
            }
            // Receiving-agent leaderboard tier-3 lead-assignee lookup.
            if (/FROM leads WHERE fub_person_id IN/i.test(sql)) {
              return Promise.resolve({ results: [] as T[] });
            }
            // Agent name lookup for the receiving-agent leaderboard.
            if (/FROM isas WHERE fub_user_id IN/i.test(sql)) {
              return Promise.resolve({ results: [] as T[] });
            }
            throw new Error(`unhandled sql: ${sql.slice(0, 160)}`);
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

/**
 * The leaderboard SQL is:
 *   ${cte} (binds = ISA_TAGS) — N tag placeholders
 *   FROM first_occurrence fo INNER JOIN isas i ...
 *   WHERE fo.first_at >= ? AND fo.first_at < ? AND fo.isa_user_id IS NOT NULL
 *     AND i.active = 1 [AND fo.isa_user_id IN (?,?,...)]
 *
 * extraIsaParamCount counts the trailing isa-id placeholders.
 */
function extraIsaParamCount(sql: string, params: unknown[]): number {
  const m = sql.match(/fo\.isa_user_id IN \(([^)]+)\)/);
  if (!m) return 0;
  const phs = m[1]!.split(",").length;
  if (phs > params.length) return 0;
  return phs;
}

function aggregateLeaderboardCounts(
  tagEvents: TagEvent[],
  isas: IsaRow[],
  fromIso: string,
  toIso: string,
  requireActive: boolean,
) {
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );
  const isaNames = new Map(isas.map((i) => [i.fub_user_id, i.name]));
  const grouped = new Map<string, TagEvent>();
  for (const e of tagEvents) {
    const key = `${e.tag}|${e.fub_person_id}`;
    const cur = grouped.get(key);
    if (!cur || e.occurred_at < cur.occurred_at) grouped.set(key, e);
  }
  const inRange = [...grouped.values()].filter(
    (e) => e.occurred_at >= fromIso && e.occurred_at < toIso,
  );
  const filtered = inRange.filter(
    (e) => !requireActive || activeIsaIds.has(e.isa_user_id),
  );
  const byIsa = new Map<
    number,
    {
      isa_user_id: number;
      isa_name: string | null;
      successful: number;
      attempted_unavailable: number;
      unsuccessful: number;
      working: number;
      recycled: number;
      viewed: number;
      handoff: number;
      total_touches: number;
    }
  >();
  for (const e of filtered) {
    let row = byIsa.get(e.isa_user_id);
    if (!row) {
      row = {
        isa_user_id: e.isa_user_id,
        isa_name: isaNames.get(e.isa_user_id) ?? null,
        successful: 0,
        attempted_unavailable: 0,
        unsuccessful: 0,
        working: 0,
        recycled: 0,
        viewed: 0,
        handoff: 0,
        total_touches: 0,
      };
      byIsa.set(e.isa_user_id, row);
    }
    row.total_touches++;
    if (e.tag === "ISA_TRANSFER_SUCCESSFUL") row.successful++;
    else if (e.tag === "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE")
      row.attempted_unavailable++;
    else if (e.tag === "ISA_TRANSFER_UNSUCCESSFUL") row.unsuccessful++;
    else if (e.tag === "ISA-WORKING") row.working++;
    else if (e.tag === "ISA-RECYCLE") row.recycled++;
    else if (e.tag === "ISA-VIEWED") row.viewed++;
    else if (e.tag === "ISA-HANDOFF") row.handoff++;
  }
  return [...byIsa.values()];
}

const FROM = "2026-04-25T00:00:00.000Z";
const TO = "2026-04-26T00:00:00.000Z";

describe("GET /api/stats/leaderboard zero-fill (decisions.md 2026-04-27)", () => {
  it("returns one row per active ISA, zero-filling no-activity ISAs", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, name: "Alex", active: 1 },
        { fub_user_id: 11, name: "Bea", active: 1 },
        { fub_user_id: 12, name: "Inactive Carol", active: 0 },
      ],
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 100,
          isa_user_id: 10,
          occurred_at: "2026-04-25T08:00:00.000Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 101,
          isa_user_id: 10,
          occurred_at: "2026-04-25T09:00:00.000Z",
        },
      ],
    });
    const res = await statsRoute.request(
      `http://local/leaderboard?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: LeaderboardRow[] };
    expect(body.rows.map((r) => r.isa_user_id).sort()).toEqual([10, 11]);
    const alex = body.rows.find((r) => r.isa_user_id === 10)!;
    expect(alex.successful).toBe(2);
    expect(alex.transfers_per_day).toBe(2);
    const bea = body.rows.find((r) => r.isa_user_id === 11)!;
    expect(bea.successful).toBe(0);
    expect(bea.attempted_unavailable).toBe(0);
    expect(bea.unsuccessful).toBe(0);
    expect(bea.working).toBe(0);
    expect(bea.recycled).toBe(0);
    expect(bea.viewed).toBe(0);
    expect(bea.handoff).toBe(0);
    expect(bea.total_touches).toBe(0);
    expect(bea.transfers_per_day).toBe(0);
    expect(bea.pct_of_target).toBe(0);
    expect(bea.trend_slope).toBeNull();
    expect(bea.trend_direction).toBeNull();
    expect(bea.sparkline).toEqual([]);
  });

  it("does not surface inactive roster users even when they have first-occurrence activity", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, name: "Alex", active: 1 },
        { fub_user_id: 12, name: "Inactive Carol", active: 0 },
      ],
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 100,
          isa_user_id: 10,
          occurred_at: "2026-04-25T08:00:00.000Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 200,
          isa_user_id: 12,
          occurred_at: "2026-04-25T10:00:00.000Z",
        },
      ],
    });
    const res = await statsRoute.request(
      `http://local/leaderboard?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}`,
      {},
      env,
    );
    const body = (await res.json()) as { rows: LeaderboardRow[] };
    expect(body.rows.map((r) => r.isa_user_id).sort()).toEqual([10]);
    expect(body.rows.find((r) => r.isa_user_id === 12)).toBeUndefined();
  });

  it("intersects active roster with isaIds when chips are selected", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, name: "Alex", active: 1 },
        { fub_user_id: 11, name: "Bea", active: 1 },
        { fub_user_id: 12, name: "Inactive Carol", active: 0 },
      ],
      tagEvents: [],
    });
    const res = await statsRoute.request(
      `http://local/leaderboard?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}&isaIds=10,12`,
      {},
      env,
    );
    const body = (await res.json()) as { rows: LeaderboardRow[] };
    expect(body.rows.map((r) => r.isa_user_id)).toEqual([10]);
  });
});
