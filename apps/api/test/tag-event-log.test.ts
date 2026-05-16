/**
 * @file apps/api/test/tag-event-log.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (tag-event-log.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

/**
 * Unit tests for the `tag_event_log` write/read paths introduced in
 * migration 0008. These tests pin three behaviors:
 *
 *   1. `Db.appendTagEventLog` honors the partial unique on
 *      (tag, fub_person_id, event_id) so a webhook retry is a no-op,
 *      while distinct event ids and NULL event ids both land.
 *   2. The first-occurrence helpers in `tag-events-log.ts` collapse a
 *      remove/re-add cycle to its EARLIEST observation -- this is the
 *      whole point of the table; a re-application must not push the
 *      KPI count into a later range.
 *   3. Per-ISA grouping (`computeIsaLeaderboardCounts`) and the
 *      generic `selectFirstOccurrenceRows` produce the same row-set
 *      shape the leaderboard / heatmap consumers expect.
 *
 * The harness is a small in-memory `D1Database` stub that understands
 * the exact SQL emitted by the production code: it supports
 * `INSERT INTO tag_event_log ... ON CONFLICT(tag, fub_person_id,
 * event_id) WHERE event_id IS NOT NULL DO NOTHING` with the partial-unique-on-event_id semantic,
 * and it understands the `WITH first_occurrence AS (...)` CTE used by
 * every read path. Tests should rely on the helpers, not on raw SQL.
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { Db } from "../src/services/d1.js";
import {
  computeIsaLeaderboardCounts,
  computeSummaryCounts,
  countFirstOccurrences,
  selectFirstOccurrenceRows,
} from "../src/services/tag-events-log.js";
import { ISA_TAGS, type IsaTag } from "@fub-isa/shared/tags";

interface LogRow {
  id: number;
  tag: IsaTag;
  fub_person_id: number;
  isa_user_id: number | null;
  occurred_at: string;
  event_id: string | null;
  source: string;
  raw_json: string;
}

interface IsaRow {
  fub_user_id: number;
  name: string | null;
  active: 0 | 1;
}

interface FakeDb {
  log: LogRow[];
  isas: IsaRow[];
}

function makeFakeDb(initial?: Partial<FakeDb>): FakeDb {
  return {
    log: [...(initial?.log ?? [])],
    isas: [...(initial?.isas ?? [])],
  };
}

/**
 * Build a `D1Database` stub whose behavior matches the production
 * write & read SQL for `tag_event_log`. Anything outside this surface
 * throws -- the tests should be tightly scoped to the new code path.
 */
function makeEnv(state: FakeDb): Env {
  return {
    DB: {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...params: unknown[]) {
            bound = params;
            return stmt;
          },
          run() {
            // INSERT INTO tag_event_log (...) VALUES (?, ?, ?, ?, ?, ?, ?)
            //   ON CONFLICT(tag, fub_person_id, event_id) WHERE event_id IS NOT NULL DO NOTHING
            if (/INSERT INTO tag_event_log/i.test(sql)) {
              const [tag, pid, isaId, occurredAt, eventId, source, rawJson] =
                bound as [
                  IsaTag,
                  number,
                  number | null,
                  string,
                  string | null,
                  string,
                  string,
                ];
              if (eventId !== null) {
                const dup = state.log.some(
                  (r) =>
                    r.tag === tag &&
                    r.fub_person_id === pid &&
                    r.event_id === eventId,
                );
                if (dup) return Promise.resolve({ meta: { changes: 0 } });
              }
              state.log.push({
                id: state.log.length + 1,
                tag,
                fub_person_id: pid,
                isa_user_id: isaId,
                occurred_at: occurredAt,
                event_id: eventId,
                source,
                raw_json: rawJson,
              });
              return Promise.resolve({ meta: { changes: 1 } });
            }
            return Promise.resolve({ meta: { changes: 0 } });
          },
          first<T>() {
            return Promise.resolve(runRead<T>(sql, bound) as T | null);
          },
          all<T>() {
            return Promise.resolve({
              results: runReadAll<T>(sql, bound) as T[],
            });
          },
        };
        return stmt;

        function runRead<T>(s: string, params: unknown[]): unknown {
          const rows = runReadAll(s, params);
          return rows.length > 0 ? (rows[0] as T) : null;
        }

        function runReadAll<_T>(s: string, params: unknown[]): unknown[] {
          if (!/WITH first_occurrence(_raw)? AS/i.test(s)) {
            throw new Error(`unhandled sql: ${s.slice(0, 200)}`);
          }

          const m = s.match(/WHERE tag IN \(([?,\s]+)\)/i);
          const tagCount = m ? m[1]!.split(",").length : 0;
          const tags = new Set(
            (params.slice(0, tagCount) as string[]).map(String),
          );
          let cursor = tagCount;
          let from: string;
          let to: string;
          let remaining: unknown[];
          const isChipLeaderboard = /dim\.isa_dim AS isa_user_id/i.test(s);
          if (isChipLeaderboard) {
            const dimCount = (s.match(/UNION ALL SELECT \?/g) ?? []).length + 1;
            cursor += dimCount;
            from = params[cursor++] as string;
            to = params[cursor++] as string;
            remaining = params.slice(cursor);
          } else {
            from = params[cursor++] as string;
            to = params[cursor++] as string;
            remaining = params.slice(cursor);
          }

          // Group by (tag, fub_person_id) and pick MIN(occurred_at).
          // SQLite returns the bare columns (`isa_user_id`) from the
          // row that supplied the MIN value, which is what the
          // production code relies on -- we do the same here.
          function groupedFirstOccurrence(tagSet: Set<string>): Map<string, LogRow> {
            const grouped = new Map<string, LogRow>();
            for (const r of state.log) {
              if (!tagSet.has(r.tag)) continue;
              const key = `${r.tag}|${r.fub_person_id}`;
              const cur = grouped.get(key);
              if (!cur || r.occurred_at < cur.occurred_at) grouped.set(key, r);
            }
            return grouped;
          }

          const grouped = groupedFirstOccurrence(tags);
          const groupedAllIsa = groupedFirstOccurrence(new Set(ISA_TAGS));

          let rows = [...grouped.values()].filter(
            (r) => r.occurred_at >= from && r.occurred_at < to,
          );

          const wantsRosterJoin = /INNER JOIN isas i/i.test(s);
          const rosterJoinCred =
            /INNER JOIN isas i_cred ON i_cred\.fub_user_id = fo\.isa_user_id/i.test(s);
          if (wantsRosterJoin || rosterJoinCred) {
            const rosterIds = new Set(state.isas.map((i) => i.fub_user_id));
            rows = rows.filter(
              (r) => r.isa_user_id != null && rosterIds.has(r.isa_user_id),
            );
          }
          if (/fo\.isa_user_id IS NOT NULL/i.test(s)) {
            rows = rows.filter((r) => r.isa_user_id != null);
          }
          if (/\bi\.active = 1\b/i.test(s)) {
            const activeIsaIds = new Set(
              state.isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
            );
            rows = rows.filter(
              (r) =>
                r.isa_user_id != null && activeIsaIds.has(r.isa_user_id),
            );
          }

          // ISA chip filter: legacy credit-row (`fo.isa_user_id IN`) vs cohort (`fo_touch`).
          if (remaining.length > 0) {
            if (/fo_touch\.isa_user_id IN/i.test(s)) {
              for (let k = 0; k < ISA_TAGS.length; k++) {
                if (remaining[k] !== ISA_TAGS[k]) {
                  throw new Error("stub: expected ISA_TAGS bind prefix for EXISTS");
                }
              }
              const allowed = new Set(
                remaining.slice(ISA_TAGS.length) as number[],
              );
              const cohortPersons = new Set<number>();
              for (const r of groupedAllIsa.values()) {
                if (
                  r.isa_user_id != null &&
                  allowed.has(r.isa_user_id)
                ) {
                  cohortPersons.add(r.fub_person_id);
                }
              }
              rows = rows.filter((r) => cohortPersons.has(r.fub_person_id));
            } else if (/fo_touch\.isa_user_id = dim\.isa_dim/i.test(s)) {
              const dimCount = (s.match(/UNION ALL SELECT \?/g) ?? []).length + 1;
              for (let k = 0; k < ISA_TAGS.length; k++) {
                if (remaining[k] !== ISA_TAGS[k]) {
                  throw new Error("stub: ISA_TAGS bind mismatch for leaderboard EXISTS");
                }
              }
              const dimIds = params.slice(tagCount, tagCount + dimCount) as number[];
              const cohortByDim = new Map<number, Set<number>>();
              for (const dimId of dimIds) {
                cohortByDim.set(dimId, new Set());
              }
              for (const r of groupedAllIsa.values()) {
                if (
                  r.isa_user_id != null &&
                  cohortByDim.has(r.isa_user_id)
                ) {
                  cohortByDim.get(r.isa_user_id)!.add(r.fub_person_id);
                }
              }
              const outRows: LogRow[] = [];
              for (const r of rows) {
                for (const dimId of dimIds) {
                  const cohort = cohortByDim.get(dimId);
                  if (cohort?.has(r.fub_person_id)) {
                    outRows.push({
                      ...r,
                      isa_user_id: dimId,
                    });
                  }
                }
              }
              rows = outRows;
            } else {
              const allowed = new Set(remaining as number[]);
              rows = rows.filter(
                (r) => r.isa_user_id != null && allowed.has(r.isa_user_id),
              );
            }
          }

          // Aggregate forms used by the production code:
          if (/SELECT COUNT\(\*\) AS n\s+FROM first_occurrence fo/i.test(s)) {
            return [{ n: rows.length }];
          }
          if (/SUM\(CASE WHEN fo\.tag/i.test(s)) {
            const sums: Record<string, number> = {
              successful: 0,
              attempted_unavailable: 0,
              unsuccessful: 0,
              working: 0,
              recycled: 0,
              viewed: 0,
              handoff: 0,
            };
            const grouping = /GROUP BY fo\.isa_user_id/i.test(s);
            if (!grouping) {
              for (const r of rows) {
                if (r.tag === "ISA_TRANSFER_SUCCESSFUL") sums.successful!++;
                else if (
                  r.tag === "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE"
                )
                  sums.attempted_unavailable!++;
                else if (r.tag === "ISA_TRANSFER_UNSUCCESSFUL")
                  sums.unsuccessful!++;
                else if (r.tag === "ISA-WORKING") sums.working!++;
                else if (r.tag === "ISA-RECYCLE") sums.recycled!++;
                else if (r.tag === "ISA-VIEWED") sums.viewed!++;
                else if (r.tag === "ISA-HANDOFF") sums.handoff!++;
              }
              const uniqLeads = new Set(rows.map((r) => r.fub_person_id));
              const uniqIsas = new Set(rows.map((r) => r.isa_user_id));
              return [
                {
                  ...sums,
                  unique_leads_touched: uniqLeads.size,
                  active_isas: uniqIsas.size,
                },
              ];
            }
            // GROUP BY fo.isa_user_id, i.name -- one row per ISA.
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
            for (const r of rows) {
              if (r.isa_user_id == null) continue;
              const isaName =
                state.isas.find((i) => i.fub_user_id === r.isa_user_id)?.name ??
                null;
              let entry = byIsa.get(r.isa_user_id);
              if (!entry) {
                entry = {
                  isa_user_id: r.isa_user_id,
                  isa_name: isaName,
                  successful: 0,
                  attempted_unavailable: 0,
                  unsuccessful: 0,
                  working: 0,
                  recycled: 0,
                  viewed: 0,
                  handoff: 0,
                  total_touches: 0,
                };
                byIsa.set(r.isa_user_id, entry);
              }
              entry.total_touches++;
              if (r.tag === "ISA_TRANSFER_SUCCESSFUL") entry.successful++;
              else if (r.tag === "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE")
                entry.attempted_unavailable++;
              else if (r.tag === "ISA_TRANSFER_UNSUCCESSFUL")
                entry.unsuccessful++;
              else if (r.tag === "ISA-WORKING") entry.working++;
              else if (r.tag === "ISA-RECYCLE") entry.recycled++;
              else if (r.tag === "ISA-VIEWED") entry.viewed++;
              else if (r.tag === "ISA-HANDOFF") entry.handoff++;
            }
            const out = [...byIsa.values()];
            // ORDER BY successful DESC, total_touches DESC
            out.sort((a, b) => {
              if (b.successful !== a.successful) return b.successful - a.successful;
              return b.total_touches - a.total_touches;
            });
            return out;
          }

          // SELECT fo.tag, fo.fub_person_id, ... -- the bag form used
          // by selectFirstOccurrenceRows.
          return rows.map((r) => ({
            tag: r.tag,
            fub_person_id: r.fub_person_id,
            isa_user_id: r.isa_user_id,
            isa_name: wantsRosterJoin
              ? (state.isas.find((i) => i.fub_user_id === r.isa_user_id)
                  ?.name ?? null)
              : null,
            first_at: r.occurred_at,
          }));
        }
      },
    },
  } as unknown as Env;
}

const ISAS: IsaRow[] = [
  { fub_user_id: 10, name: "Alex", active: 1 },
  { fub_user_id: 11, name: "Bea", active: 1 },
  { fub_user_id: 12, name: "Chris", active: 0 },
];

describe("Db.appendTagEventLog", () => {
  it("emits ON CONFLICT with WHERE event_id IS NOT NULL for partial unique index (D1/SQLite)", async () => {
    let capturedSql = "";
    const env = {
      DB: {
        prepare(sql: string) {
          capturedSql = sql;
          return {
            bind() {
              return this;
            },
            run() {
              return Promise.resolve({ meta: { changes: 0 } });
            },
          };
        },
      },
    } as unknown as Env;
    await new Db(env).appendTagEventLog({
      tag: "ISA-WORKING",
      fubPersonId: 1,
      isaUserId: 10,
      occurredAt: "2026-05-08T12:00:00Z",
      eventId: "evt-sql-shape",
      source: "webhook",
      raw: {},
    });
    expect(capturedSql).toMatch(
      /ON CONFLICT\s*\(\s*tag\s*,\s*fub_person_id\s*,\s*event_id\s*\)\s+WHERE\s+event_id\s+IS\s+NOT\s+NULL\s+DO\s+NOTHING/i,
    );
  });

  it("inserts a fresh row when no conflict exists", async () => {
    const state = makeFakeDb({ isas: ISAS });
    const env = makeEnv(state);
    await new Db(env).appendTagEventLog({
      tag: "ISA-WORKING",
      fubPersonId: 100,
      isaUserId: 10,
      occurredAt: "2026-04-25T08:00:00Z",
      eventId: "evt-1",
      source: "webhook",
      raw: { eventId: "evt-1" },
    });
    expect(state.log).toHaveLength(1);
    expect(state.log[0]).toMatchObject({
      tag: "ISA-WORKING",
      fub_person_id: 100,
      isa_user_id: 10,
      occurred_at: "2026-04-25T08:00:00Z",
      event_id: "evt-1",
      source: "webhook",
    });
  });

  it("treats a same-eventId retry as a no-op (partial UNIQUE on event_id)", async () => {
    const state = makeFakeDb({ isas: ISAS });
    const db = new Db(makeEnv(state));
    const args = {
      tag: "ISA-WORKING" as const,
      fubPersonId: 100,
      isaUserId: 10,
      occurredAt: "2026-04-25T08:00:00Z",
      eventId: "evt-retry",
      source: "webhook" as const,
      raw: {},
    };
    await db.appendTagEventLog(args);
    await db.appendTagEventLog(args);
    expect(state.log).toHaveLength(1);
  });

  it("allows distinct eventIds to land as separate rows for the same (tag, lead)", async () => {
    const state = makeFakeDb({ isas: ISAS });
    const db = new Db(makeEnv(state));
    await db.appendTagEventLog({
      tag: "ISA-WORKING",
      fubPersonId: 100,
      isaUserId: 10,
      occurredAt: "2026-04-20T08:00:00Z",
      eventId: "evt-A",
      source: "webhook",
      raw: {},
    });
    await db.appendTagEventLog({
      tag: "ISA-WORKING",
      fubPersonId: 100,
      isaUserId: 10,
      occurredAt: "2026-04-25T08:00:00Z",
      eventId: "evt-B",
      source: "webhook",
      raw: {},
    });
    expect(state.log).toHaveLength(2);
  });

  it("allows multiple NULL-eventId rows for the same (tag, lead) (partial UNIQUE excludes NULL)", async () => {
    const state = makeFakeDb({ isas: ISAS });
    const db = new Db(makeEnv(state));
    for (let i = 0; i < 3; i++) {
      await db.appendTagEventLog({
        tag: "ISA-WORKING",
        fubPersonId: 100,
        isaUserId: 10,
        occurredAt: `2026-04-2${i}T08:00:00Z`,
        eventId: null,
        source: "backfill_tag_events",
        raw: {},
      });
    }
    expect(state.log).toHaveLength(3);
  });
});

describe("first-occurrence semantics over tag_event_log", () => {
  /**
   * Re-apply scenario: same (tag, lead) is observed three times
   * (initial add on day 1, removed and re-added on day 5, removed and
   * re-added on day 10). The dashboard "today is day 10" range must
   * NOT count this lead -- the first observation in the table is day
   * 1, which is outside today's window.
   */
  it("collapses re-applies of the same (tag, lead) to MIN(occurred_at)", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA-WORKING", 100, 10, "2026-04-20T08:00:00Z", "evt-A"),
        logRow(2, "ISA-WORKING", 100, 10, "2026-04-25T08:00:00Z", "evt-B"),
        logRow(3, "ISA-WORKING", 100, 10, "2026-04-30T08:00:00Z", "evt-C"),
      ],
    });
    const env = makeEnv(state);
    // Today-only range (day 10 == 2026-04-30): the lead is NOT
    // counted because the FIRST observation is 2026-04-20.
    const todayCount = await countFirstOccurrences(
      env,
      "ISA-WORKING",
      "2026-04-30T00:00:00Z",
      "2026-05-01T00:00:00Z",
    );
    expect(todayCount).toBe(0);

    // Inception-to-now range: the lead IS counted exactly once.
    const allCount = await countFirstOccurrences(
      env,
      "ISA-WORKING",
      "2026-04-01T00:00:00Z",
      "2026-05-01T00:00:00Z",
    );
    expect(allCount).toBe(1);
  });

  /**
   * Distinct leads on the same (tag, day) should each contribute once.
   */
  it("counts distinct (tag, lead) pairs in range", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA-WORKING", 100, 10, "2026-04-25T08:00:00Z", "evt-A"),
        logRow(2, "ISA-WORKING", 101, 10, "2026-04-25T09:00:00Z", "evt-B"),
        logRow(3, "ISA-WORKING", 102, 11, "2026-04-25T10:00:00Z", "evt-C"),
      ],
    });
    const n = await countFirstOccurrences(
      makeEnv(state),
      "ISA-WORKING",
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(n).toBe(3);
  });

  /**
   * computeSummaryCounts -- the "/api/stats/summary" tile aggregates.
   */
  it("computeSummaryCounts produces per-tag totals + DISTINCT lead/ISA tallies", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA-WORKING", 100, 10, "2026-04-25T08:00:00Z", "a"),
        logRow(2, "ISA-RECYCLE", 100, 10, "2026-04-25T08:30:00Z", "b"),
        logRow(3, "ISA-VIEWED", 101, 11, "2026-04-25T09:00:00Z", "c"),
        logRow(4, "ISA_TRANSFER_SUCCESSFUL", 102, 11, "2026-04-25T10:00:00Z", "d"),
        // re-apply that should NOT inflate the working count for today
        logRow(
          5,
          "ISA-WORKING",
          100,
          10,
          "2026-04-25T20:00:00Z",
          "a-redelivered",
        ),
      ],
    });
    const out = await computeSummaryCounts(
      makeEnv(state),
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(out.working).toBe(1);
    expect(out.recycled).toBe(1);
    expect(out.viewed).toBe(1);
    expect(out.successful).toBe(1);
    expect(out.unique_leads_touched).toBe(3);
    expect(out.active_isas).toBe(2);
  });

  it("computeSummaryCounts successful uses tag_event_log only (no transfer_events)", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA_TRANSFER_SUCCESSFUL", 1001, 10, "2026-04-25T08:00:00Z", "a"),
        logRow(2, "ISA_TRANSFER_SUCCESSFUL", 1002, 10, "2026-04-25T09:00:00Z", "b"),
        logRow(3, "ISA_TRANSFER_SUCCESSFUL", 1003, 10, "2026-04-25T10:00:00Z", "c"),
      ],
    });
    const out = await computeSummaryCounts(
      makeEnv(state),
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
      [],
    );
    expect(out.successful).toBe(3);
  });

  it("computeSummaryCounts includes attempted/unsuccessful and respects isaIds", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(
          1,
          "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
          100,
          10,
          "2026-04-25T08:00:00Z",
          "a",
        ),
        logRow(
          2,
          "ISA_TRANSFER_UNSUCCESSFUL",
          101,
          10,
          "2026-04-25T09:00:00Z",
          "b",
        ),
        // Different ISA should be excluded by isaIds filter.
        logRow(
          3,
          "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
          102,
          11,
          "2026-04-25T10:00:00Z",
          "c",
        ),
      ],
    });
    const out = await computeSummaryCounts(
      makeEnv(state),
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
      [10],
    );
    expect(out.successful).toBe(0);
    expect(out.attempted_unavailable).toBe(1);
    expect(out.unsuccessful).toBe(1);
    expect(out.unique_leads_touched).toBe(2);
    expect(out.active_isas).toBe(1);
  });

  /**
   * ISA chips now use direct credit_row matching after the read-time call-based
   * re-attribution in `buildCteFragment`. The mock D1 stub does not implement
   * the re-attribution sub-query (no `calls` table), so an outcome row credited
   * to a non-chip user (Team Pool) stays credited there and does NOT roll into
   * the chip. This mirrors the production path: re-attribution is what swaps
   * credit when there is a call from an active chip ISA, not the chip filter.
   */
  it("computeSummaryCounts isaIds chip = credit_row (no re-attrib in fake DB)", async () => {
    const state = makeFakeDb({
      isas: [
        ...ISAS,
        { fub_user_id: 1, name: "Team Pool", active: 0 },
      ],
      log: [
        logRow(1, "ISA-WORKING", 200, 10, "2026-04-25T08:00:00Z", "w"),
        logRow(
          2,
          "ISA_TRANSFER_SUCCESSFUL",
          200,
          1,
          "2026-04-25T09:00:00Z",
          "s",
        ),
      ],
    });
    const out = await computeSummaryCounts(
      makeEnv(state),
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
      [10],
    );
    expect(out.successful).toBe(0);
    expect(out.working).toBe(1);
  });

  it("computeIsaLeaderboardCounts groups per-ISA and excludes inactive roster members", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA_TRANSFER_SUCCESSFUL", 100, 10, "2026-04-25T08:00:00Z", "a"),
        logRow(2, "ISA_TRANSFER_SUCCESSFUL", 101, 10, "2026-04-25T09:00:00Z", "b"),
        logRow(3, "ISA-WORKING", 102, 11, "2026-04-25T10:00:00Z", "c"),
        // ISA 12 is inactive — must not appear (matches curated ISA leaderboard).
        logRow(4, "ISA_TRANSFER_SUCCESSFUL", 103, 12, "2026-04-25T11:00:00Z", "d"),
      ],
    });
    const rows = await computeIsaLeaderboardCounts(
      makeEnv(state),
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.isa_user_id).sort()).toEqual([10, 11]);
    const alex = rows.find((r) => r.isa_user_id === 10)!;
    expect(alex.successful).toBe(2);
    expect(alex.working).toBe(0);
    const bea = rows.find((r) => r.isa_user_id === 11)!;
    expect(bea.successful).toBe(0);
    expect(bea.working).toBe(1);
    expect(rows.find((r) => r.isa_user_id === 12)).toBeUndefined();
  });

  /**
   * Leaderboard counts align with Manage ISAs: only `isas.active = 1` rows.
   */
  it("computeIsaLeaderboardCounts emits roster join with i.active guard", async () => {
    let capturedSql = "";
    const env = {
      DB: {
        prepare(sql: string) {
          capturedSql = sql;
          return {
            bind() {
              return this;
            },
            all() {
              return Promise.resolve({ results: [] });
            },
          };
        },
      },
    } as unknown as Env;
    await computeIsaLeaderboardCounts(
      env,
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(capturedSql).toMatch(/INNER JOIN isas i/);
    expect(capturedSql).toMatch(/\bi\.active = 1\b/);
  });

  it("computeSummaryCounts emits roster join without i.active guard", async () => {
    let capturedSql = "";
    const env = {
      DB: {
        prepare(sql: string) {
          capturedSql = sql;
          return {
            bind() {
              return this;
            },
            first() {
              return Promise.resolve(null);
            },
          };
        },
      },
    } as unknown as Env;
    await computeSummaryCounts(
      env,
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(capturedSql).toMatch(/INNER JOIN isas i/);
    expect(capturedSql).not.toMatch(/\bi\.active = 1\b/);
  });

  it("selectFirstOccurrenceRows returns one row per (tag, lead) pair", async () => {
    const state = makeFakeDb({
      isas: ISAS,
      log: [
        logRow(1, "ISA_TRANSFER_SUCCESSFUL", 100, 10, "2026-04-25T08:00:00Z", "a"),
        logRow(2, "ISA_TRANSFER_SUCCESSFUL", 100, 10, "2026-04-25T18:00:00Z", "a2"),
        logRow(3, "ISA_TRANSFER_SUCCESSFUL", 101, 11, "2026-04-25T09:00:00Z", "b"),
      ],
    });
    const rows = await selectFirstOccurrenceRows(
      makeEnv(state),
      {
        fromIso: "2026-04-25T00:00:00Z",
        toIso: "2026-04-26T00:00:00Z",
        tag: "ISA_TRANSFER_SUCCESSFUL",
      },
      { joinIsaRoster: true },
    );
    expect(rows).toHaveLength(2);
    const sorted = [...rows].sort((a, b) => a.fub_person_id - b.fub_person_id);
    expect(sorted[0]!.first_at).toBe("2026-04-25T08:00:00Z");
    expect(sorted[1]!.first_at).toBe("2026-04-25T09:00:00Z");
  });
});

function logRow(
  id: number,
  tag: IsaTag,
  fubPersonId: number,
  isaUserId: number | null,
  occurredAt: string,
  eventId: string | null,
): LogRow {
  return {
    id,
    tag,
    fub_person_id: fubPersonId,
    isa_user_id: isaUserId,
    occurred_at: occurredAt,
    event_id: eventId,
    source: "webhook",
    raw_json: "{}",
  };
}
