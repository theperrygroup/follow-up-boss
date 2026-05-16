/**
 * @file apps/api/test/handlers-tags-removed.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (handlers-tags-removed.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  applyTagRemovalDiff,
  processPersonTagsChange,
} from "../src/webhooks/handlers.js";
import { Db } from "../src/services/d1.js";
import type { Env } from "../src/env.js";
import type { FubClient, FubPerson } from "../src/services/fub.js";
import type { IsaTag } from "@fub-isa/shared/tags";
import { countFirstOccurrences } from "../src/services/tag-events-log.js";

interface CapturedRemoval {
  fubPersonId: number;
  removedIsaTags: IsaTag[];
  newStoredTags: string[];
}

function makeDb(storedTags: string[]): {
  db: Db;
  removals: CapturedRemoval[];
} {
  const removals: CapturedRemoval[] = [];

  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind() {
            return {
              first(): Promise<unknown> {
                if (/^\s*SELECT\s+tag_state_json/i.test(sql)) {
                  return Promise.resolve({
                    tag_state_json: JSON.stringify(storedTags),
                  });
                }
                return Promise.resolve(null);
              },
              run(): Promise<unknown> {
                return Promise.resolve({ meta: { changes: 0, last_row_id: 0 } });
              },
              all(): Promise<unknown> {
                return Promise.resolve({ results: [] });
              },
            };
          },
        };
      },
    },
  } as unknown as Env;

  const db = new Db(env);
  db.applyTagRemovals = async (args) => {
    removals.push({
      fubPersonId: args.fubPersonId,
      removedIsaTags: [...args.removedIsaTags],
      newStoredTags: [...args.newStoredTags],
    });
  };

  return { db, removals };
}

function person(tags: string[]): FubPerson {
  return {
    id: 555,
    name: "Test Lead",
    tags,
  };
}

describe("applyTagRemovalDiff", () => {
  it("removes a single ISA tag and shrinks the stored baseline", async () => {
    const { db, removals } = makeDb([
      "ISA-Working",
      "ISA-Viewed",
      "Hot Lead",
    ]);
    await applyTagRemovalDiff(db, 555, person(["ISA-Viewed", "Hot Lead"]));
    expect(removals).toHaveLength(1);
    expect(removals[0]).toEqual({
      fubPersonId: 555,
      removedIsaTags: ["ISA-WORKING"],
      newStoredTags: ["ISA-VIEWED", "Hot Lead"],
    });
  });

  it("removes a non-ISA tag without listing it under removedIsaTags", async () => {
    const { db, removals } = makeDb(["ISA-Working", "Hot Lead"]);
    await applyTagRemovalDiff(db, 555, person(["ISA-Working"]));
    expect(removals).toHaveLength(1);
    expect(removals[0]!.removedIsaTags).toEqual([]);
    expect(removals[0]!.newStoredTags).toEqual(["ISA-WORKING"]);
  });

  it("is a no-op when stored tags equal current tags", async () => {
    const { db, removals } = makeDb(["ISA-Working", "Hot Lead"]);
    await applyTagRemovalDiff(db, 555, person(["ISA-Working", "Hot Lead"]));
    expect(removals).toHaveLength(0);
  });

  it("is a no-op when current tags is a superset (covers race with peopleTagsCreated)", async () => {
    const { db, removals } = makeDb(["ISA-Working"]);
    await applyTagRemovalDiff(
      db,
      555,
      person(["ISA-Working", "ISA-Viewed", "Hot Lead"]),
    );
    expect(removals).toHaveLength(0);
  });

  it("removes multiple ISA tags in a single batch", async () => {
    const { db, removals } = makeDb([
      "ISA-Working",
      "ISA-Viewed",
      "ISA-Recycle",
      "Hot Lead",
    ]);
    await applyTagRemovalDiff(db, 555, person(["Hot Lead"]));
    expect(removals).toHaveLength(1);
    expect(new Set(removals[0]!.removedIsaTags)).toEqual(
      new Set(["ISA-WORKING", "ISA-VIEWED", "ISA-RECYCLE"]),
    );
    expect(removals[0]!.newStoredTags).toEqual(["Hot Lead"]);
  });

  it("never adds tags to the stored baseline (subtractive-only invariant)", async () => {
    const stored = ["ISA-Working"];
    const { db, removals } = makeDb(stored);
    await applyTagRemovalDiff(db, 555, person(["ISA-Working", "ISA-Viewed"]));
    expect(removals).toHaveLength(0);

    const { db: db2, removals: rm2 } = makeDb([
      "ISA-Working",
      "ISA-Viewed",
    ]);
    await applyTagRemovalDiff(db2, 555, person(["ISA-Working"]));
    expect(rm2).toHaveLength(1);
    for (const tag of rm2[0]!.newStoredTags) {
      expect(["ISA-WORKING", "ISA-VIEWED"]).toContain(tag);
    }
    expect(rm2[0]!.newStoredTags).toEqual(["ISA-WORKING"]);
  });

  it("is a no-op when there is no stored baseline yet", async () => {
    const { db, removals } = makeDb([]);
    await applyTagRemovalDiff(db, 555, person(["ISA-Working"]));
    expect(removals).toHaveLength(0);
  });

  it("treats undefined person.tags as the empty set (full clear)", async () => {
    const { db, removals } = makeDb(["ISA-Working", "Hot Lead"]);
    await applyTagRemovalDiff(db, 555, {
      id: 555,
      name: "x",
    } as FubPerson);
    expect(removals).toHaveLength(1);
    expect(new Set(removals[0]!.removedIsaTags)).toEqual(
      new Set(["ISA-WORKING"]),
    );
    expect(removals[0]!.newStoredTags).toEqual([]);
  });
});

describe("Db.applyTagRemovals (D1 batch)", () => {
  it("emits one UPDATE leads + one DELETE per removed ISA tag in a single batch", async () => {
    const calls: Array<{ kind: "prepare" | "batch"; sql?: string; size?: number }> =
      [];
    const env = {
      DB: {
        prepare(sql: string) {
          calls.push({ kind: "prepare", sql });
          return { bind: () => ({}) } as unknown;
        },
        batch(stmts: unknown[]) {
          calls.push({ kind: "batch", size: stmts.length });
          return Promise.resolve([]);
        },
      },
    } as unknown as Env;

    await new Db(env).applyTagRemovals({
      fubPersonId: 555,
      removedIsaTags: ["ISA-WORKING", "ISA-VIEWED"],
      newStoredTags: ["Hot Lead"],
    });

    const sqls = calls
      .filter((c) => c.kind === "prepare")
      .map((c) => c.sql ?? "");
    expect(sqls).toHaveLength(3);
    expect(sqls[0]).toMatch(/^\s*UPDATE leads/);
    expect(sqls[1]).toMatch(/^\s*DELETE FROM tag_events/);
    expect(sqls[2]).toMatch(/^\s*DELETE FROM tag_events/);

    const batchCall = calls.find((c) => c.kind === "batch");
    expect(batchCall?.size).toBe(3);
  });

  it("emits only the UPDATE when no ISA tags are being removed", async () => {
    const sizes: number[] = [];
    const env = {
      DB: {
        prepare() {
          return { bind: () => ({}) } as unknown;
        },
        batch(stmts: unknown[]) {
          sizes.push(stmts.length);
          return Promise.resolve([]);
        },
      },
    } as unknown as Env;

    await new Db(env).applyTagRemovals({
      fubPersonId: 555,
      removedIsaTags: [],
      newStoredTags: ["ISA-WORKING"],
    });

    expect(sizes).toEqual([1]);
  });
});

describe("Db.readStoredTags", () => {
  function makeReadEnv(value: unknown): Env {
    return {
      DB: {
        prepare() {
          return {
            bind() {
              return {
                first(): Promise<unknown> {
                  return Promise.resolve(value);
                },
              };
            },
          };
        },
      },
    } as unknown as Env;
  }

  it("parses a JSON array from tag_state_json", async () => {
    const tags = await new Db(
      makeReadEnv({ tag_state_json: '["ISA-Working","Hot Lead"]' }),
    ).readStoredTags(1);
    expect(tags).toEqual(["ISA-WORKING", "Hot Lead"]);
  });

  it("returns [] when the row is missing", async () => {
    const tags = await new Db(makeReadEnv(null)).readStoredTags(1);
    expect(tags).toEqual([]);
  });

  it("returns [] when tag_state_json is malformed", async () => {
    const tags = await new Db(
      makeReadEnv({ tag_state_json: "not-json{" }),
    ).readStoredTags(1);
    expect(tags).toEqual([]);
  });

  it("returns [] when tag_state_json is a non-array JSON value", async () => {
    const tags = await new Db(
      makeReadEnv({ tag_state_json: '{"not":"array"}' }),
    ).readStoredTags(1);
    expect(tags).toEqual([]);
  });
});

/**
 * The remove-then-readd integration scenario the new `tag_event_log`
 * exists to defend against:
 *
 *   day 1 (T0):  ISA-Working applied via peopleTagsCreated
 *   day 5 (T1):  FUB action plan removes the tag (peopleUpdated /
 *                applyTagRemovalDiff). State table drops it.
 *   day 5 (T2):  FUB action plan re-adds the tag
 *                (peopleTagsCreated / processPersonTagsChange).
 *
 * BEFORE migration 0008 this would push `tag_events.occurred_at` from
 * day 1 to day 5, so a "today only" KPI for day 5 inflated by 1.
 * AFTER migration 0008 the log retains the day-1 row; the dashboard
 * reads MIN(occurred_at) so today's KPI stays at 0 -- the lead's true
 * first application is day 1 and was already counted in that range.
 */
describe("remove-then-readd does not inflate the first-occurrence KPI", () => {
  interface LogRow {
    tag: string;
    fub_person_id: number;
    isa_user_id: number | null;
    occurred_at: string;
    event_id: string | null;
  }

  function makeIntegrationEnv(initial: {
    log: LogRow[];
    storedTags: string[];
  }): {
    env: Env;
    log: LogRow[];
    storedTagsRef: { current: string[] };
  } {
    const log: LogRow[] = [...initial.log];
    const storedTagsRef = { current: [...initial.storedTags] };

    const env = {
      DB: {
        prepare(sql: string) {
          let bound: unknown[] = [];
          const stmt = {
            bind(...params: unknown[]) {
              bound = params;
              return stmt;
            },
            first<T>() {
              if (/^\s*SELECT\s+tag_state_json/i.test(sql)) {
                return Promise.resolve({
                  tag_state_json: JSON.stringify(storedTagsRef.current),
                } as unknown as T);
              }
              if (/SELECT COUNT\(\*\) AS n\s+FROM first_occurrence/i.test(sql)) {
                const m = sql.match(/WHERE tag IN \(([?,\s]+)\)/i);
                const tagCount = m ? m[1]!.split(",").length : 1;
                const tags = new Set(
                  (bound.slice(0, tagCount) as string[]).map(String),
                );
                const from = bound[tagCount] as string;
                const to = bound[tagCount + 1] as string;
                const grouped = new Map<string, LogRow>();
                for (const r of log) {
                  if (!tags.has(r.tag)) continue;
                  const key = `${r.tag}|${r.fub_person_id}`;
                  const cur = grouped.get(key);
                  if (!cur || r.occurred_at < cur.occurred_at)
                    grouped.set(key, r);
                }
                const matched = [...grouped.values()].filter(
                  (r) => r.occurred_at >= from && r.occurred_at < to,
                );
                return Promise.resolve({
                  n: matched.length,
                } as unknown as T);
              }
              return Promise.resolve(null);
            },
            run() {
              if (/INSERT INTO tag_event_log/i.test(sql)) {
                const [tag, pid, isaId, occurredAt, eventId] = bound as [
                  string,
                  number,
                  number | null,
                  string,
                  string | null,
                ];
                if (eventId !== null) {
                  const dup = log.some(
                    (r) =>
                      r.tag === tag &&
                      r.fub_person_id === pid &&
                      r.event_id === eventId,
                  );
                  if (dup) return Promise.resolve({ meta: { changes: 0 } });
                }
                log.push({
                  tag,
                  fub_person_id: pid,
                  isa_user_id: isaId,
                  occurred_at: occurredAt,
                  event_id: eventId,
                });
              }
              return Promise.resolve({ meta: { changes: 0, last_row_id: 0 } });
            },
            all() {
              return Promise.resolve({ results: [] });
            },
          };
          return stmt;
        },
        batch(_stmts: unknown[]) {
          return Promise.resolve([]);
        },
      },
    } as unknown as Env;

    return { env, log, storedTagsRef };
  }

  it("logs both observations but the dashboard still credits the FIRST one", async () => {
    const personId = 555;
    const isaUserId = 10;
    // Day 1: original peopleTagsCreated already in the log.
    const { env, log, storedTagsRef } = makeIntegrationEnv({
      log: [
        {
          tag: "ISA-Working",
          fub_person_id: personId,
          isa_user_id: isaUserId,
          occurred_at: "2026-04-20T08:00:00Z",
          event_id: "evt-day1",
        },
      ],
      storedTags: ["ISA-Working"],
    });

    // Day 5: peopleUpdated removes the tag. State-table delete only.
    const db = new Db(env);
    let removalsCalled = 0;
    db.applyTagRemovals = async ({ newStoredTags }) => {
      removalsCalled++;
      storedTagsRef.current = [...newStoredTags];
    };
    await applyTagRemovalDiff(db, personId, {
      id: personId,
      name: "Test Lead",
      tags: [],
    } as FubPerson);
    expect(removalsCalled).toBe(1);
    expect(storedTagsRef.current).toEqual([]);

    // Day 5: peopleTagsCreated re-applies the tag. Stub the FUB
    // client and the auxiliary Db writes (transfer events, lead
    // upsert, isa upsert) so the test stays focused on the log.
    const integrationDb = new Db(env);
    integrationDb.upsertLeadFromPerson = async () => ({
      previousTags: [],
      previousAssignedUserId: null,
    });
    integrationDb.upsertIsaFromPerson = async () => undefined;
    integrationDb.insertTagEvent = async () => undefined;
    integrationDb.openTransferEvent = async () => 0;

    const fubStub = {
      getPerson: async () =>
        ({
          id: personId,
          name: "Test Lead",
          tags: ["ISA-Working"],
          assignedUserId: isaUserId,
        }) as FubPerson,
    } as unknown as FubClient;

    await processPersonTagsChange(
      env,
      integrationDb,
      fubStub,
      personId,
      "2026-04-25T09:00:00Z",
      "evt-day5",
    );

    // Two log rows now exist for the same (tag, lead) -- one per
    // observation. The whole point of the schema change.
    expect(log).toHaveLength(2);
    expect(log.map((r) => r.event_id).sort()).toEqual(["evt-day1", "evt-day5"]);

    // Day-5-only KPI: should be ZERO. The first observation was on
    // day 1, which is outside this range, so the lead is NOT counted.
    const todayCount = await countFirstOccurrences(
      env,
      "ISA-Working",
      "2026-04-25T00:00:00Z",
      "2026-04-26T00:00:00Z",
    );
    expect(todayCount).toBe(0);

    // Inception-to-now: counted exactly once.
    const totalCount = await countFirstOccurrences(
      env,
      "ISA-Working",
      "2026-04-01T00:00:00Z",
      "2026-05-01T00:00:00Z",
    );
    expect(totalCount).toBe(1);
  });
});

describe("processPersonTagsChange — ISA credit vs reassignment", () => {
  it("credits previous assignee for newly added tags when FUB snapshot shows new assignee", async () => {
    const priorIsa = 500;
    const receivingAgent = 600;
    const personId = 4242;
    const log: Array<{ tag: string; isa_user_id: number | null }> = [];
    let transferIsa: number | null = null;

    const env = {
      MONITOR_WINDOW_MINUTES: "15",
    } as Env;

    const integrationDb = {
      upsertLeadFromPerson: async () => ({
        previousTags: ["ISA-WORKING"],
        previousAssignedUserId: priorIsa,
      }),
      upsertIsaFromPerson: async () => undefined,
      appendTagEventLog: async (args: {
        tag: string;
        isaUserId: number | null;
      }) => {
        log.push({ tag: args.tag, isa_user_id: args.isaUserId });
      },
      insertTagEvent: async (args: {
        tag: string;
        isaUserId: number | null;
      }) => {
        log.push({ tag: `insert:${args.tag}`, isa_user_id: args.isaUserId });
      },
      openTransferEvent: async (args: { isaUserId: number | null }) => {
        transferIsa = args.isaUserId;
        return 1;
      },
    } as unknown as Db;

    const fubStub = {
      getPerson: async () =>
        ({
          id: personId,
          tags: ["ISA-WORKING", "ISA_TRANSFER_SUCCESSFUL"],
          assignedUserId: receivingAgent,
        }) as FubPerson,
    } as FubClient;

    await processPersonTagsChange(
      env,
      integrationDb,
      fubStub,
      personId,
      "2026-04-25T10:00:00Z",
      "evt-transfer",
    );

    const telSucc = log.find((r) => r.tag === "ISA_TRANSFER_SUCCESSFUL");
    expect(telSucc?.isa_user_id).toBe(priorIsa);

    const insertSucc = log.find((r) => r.tag === "insert:ISA_TRANSFER_SUCCESSFUL");
    expect(insertSucc?.isa_user_id).toBe(priorIsa);

    expect(transferIsa).toBe(priorIsa);

    const telWorking = log.find((r) => r.tag === "ISA-WORKING");
    expect(telWorking?.isa_user_id).toBe(receivingAgent);
  });
});
