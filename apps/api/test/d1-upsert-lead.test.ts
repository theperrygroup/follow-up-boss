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
});
