/**
 * @file apps/api/test/reconcile.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (reconcile.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { reconcileTagEvents } from "../src/services/reconcile.js";
import * as fubModule from "../src/services/fub.js";
import type { Env } from "../src/env.js";
import type { FubPerson } from "../src/services/fub.js";
import type { ReconcileResult } from "@fub-isa/shared/types";

interface InMemoryD1 {
  tagEvents: Map<string, Map<number, string>>;
  tagEventLog: Set<string>;
  leads: Map<number, { tag_state_json: string }>;
  isas: Set<number>;
}

function logPairKey(tag: string, fubPersonId: number): string {
  return `${tag}\t${fubPersonId}`;
}

/** Reconcile queries FUB with each {@link TAG_QUERY_ALIASES} string; mirror both forms in mocks. */
function fubTagAliases(
  byTag: Record<string, FubPerson[]>,
): Record<string, FubPerson[]> {
  const out: Record<string, FubPerson[]> = { ...byTag };
  const pairs: [string, string][] = [
    ["ISA-Working", "ISA-WORKING"],
    ["ISA-Viewed", "ISA-VIEWED"],
    ["ISA-Recycle", "ISA-RECYCLE"],
  ];
  for (const [legacy, canonical] of pairs) {
    if (byTag[legacy] != null) out[canonical] = byTag[legacy]!;
  }
  return out;
}

function createState(): InMemoryD1 {
  return {
    tagEvents: new Map(),
    tagEventLog: new Set(),
    leads: new Map(),
    isas: new Set(),
  };
}

function tagEventsKey(state: InMemoryD1, tag: string): Map<number, string> {
  let m = state.tagEvents.get(tag);
  if (!m) {
    m = new Map();
    state.tagEvents.set(tag, m);
  }
  return m;
}

function selectAll(
  state: InMemoryD1,
  sql: string,
): { results: unknown[] } {
  if (
    /SELECT\s+tag,\s*fub_person_id,\s*occurred_at\s+FROM\s+tag_events/i.test(
      sql,
    )
  ) {
    const rows: Array<{
      tag: string;
      fub_person_id: number;
      occurred_at: string;
    }> = [];
    for (const [tag, m] of state.tagEvents) {
      for (const [pid, oa] of m.entries()) {
        rows.push({ tag, fub_person_id: pid, occurred_at: oa });
      }
    }
    return { results: rows };
  }
  if (
    /SELECT\s+tag,\s*fub_person_id\s+FROM\s+tag_event_log/i.test(sql) &&
    /WHERE\s+tag\s+IN/i.test(sql)
  ) {
    const rows: Array<{ tag: string; fub_person_id: number }> = [];
    for (const k of state.tagEventLog) {
      const [tag, p] = k.split("\t");
      rows.push({ tag, fub_person_id: parseInt(p, 10) });
    }
    return { results: rows };
  }
  if (
    /^SELECT\s+fub_person_id,\s*tag_state_json\s+FROM\s+leads/i.test(sql)
  ) {
    const rows: Array<{
      fub_person_id: number;
      tag_state_json: string | null;
    }> = [];
    for (const [pid, row] of state.leads) {
      rows.push({ fub_person_id: pid, tag_state_json: row.tag_state_json });
    }
    return { results: rows };
  }
  if (/^SELECT\s+fub_user_id\s+FROM\s+isas/i.test(sql)) {
    const rows: Array<{ fub_user_id: number }> = [];
    for (const id of state.isas) rows.push({ fub_user_id: id });
    return { results: rows };
  }
  return { results: [] };
}

function makePreparedStatement(state: InMemoryD1, sql: string): unknown {
  const trimmed = sql.trim();
  let bound: unknown[] = [];
  const stmt = {
    bind(...params: unknown[]) {
      bound = params;
      return stmt;
    },
    first(): Promise<unknown> {
      return Promise.resolve(null);
    },
    all(): Promise<{ results: unknown[] }> {
      return Promise.resolve(selectAll(state, trimmed));
    },
    run() {
      applyMutation(state, trimmed, bound);
      return Promise.resolve({ meta: { changes: 1, last_row_id: 0 } });
    },
  };
  return stmt;
}

function applyMutation(
  state: InMemoryD1,
  sql: string,
  params: unknown[],
): void {
  if (/^INSERT\s+INTO\s+isas\b/i.test(sql)) {
    const id = params[0] as number;
    state.isas.add(id);
    return;
  }
  if (/^INSERT\s+INTO\s+leads\b/i.test(sql)) {
    const personId = params[0] as number;
    const tagsJson = params[7] as string;
    const existing = state.leads.get(personId);
    if (!existing) {
      state.leads.set(personId, { tag_state_json: tagsJson });
    } else if (
      !existing.tag_state_json ||
      existing.tag_state_json === "[]" ||
      existing.tag_state_json === ""
    ) {
      existing.tag_state_json = tagsJson;
    }
    return;
  }
  if (/^INSERT\s+INTO\s+tag_events\b/i.test(sql)) {
    const tag = params[0] as string;
    const personId = params[1] as number;
    const occurredAt = params[3] as string;
    const m = tagEventsKey(state, tag);
    if (!m.has(personId)) m.set(personId, occurredAt);
    return;
  }
  if (/^INSERT\s+INTO\s+tag_event_log\b/i.test(sql)) {
    const tag = params[0] as string;
    const personId = params[1] as number;
    state.tagEventLog.add(logPairKey(tag, personId));
    return;
  }
  if (/^UPDATE\s+leads\b/i.test(sql) && /fub_person_id\s*=\s*\?/i.test(sql)) {
    const tagState = params[0] as string;
    const fubPersonId = params[1] as number;
    state.leads.set(fubPersonId, { tag_state_json: tagState });
    return;
  }
  if (/^DELETE\s+FROM\s+tag_events\b/i.test(sql)) {
    const tag = params[0] as string;
    const personIds = params.slice(1) as number[];
    const m = state.tagEvents.get(tag);
    if (!m) return;
    for (const pid of personIds) m.delete(pid);
    if (m.size === 0) state.tagEvents.delete(tag);
    return;
  }
}

function makeEnv(state: InMemoryD1): Env {
  return {
    DB: {
      prepare(sql: string) {
        return makePreparedStatement(state, sql);
      },
      batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        return Promise.all(stmts.map((s) => s.run()));
      },
    },
    FUB_BASE_URL: "https://api.followupboss.test/v1",
    FUB_X_SYSTEM: "TestSystem",
    FOLLOW_UP_BOSS_API_KEY: "test-key",
    FOLLOW_UP_BOSS_X_SYSTEM_KEY: "test-system-key",
  } as unknown as Env;
}

function person(opts: {
  id: number;
  tags: string[];
  assignedUserId?: number;
  assignedTo?: string;
  lastActivity?: string;
}): FubPerson {
  return {
    id: opts.id,
    name: `Person ${opts.id}`,
    tags: opts.tags,
    assignedUserId: opts.assignedUserId ?? 99,
    assignedTo: opts.assignedTo ?? "Test ISA",
    lastActivity: opts.lastActivity ?? "2026-01-15T12:00:00.000Z",
  };
}

function mockPaginate(byTag: Record<string, FubPerson[]>): void {
  vi.spyOn(fubModule.FubClient.prototype, "paginatePeopleByTag").mockImplementation(
    function (this: unknown, tag: string) {
      const records = byTag[tag] ?? [];
      return Promise.resolve({ records, pages: records.length === 0 ? 1 : 1 });
    },
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("reconcileTagEvents -- insert missing rows", () => {
  it("inserts a tag_events row for every (tag, person) FUB reports that D1 lacks", async () => {
    const state = createState();
    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [person({ id: 1001, tags: ["ISA-Working"] })],
        "ISA-Viewed": [
          person({ id: 1001, tags: ["ISA-Working", "ISA-Viewed"] }),
          person({ id: 1002, tags: ["ISA-Viewed"] }),
        ],
      }),
    );

    const result = await reconcileTagEvents(env);

    expect(result.tagEventsInserted).toBe(3);
    expect(result.tagEventsAlreadyPresent).toBe(0);
    expect(result.tagEventsGhostsDeleted).toBe(0);
    expect(result.tagEventLogAppended).toBe(3);
    expect(result.leadsTagStateGhostsRepaired).toBe(0);
    expect(state.tagEvents.get("ISA-WORKING")?.has(1001)).toBe(true);
    expect(state.tagEvents.get("ISA-VIEWED")?.has(1001)).toBe(true);
    expect(state.tagEvents.get("ISA-VIEWED")?.has(1002)).toBe(true);
  });

  it("seeds leads.tag_state_json for newly-inserted leads", async () => {
    const state = createState();
    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [
          person({ id: 1001, tags: ["ISA-Working", "Hot Lead"] }),
        ],
      }),
    );

    const result = await reconcileTagEvents(env);

    expect(result.leadsInserted).toBe(1);
    expect(result.tagEventLogAppended).toBe(1);
    expect(result.leadsTagStateGhostsRepaired).toBe(0);
    expect(state.leads.get(1001)?.tag_state_json).toBe(
      JSON.stringify(["ISA-Working", "Hot Lead"]),
    );
  });

  it("inserts a fresh ISA when a new assignedUserId appears", async () => {
    const state = createState();
    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [
          person({ id: 1001, tags: ["ISA-Working"], assignedUserId: 42 }),
        ],
      }),
    );

    const result = await reconcileTagEvents(env);
    expect(result.isasUpserted).toBe(1);
    expect(state.isas.has(42)).toBe(true);
  });
});

describe("reconcileTagEvents -- ghost deletion", () => {
  it("deletes (tag, person) pairs that D1 has but FUB no longer reports", async () => {
    const state = createState();
    tagEventsKey(state, "ISA-WORKING").set(2001, "2025-12-01T00:00:00.000Z");
    tagEventsKey(state, "ISA-WORKING").set(2002, "2025-12-02T00:00:00.000Z");
    state.leads.set(2001, { tag_state_json: '["ISA-Working"]' });
    state.leads.set(2002, { tag_state_json: '["ISA-Working"]' });

    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [person({ id: 2001, tags: ["ISA-Working"] })],
      }),
    );

    const result = await reconcileTagEvents(env);

    expect(result.tagEventsGhostsDeleted).toBe(1);
    expect(result.leadsTagStateGhostsRepaired).toBe(1);
    expect(result.ghostsByTag["ISA-WORKING"]).toEqual([2002]);
    expect(state.tagEvents.get("ISA-WORKING")?.has(2001)).toBe(true);
    expect(state.tagEvents.get("ISA-WORKING")?.has(2002)).toBe(false);
  });

  it("leaves untouched any tag rows whose tag is not part of the ISA tag set", async () => {
    const state = createState();
    tagEventsKey(state, "Some-Other-Tag").set(3001, "2025-01-01T00:00:00.000Z");
    state.leads.set(3001, { tag_state_json: '["Some-Other-Tag"]' });
    const env = makeEnv(state);
    mockPaginate({});

    const result = await reconcileTagEvents(env);

    expect(result.tagEventsGhostsDeleted).toBe(0);
    expect(result.tagEventLogAppended).toBe(0);
    expect(state.tagEvents.get("Some-Other-Tag")?.has(3001)).toBe(true);
  });
});

describe("reconcileTagEvents -- tag_event_log backfill", () => {
  it("appends tag_event_log when tag_events exists but the log row is missing", async () => {
    const state = createState();
    tagEventsKey(state, "ISA-WORKING").set(7001, "2025-08-01T00:00:00.000Z");
    state.leads.set(7001, { tag_state_json: '["ISA-Working"]' });
    state.isas.add(99);
    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [person({ id: 7001, tags: ["ISA-Working"] })],
      }),
    );
    const result = await reconcileTagEvents(env);
    expect(result.tagEventsInserted).toBe(0);
    expect(result.tagEventsAlreadyPresent).toBe(1);
    expect(result.tagEventLogAppended).toBe(1);
    expect(state.tagEventLog.has(logPairKey("ISA-WORKING", 7001))).toBe(true);
  });
});

describe("reconcileTagEvents -- no-op when in sync", () => {
  it("reports zero inserts and zero ghosts when D1 already mirrors FUB", async () => {
    const state = createState();
    tagEventsKey(state, "ISA-WORKING").set(4001, "2025-09-01T00:00:00.000Z");
    state.tagEventLog.add(logPairKey("ISA-WORKING", 4001));
    state.leads.set(4001, { tag_state_json: '["ISA-Working"]' });
    state.isas.add(99);

    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [person({ id: 4001, tags: ["ISA-Working"] })],
      }),
    );

    const result = await reconcileTagEvents(env);

    expect(result.tagEventsInserted).toBe(0);
    expect(result.tagEventsGhostsDeleted).toBe(0);
    expect(result.tagEventsAlreadyPresent).toBe(1);
    expect(result.tagEventLogAppended).toBe(0);
    expect(result.isasUpserted).toBe(0);
    expect(result.leadsInserted).toBe(0);
    expect(result.leadsTagStatePreserved).toBe(1);
  });
});

describe("reconcileTagEvents -- idempotency", () => {
  it("a second back-to-back run is a complete no-op", async () => {
    const state = createState();
    const env = makeEnv(state);
    const peopleByTag = fubTagAliases({
      "ISA-Working": [
        person({ id: 5001, tags: ["ISA-Working"] }),
        person({ id: 5002, tags: ["ISA-Working", "ISA-Viewed"] }),
      ],
      "ISA-Viewed": [
        person({ id: 5002, tags: ["ISA-Working", "ISA-Viewed"] }),
      ],
    });
    mockPaginate(peopleByTag);

    const first = await reconcileTagEvents(env);
    expect(first.tagEventsInserted).toBe(3);
    expect(first.tagEventLogAppended).toBe(3);

    mockPaginate(peopleByTag);
    const second = await reconcileTagEvents(env);

    expect(second.tagEventsInserted).toBe(0);
    expect(second.tagEventsGhostsDeleted).toBe(0);
    expect(second.tagEventsAlreadyPresent).toBe(3);
    expect(second.tagEventLogAppended).toBe(0);
    expect(second.leadsInserted).toBe(0);
    expect(second.leadsTagStatePreserved).toBeGreaterThanOrEqual(1);
    expect(second.isasUpserted).toBe(0);
  });
});

describe("reconcileTagEvents -- proxy histogram", () => {
  it("counts which proxy provided occurred_at for each new row", async () => {
    const state = createState();
    const env = makeEnv(state);
    mockPaginate(
      fubTagAliases({
        "ISA-Working": [
          person({
            id: 6001,
            tags: ["ISA-Working"],
            lastActivity: "2026-02-01T00:00:00.000Z",
          }),
          {
            id: 6002,
            name: "no-lastActivity",
            tags: ["ISA-Working"],
            assignedUserId: 99,
            assignedTo: "x",
            updated: "2026-01-01T00:00:00.000Z",
          } as FubPerson,
          {
            id: 6003,
            name: "no-lastActivity-no-updated",
            tags: ["ISA-Working"],
            assignedUserId: 99,
            assignedTo: "x",
            created: "2025-12-01T00:00:00.000Z",
          } as FubPerson,
        ],
      }),
    );

    const result: ReconcileResult = await reconcileTagEvents(env);

    expect(result.tagEventLogAppended).toBe(3);
    expect(result.leadsTagStateGhostsRepaired).toBe(0);
    expect(result.proxyHistogram.lastActivity).toBe(1);
    expect(result.proxyHistogram.updated).toBe(1);
    expect(result.proxyHistogram.created).toBe(1);
    expect(result.proxyHistogram.now).toBe(0);
  });
});
