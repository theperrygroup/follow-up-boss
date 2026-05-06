import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";

const { paginatePeopleByListId } = vi.hoisted(() => ({
  paginatePeopleByListId: vi.fn(),
}));

vi.mock("../src/services/fub.js", () => ({
  FubClient: class {
    constructor(_env: Env) {}
    paginatePeopleByListId = paginatePeopleByListId;
  },
}));

import { syncSpeedLeadsList } from "../src/cron/syncSpeedLeadsList.js";

describe("syncSpeedLeadsList", () => {
  it("no-ops when SPEED_LEADS_SMART_LIST_ID is unset", async () => {
    paginatePeopleByListId.mockReset();
    const env = {} as Env;
    const r = await syncSpeedLeadsList(env);
    expect(r.ran).toBe(false);
    expect(paginatePeopleByListId).not.toHaveBeenCalled();
  });

  it("deletes and inserts list members when configured", async () => {
    paginatePeopleByListId.mockResolvedValue({
      records: [
        { id: 101, created: "2026-05-04T12:00:00.000Z" },
        { id: 202, created: "2026-05-04T13:00:00.000Z" },
      ],
      pages: 1,
    });

    const ops: { sql: string; binds: unknown[]; via: string }[] = [];
    const env = {
      SPEED_LEADS_SMART_LIST_ID: "277",
      DB: {
        prepare(sql: string) {
          return {
            bind(...binds: unknown[]) {
              const stmt = {
                sql,
                binds,
                run() {
                  ops.push({ sql, binds, via: "run" });
                  return Promise.resolve({});
                },
              };
              return stmt;
            },
          };
        },
        batch(stmts: Array<{ sql: string; binds: unknown[] }>) {
          for (const s of stmts) {
            ops.push({ sql: s.sql, binds: s.binds, via: "batch" });
          }
          return Promise.resolve([]);
        },
      },
    } as unknown as Env;

    const r = await syncSpeedLeadsList(env);
    expect(r.ran).toBe(true);
    expect(r.listId).toBe(277);
    expect(r.memberCount).toBe(2);
    expect(paginatePeopleByListId).toHaveBeenCalledWith(277, "id,created");

    const del = ops.find((o) => /DELETE FROM speed_leads_list_members/i.test(o.sql));
    expect(del?.binds).toEqual([277]);

    const ins = ops.find((o) => /INSERT INTO speed_leads_list_members/i.test(o.sql));
    expect(ins?.binds).toEqual([101, 277, expect.any(Number), 202, 277, expect.any(Number)]);

    const batched = ops.filter((o) => o.via === "batch");
    expect(batched.some((o) => /INSERT INTO leads/i.test(o.sql))).toBe(true);
  });

  it("dedupes duplicate person ids before speed_leads_list_members insert", async () => {
    paginatePeopleByListId.mockResolvedValue({
      records: [
        { id: 101, created: "2026-05-04T12:00:00.000Z" },
        { id: 202, created: "2026-05-04T13:00:00.000Z" },
        { id: 101, created: "2026-05-04T12:00:00.000Z" },
      ],
      pages: 1,
    });

    const ops: { sql: string; binds: unknown[] }[] = [];
    const env = {
      SPEED_LEADS_SMART_LIST_ID: "277",
      DB: {
        prepare(sql: string) {
          return {
            bind(...binds: unknown[]) {
              return {
                run() {
                  ops.push({ sql, binds });
                  return Promise.resolve({});
                },
              };
            },
          };
        },
        batch(stmts: Array<{ sql: string; binds: unknown[] }>) {
          for (const s of stmts) ops.push({ sql: s.sql, binds: s.binds });
          return Promise.resolve([]);
        },
      },
    } as unknown as Env;

    const r = await syncSpeedLeadsList(env);
    expect(r.ran).toBe(true);
    expect(r.memberCount).toBe(2);

    const ins = ops.find((o) => /INSERT INTO speed_leads_list_members/i.test(o.sql));
    expect(ins?.binds).toEqual([101, 277, expect.any(Number), 202, 277, expect.any(Number)]);
  });
});
