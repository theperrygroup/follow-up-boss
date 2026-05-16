/**
 * @file apps/api/test/d1-upsert-lead.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (d1-upsert-lead.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { Db } from "../src/services/d1.js";
import type { Env } from "../src/env.js";
import type { FubPerson } from "../src/services/fub.js";

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

interface FakeEnv {
  env: Env;
  queries: CapturedQuery[];
}

function makeFakeEnv(opts: {
  selectFirst?: (sql: string, params: unknown[]) => unknown | null;
  /** When set, {@link Db} hour-bucket helpers see a stable tz (e.g. hourly_stats tests). */
  appTz?: string;
} = {}): FakeEnv {
  const queries: CapturedQuery[] = [];

  const stmt = (sql: string) => {
    let bound: unknown[] = [];
    const captureAndReturn = <T>(value: T): Promise<T> => {
      queries.push({ sql, params: bound });
      return Promise.resolve(value);
    };
    return {
      bind(...args: unknown[]) {
        bound = args;
        return {
          first<T = unknown>(): Promise<T | null> {
            const v =
              opts.selectFirst && /^\s*SELECT/i.test(sql)
                ? (opts.selectFirst(sql, bound) as T | null)
                : null;
            return captureAndReturn<T | null>(v);
          },
          run() {
            return captureAndReturn({
              meta: { changes: 1, last_row_id: 0 },
            });
          },
          all<T = unknown>() {
            return captureAndReturn({ results: [] as T[] });
          },
        };
      },
    };
  };

  const env = {
    DB: { prepare: (sql: string) => stmt(sql) },
    ...(opts.appTz != null ? { APP_TZ: opts.appTz } : {}),
  } as unknown as Env;

  return { env, queries };
}

const samplePerson: FubPerson = {
  id: 1234,
  name: "Test Lead",
  phones: [{ value: "555-0100" }],
  emails: [{ value: "lead@example.com" }],
  source: "Web",
  sourceId: 7,
  sourceUrl: "https://example.com/lead/1234",
  assignedUserId: 99,
  assignedTo: "ISA Person",
  tags: ["ISA-Viewed", "Hot Lead"],
};

describe("Db.upsertLeadProfile (no tag_state_json clobber)", () => {
  it("emits exactly one INSERT and no SELECT", async () => {
    const { env, queries } = makeFakeEnv();
    await new Db(env).upsertLeadProfile(samplePerson);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toMatch(/^\s*INSERT INTO leads/);
  });

  it("does not include tag_state_json in the conflict UPDATE clause", async () => {
    const { env, queries } = makeFakeEnv();
    await new Db(env).upsertLeadProfile(samplePerson);
    const sql = queries[0]!.sql;
    const updateClause = sql.split("DO UPDATE SET")[1] ?? "";
    expect(updateClause).not.toMatch(/tag_state_json/);
  });

  it("seeds new rows with the literal '[]' tag list (not a bound param)", async () => {
    const { env, queries } = makeFakeEnv();
    await new Db(env).upsertLeadProfile(samplePerson);
    const { sql, params } = queries[0]!;
    expect(sql).toMatch(/'\[\]'/);
    expect(params).not.toContain(JSON.stringify(samplePerson.tags));
  });

  it("still binds profile fields (id, phone, email, source, assignment)", async () => {
    const { env, queries } = makeFakeEnv();
    await new Db(env).upsertLeadProfile(samplePerson);
    const { params } = queries[0]!;
    expect(params).toContain(samplePerson.id);
    expect(params).toContain(samplePerson.phones?.[0]?.value);
    expect(params).toContain(samplePerson.emails?.[0]?.value);
    expect(params).toContain(samplePerson.source);
    expect(params).toContain(samplePerson.assignedUserId);
  });

  it("writes created_at on insert with COALESCE on conflict", async () => {
    const { env, queries } = makeFakeEnv();
    await new Db(env).upsertLeadProfile(samplePerson);
    const { sql, params } = queries[0]!;
    expect(sql).toMatch(/created_at/);
    expect(sql).toMatch(/COALESCE\(leads\.created_at/);
    expect(sql).toMatch(/fub_created_at/);
    expect(sql).toMatch(/COALESCE\(leads\.fub_created_at/);
    expect(params).toHaveLength(9);
    expect(typeof params[7]).toBe("number");
    expect(params[8]).toBeNull();
  });
});

describe("Db.upsertLeadFromPerson (tag-aware path, regression guard)", () => {
  it("reads previous tag_state_json and DOES rewrite it on conflict", async () => {
    const { env, queries } = makeFakeEnv({
      selectFirst: () => ({
        tag_state_json: JSON.stringify(["ISA-Viewed"]),
        last_seen_assigned_user_id: null,
      }),
    });
    const { previousTags, previousAssignedUserId } =
      await new Db(env).upsertLeadFromPerson(samplePerson);
    expect(previousTags).toEqual(["ISA-VIEWED"]);
    expect(previousAssignedUserId).toBeNull();

    expect(queries).toHaveLength(2);
    expect(queries[0]!.sql).toMatch(/^\s*SELECT tag_state_json/);
    const insertSql = queries[1]!.sql;
    const updateClause = insertSql.split("DO UPDATE SET")[1] ?? "";
    expect(updateClause).toMatch(/tag_state_json\s*=\s*excluded\.tag_state_json/);
    expect(queries[1]!.params).toContain(
      JSON.stringify(["ISA-VIEWED", "Hot Lead"]),
    );
  });

  it("returns previousAssignedUserId from last_seen_assigned_user_id before overwrite", async () => {
    const priorAssignee = 500;
    const { env } = makeFakeEnv({
      selectFirst: () => ({
        tag_state_json: JSON.stringify(["ISA-VIEWED"]),
        last_seen_assigned_user_id: priorAssignee,
      }),
    });
    const { previousAssignedUserId } = await new Db(env).upsertLeadFromPerson(
      samplePerson,
    );
    expect(previousAssignedUserId).toBe(priorAssignee);
  });

  it("includes created_at bind on tag-aware upsert insert", async () => {
    const { env, queries } = makeFakeEnv({
      selectFirst: () => ({
        tag_state_json: JSON.stringify(["ISA-Viewed"]),
        last_seen_assigned_user_id: null,
      }),
    });
    await new Db(env).upsertLeadFromPerson(samplePerson);
    const insert = queries.find((q) => /^\s*INSERT INTO leads/i.test(q.sql));
    expect(insert?.sql).toMatch(/created_at/);
    expect(insert?.sql).toMatch(/COALESCE\(leads\.created_at/);
    expect(insert?.sql).toMatch(/fub_created_at/);
    expect(insert?.params).toHaveLength(10);
    expect(typeof insert?.params?.[8]).toBe("number");
    expect(insert?.params?.[9]).toBeNull();
  });
});

describe("Db hourly_stats rollup helpers", () => {
  it("incrementHourlyStatsFromOutboundCall binds bucket, isa, conversations, talk", async () => {
    const { env, queries } = makeFakeEnv({ appTz: "America/Denver" });
    await new Db(env).incrementHourlyStatsFromOutboundCall({
      calledAtIso: "2026-05-03T15:30:00.000Z",
      isaUserId: 42,
      durationSeconds: 90,
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toMatch(/INSERT INTO hourly_stats/);
    const [, isaId, conv, talk] = queries[0]!.params;
    expect(typeof queries[0]!.params[0]).toBe("string");
    expect(isaId).toBe(42);
    expect(conv).toBe(1);
    expect(talk).toBe(90);
  });

  it("incrementHourlyStatsFromOutboundCall uses zero conversations when duration < 60s", async () => {
    const { env, queries } = makeFakeEnv({ appTz: "America/Denver" });
    await new Db(env).incrementHourlyStatsFromOutboundCall({
      calledAtIso: "2026-05-03T15:30:00.000Z",
      isaUserId: 1,
      durationSeconds: 45,
    });
    expect(queries[0]!.params[2]).toBe(0);
    expect(queries[0]!.params[3]).toBe(45);
  });

  it("incrementHourlyStatsTransfer binds bucket and isa only", async () => {
    const { env, queries } = makeFakeEnv({ appTz: "America/Denver" });
    await new Db(env).incrementHourlyStatsTransfer({
      transferredAtIso: "2026-05-03T16:00:00.000Z",
      isaUserId: 99,
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toMatch(/INSERT INTO hourly_stats/);
    expect(queries[0]!.sql).toMatch(/VALUES \(\?, \?, 0, 0, 1, 0\)/);
    expect(queries[0]!.params).toHaveLength(2);
    expect(queries[0]!.params[1]).toBe(99);
  });
});
