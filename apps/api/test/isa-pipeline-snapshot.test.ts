/**
 * @file apps/api/test/isa-pipeline-snapshot.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (isa-pipeline-snapshot.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { ISA_TAGS } from "@fub-isa/shared/tags";
import { computeIsaPipelineSnapshot } from "../src/services/isa-pipeline-snapshot.js";
import type { Env } from "../src/env.js";

interface LeadFixture {
  fub_person_id: number;
  last_seen_assigned_user_id: number | null;
  tag_state_json: string;
}

interface IsaFixture {
  fub_user_id: number;
  name: string | null;
}

function makeEnv(leads: LeadFixture[], isas: IsaFixture[]): Env {
  return {
    DB: {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...params: unknown[]) {
            bound = params;
            return stmt;
          },
          all() {
            if (/FROM leads/i.test(sql)) {
              return Promise.resolve({ results: [...leads] });
            }
            if (/FROM isas/i.test(sql) && /fub_user_id IN/i.test(sql)) {
              const ids = new Set(bound as number[]);
              const results = isas.filter((i) => ids.has(i.fub_user_id));
              return Promise.resolve({ results });
            }
            return Promise.resolve({ results: [] });
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

describe("computeIsaPipelineSnapshot", () => {
  it("returns empty rows when no qualifying leads", async () => {
    const env = makeEnv([], []);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.source).toBe("d1_leads");
    expect(out.rows).toEqual([]);
    expect(out.totals.total_distinct_isa_leads).toBe(0);
    for (const t of ISA_TAGS) {
      expect(out.totals.counts_by_tag[t]).toBe(0);
    }
    expect(out.tag_order).toEqual(ISA_TAGS);
  });

  it("counts multi-tag lead in multiple tag columns and once in distinct total", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 101,
        last_seen_assigned_user_id: 7,
        tag_state_json: JSON.stringify(["ISA-WORKING", "ISA-VIEWED"]),
      },
    ];
    const env = makeEnv(leads, [{ fub_user_id: 7, name: "Agent Seven" }]);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows).toHaveLength(1);
    const r = out.rows[0]!;
    expect(r.assigned_user_id).toBe(7);
    expect(r.assignee_name).toBe("Agent Seven");
    expect(r.counts_by_tag["ISA-WORKING"]).toBe(1);
    expect(r.counts_by_tag["ISA-VIEWED"]).toBe(1);
    expect(r.counts_by_tag["ISA-RECYCLE"]).toBe(0);
    expect(r.total_distinct_isa_leads).toBe(1);
    expect(out.totals.total_distinct_isa_leads).toBe(1);
    expect(out.totals.counts_by_tag["ISA-WORKING"]).toBe(1);
    expect(out.totals.counts_by_tag["ISA-VIEWED"]).toBe(1);
  });

  it("normalizes ISA-Working alias to ISA-WORKING", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 202,
        last_seen_assigned_user_id: 1,
        tag_state_json: JSON.stringify(["ISA-Working"]),
      },
    ];
    const env = makeEnv(leads, [{ fub_user_id: 1, name: "A" }]);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows[0]!.counts_by_tag["ISA-WORKING"]).toBe(1);
  });

  it("buckets null assignee as Unassigned", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 303,
        last_seen_assigned_user_id: null,
        tag_state_json: JSON.stringify(["ISA-RECYCLE"]),
      },
    ];
    const env = makeEnv(leads, []);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.assigned_user_id).toBeNull();
    expect(out.rows[0]!.assignee_name).toBe("Unassigned");
    expect(out.rows[0]!.counts_by_tag["ISA-RECYCLE"]).toBe(1);
  });

  it("skips rows with only non-ISA tags", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 404,
        last_seen_assigned_user_id: 1,
        tag_state_json: JSON.stringify(["Some Other Tag"]),
      },
    ];
    const env = makeEnv(leads, []);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows).toHaveLength(0);
  });

  it("chunks isas IN lookup to stay within D1 max bound parameters (100)", async () => {
    const n = 450;
    const leads: LeadFixture[] = [];
    const isas: IsaFixture[] = [];
    for (let id = 1; id <= n; id++) {
      leads.push({
        fub_person_id: id,
        last_seen_assigned_user_id: id,
        tag_state_json: JSON.stringify(["ISA-WORKING"]),
      });
      isas.push({ fub_user_id: id, name: `Agent ${id}` });
    }

    let isasPrepareCalls = 0;
    const bindLengths: number[] = [];

    const env = {
      DB: {
        prepare(sql: string) {
          let bound: unknown[] = [];
          const stmt = {
            bind(...params: unknown[]) {
              bound = params;
              return stmt;
            },
            all() {
              if (/FROM leads/i.test(sql)) {
                return Promise.resolve({ results: [...leads] });
              }
              if (/FROM isas/i.test(sql) && /fub_user_id IN/i.test(sql)) {
                isasPrepareCalls++;
                bindLengths.push(bound.length);
                expect(bound.length).toBeLessThanOrEqual(100);
                const ids = new Set(bound as number[]);
                const results = isas.filter((i) => ids.has(i.fub_user_id));
                return Promise.resolve({ results });
              }
              return Promise.resolve({ results: [] });
            },
          };
          return stmt;
        },
      },
    } as unknown as Env;

    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows.length).toBe(n);
    expect(isasPrepareCalls).toBe(5);
    expect(bindLengths.sort((a, b) => a - b)).toEqual([50, 100, 100, 100, 100]);
    expect(out.rows.find((r) => r.assigned_user_id === 450)?.assignee_name).toBe(
      "Agent 450",
    );
  });

  it("sums totals across two assignees", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 1,
        last_seen_assigned_user_id: 10,
        tag_state_json: JSON.stringify(["ISA_TRANSFER_SUCCESSFUL"]),
      },
      {
        fub_person_id: 2,
        last_seen_assigned_user_id: 20,
        tag_state_json: JSON.stringify(["ISA_TRANSFER_SUCCESSFUL"]),
      },
    ];
    const env = makeEnv(leads, [
      { fub_user_id: 10, name: "Ten" },
      { fub_user_id: 20, name: "Twenty" },
    ]);
    const out = await computeIsaPipelineSnapshot(env);
    expect(out.rows).toHaveLength(2);
    expect(out.totals.total_distinct_isa_leads).toBe(2);
    expect(out.totals.counts_by_tag["ISA_TRANSFER_SUCCESSFUL"]).toBe(2);
  });

  it("filters rows and totals to selected assignee fub_user_ids", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 1,
        last_seen_assigned_user_id: 10,
        tag_state_json: JSON.stringify(["ISA-WORKING"]),
      },
      {
        fub_person_id: 2,
        last_seen_assigned_user_id: 20,
        tag_state_json: JSON.stringify(["ISA-WORKING"]),
      },
    ];
    const env = makeEnv(leads, [
      { fub_user_id: 10, name: "Ten" },
      { fub_user_id: 20, name: "Twenty" },
    ]);
    const out = await computeIsaPipelineSnapshot(env, { isaIds: [20] });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.assigned_user_id).toBe(20);
    expect(out.totals.total_distinct_isa_leads).toBe(1);
    expect(out.totals.counts_by_tag["ISA-WORKING"]).toBe(1);
  });

  it("returns empty rows and zero totals when isaIds filter matches no assignee", async () => {
    const leads: LeadFixture[] = [
      {
        fub_person_id: 1,
        last_seen_assigned_user_id: 10,
        tag_state_json: JSON.stringify(["ISA-WORKING"]),
      },
    ];
    const env = makeEnv(leads, [{ fub_user_id: 10, name: "Ten" }]);
    const out = await computeIsaPipelineSnapshot(env, { isaIds: [999] });
    expect(out.rows).toHaveLength(0);
    expect(out.totals.total_distinct_isa_leads).toBe(0);
    expect(out.totals.counts_by_tag["ISA-WORKING"]).toBe(0);
  });
});
