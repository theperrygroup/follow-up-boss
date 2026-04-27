import { describe, expect, it } from "vitest";
import { applyTagRemovalDiff } from "../src/webhooks/handlers.js";
import { Db } from "../src/services/d1.js";
import type { Env } from "../src/env.js";
import type { FubPerson } from "../src/services/fub.js";
import type { IsaTag } from "@fub-isa/shared/tags";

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
      removedIsaTags: ["ISA-Working"],
      newStoredTags: ["ISA-Viewed", "Hot Lead"],
    });
  });

  it("removes a non-ISA tag without listing it under removedIsaTags", async () => {
    const { db, removals } = makeDb(["ISA-Working", "Hot Lead"]);
    await applyTagRemovalDiff(db, 555, person(["ISA-Working"]));
    expect(removals).toHaveLength(1);
    expect(removals[0]!.removedIsaTags).toEqual([]);
    expect(removals[0]!.newStoredTags).toEqual(["ISA-Working"]);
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
      new Set(["ISA-Working", "ISA-Viewed", "ISA-Recycle"]),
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
      expect(["ISA-Working", "ISA-Viewed"]).toContain(tag);
    }
    expect(rm2[0]!.newStoredTags).toEqual(["ISA-Working"]);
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
      new Set(["ISA-Working"]),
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
      removedIsaTags: ["ISA-Working", "ISA-Viewed"],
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
      newStoredTags: ["ISA-Working"],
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
    expect(tags).toEqual(["ISA-Working", "Hot Lead"]);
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
