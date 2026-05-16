/**
 * @file apps/api/test/agent-pace.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (agent-pace.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  computeAgentAcceptanceRates,
  computeAgentPace,
} from "../src/services/agent-pace.js";
import type { Env } from "../src/env.js";

interface TransferEvent {
  fub_person_id: number;
  isa_user_id: number;
  transferred_at: string;
  agent_assigned_at?: string | null;
  status: "monitoring" | "resolved" | "stale";
  transferred_to_agent_id: number | null;
}

interface IsaRow {
  fub_user_id: number;
  active: 0 | 1;
}

function makeEnv(opts: {
  transferEvents: TransferEvent[];
  appTz?: string;
  isas?: IsaRow[];
}): Env {
  const seenIds = new Set(
    opts.transferEvents.map((e) => e.isa_user_id),
  );
  const isas: IsaRow[] =
    opts.isas ??
    [...seenIds].map((id) => ({ fub_user_id: id, active: 1 as const }));
  const rosterIsaIds = new Set(isas.map((i) => i.fub_user_id));
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );
  return {
    APP_TZ: opts.appTz ?? "UTC",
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

            if (/COALESCE\(te\.agent_assigned_at, te\.transferred_at\)/i.test(sql)) {
              const [from, to, ...isaIds] = bound as [string, string, ...number[]];
              const requiresRosterJoinTe =
                /INNER JOIN isas src\s+ON src\.fub_user_id = te\.isa_user_id/i.test(sql);
              const requiresActiveTe =
                requiresRosterJoinTe && /src\.active = 1/i.test(sql);
              const allowedTeIds = requiresActiveTe ? activeIsaIds : rosterIsaIds;
              const filtered = opts.transferEvents.filter((e) => {
                if (e.transferred_to_agent_id == null) return false;
                if (e.transferred_at < from || e.transferred_at >= to) {
                  return false;
                }
                if (
                  requiresRosterJoinTe &&
                  !allowedTeIds.has(e.isa_user_id)
                ) {
                  return false;
                }
                if (isaIds.length > 0 && !isaIds.includes(e.isa_user_id)) {
                  return false;
                }
                return true;
              });
              return Promise.resolve({
                results: filtered.map((e) => ({
                  agent_user_id: e.transferred_to_agent_id,
                  occurred_at: e.agent_assigned_at ?? e.transferred_at,
                })),
              });
            }

            if (/SUM\(CASE WHEN te\.status = 'resolved'/i.test(sql)) {
              const [from, to, ...isaIds] = bound as [string, string, ...number[]];
              const requiresRosterJoinTe =
                /INNER JOIN isas src\s+ON src\.fub_user_id = te\.isa_user_id/i.test(sql);
              const requiresActiveTe =
                requiresRosterJoinTe && /src\.active = 1/i.test(sql);
              const allowedTeIds = requiresActiveTe ? activeIsaIds : rosterIsaIds;
              const filtered = opts.transferEvents.filter((e) => {
                if (e.transferred_to_agent_id == null) return false;
                if (e.transferred_at < from || e.transferred_at >= to) {
                  return false;
                }
                if (
                  requiresRosterJoinTe &&
                  !allowedTeIds.has(e.isa_user_id)
                ) {
                  return false;
                }
                if (isaIds.length > 0 && !isaIds.includes(e.isa_user_id)) {
                  return false;
                }
                return true;
              });
              const byAgent = new Map<number, { accepted: number; total: number }>();
              for (const e of filtered) {
                const agentId = e.transferred_to_agent_id as number;
                const row = byAgent.get(agentId) ?? { accepted: 0, total: 0 };
                row.total += 1;
                if (e.status === "resolved") row.accepted += 1;
                byAgent.set(agentId, row);
              }
              return Promise.resolve({
                results: [...byAgent.entries()].map(([agent_user_id, row]) => ({
                  agent_user_id,
                  accepted: row.accepted,
                  total: row.total,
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

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-21T00:00:00Z";

describe("agent pace filters", () => {
  it("computeAgentPace respects isaIds filter", async () => {
    const env = makeEnv({
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-20T10:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 11,
          transferred_at: "2026-04-20T11:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });

    const unfiltered = await computeAgentPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
    });
    const filtered = await computeAgentPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
      isaIds: [10],
    });

    expect(unfiltered.rows).toHaveLength(1);
    expect(filtered.rows).toHaveLength(1);
    expect(unfiltered.rows[0]!.sparkline[0]).toBe(2);
    expect(filtered.rows[0]!.sparkline[0]).toBe(1);
  });

  it("computeAgentAcceptanceRates respects isaIds filter", async () => {
    const env = makeEnv({
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-20T10:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 10,
          transferred_at: "2026-04-20T11:00:00Z",
          status: "monitoring",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 3,
          isa_user_id: 11,
          transferred_at: "2026-04-20T12:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });

    const all = await computeAgentAcceptanceRates(env, FROM, TO);
    const onlyIsa10 = await computeAgentAcceptanceRates(env, FROM, TO, [10]);

    expect(all.get(100)).toBeCloseTo(2 / 3, 5);
    expect(onlyIsa10.get(100)).toBeCloseTo(1 / 2, 5);
  });

  /**
   * Source ISA rows join `isas` without an active flag gate so TE-backed pace
   * matches transfer attribution.
   */
  it("includes events whose source ISA is inactive on the roster", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, active: 1 },
        { fub_user_id: 11, active: 0 },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-20T10:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 11,
          transferred_at: "2026-04-20T11:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });
    const pace = await computeAgentPace(env, {
      fromIso: FROM,
      toIso: TO,
      granularity: "day",
    });
    expect(pace.rows).toHaveLength(1);
    expect(pace.rows[0]!.sparkline[0]).toBe(2);
  });
});
