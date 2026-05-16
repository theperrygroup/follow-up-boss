/**
 * @file apps/api/test/receiving-agent-leaderboard.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (receiving-agent-leaderboard.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  computeReceivingAgentLeaderboard,
  receivingAgentDisplaySlots,
  RECEIVING_AGENT_TOP_PCT,
} from "../src/services/receiving-agent-leaderboard.js";
import type { Env } from "../src/env.js";

describe("receivingAgentDisplaySlots", () => {
  it("returns 0 when no agents", () => {
    expect(receivingAgentDisplaySlots(0)).toBe(0);
  });
  it("returns min(N, 15, max(5, ceil(N * 0.10)))", () => {
    expect(receivingAgentDisplaySlots(1)).toBe(1);
    expect(receivingAgentDisplaySlots(4)).toBe(4);
    expect(receivingAgentDisplaySlots(9)).toBe(5);
    expect(receivingAgentDisplaySlots(15)).toBe(5);
    expect(receivingAgentDisplaySlots(100)).toBe(10);
  });
  it("pct constant is 10%", () => {
    expect(RECEIVING_AGENT_TOP_PCT).toBe(0.1);
  });
});

/** Minimal router mock: dispatch `prepare(sql).bind(...).all()` by SQL shape. */
function makeLeaderboardEnv(rows: {
  cohort: Array<{ fub_person_id: number; isa_user_id: number; first_at: string }>;
  transferEvents: Array<{
    id: number;
    fub_person_id: number;
    isa_user_id: number | null;
    transferred_at: string;
    status: string;
    transferred_to_agent_id: number | null;
    lead_snapshot_json: string;
  }>;
  leads: Array<{ fub_person_id: number; last_seen_assigned_user_id: number | null }>;
  agentNames: Array<{ fub_user_id: number; name: string | null }>;
}): Env {
  return {
    DB: {
      prepare(sql: string) {
        const stmt = {
          bind(...bound: unknown[]) {
            return {
              all: async () => {
                const isReceivingCohortQuery =
                  /FROM filtered_first ff\s+WHERE ff\.first_at/i.test(sql) ||
                  (/FROM first_occurrence fo\s/i.test(sql) &&
                    /WHERE fo\.first_at >= \?/i.test(sql) &&
                    /ISA_TRANSFER_SUCCESSFUL/.test(sql));
                if (isReceivingCohortQuery) {
                  return { results: rows.cohort };
                }
                if (/FROM transfer_events te\s*\n\s*INNER JOIN isas src/i.test(sql)) {
                  return { results: rows.transferEvents };
                }
                if (/FROM leads WHERE fub_person_id IN/i.test(sql)) {
                  return { results: rows.leads };
                }
                if (/FROM isas WHERE fub_user_id IN/i.test(sql)) {
                  return { results: rows.agentNames };
                }
                throw new Error(`unhandled sql in receiving-agent-leaderboard test: ${sql.slice(0, 120)}`);
              },
            };
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-21T00:00:00Z";

describe("computeReceivingAgentLeaderboard", () => {
  it("attributes Tier 1 from resolved transfer_events.transferred_to_agent_id", async () => {
    const env = makeLeaderboardEnv({
      cohort: [{ fub_person_id: 301, isa_user_id: 10, first_at: FROM }],
      transferEvents: [
        {
          id: 1,
          fub_person_id: 301,
          isa_user_id: 10,
          transferred_at: FROM,
          status: "resolved",
          transferred_to_agent_id: 500,
          lead_snapshot_json: "{}",
        },
      ],
      leads: [{ fub_person_id: 301, last_seen_assigned_user_id: 500 }],
      agentNames: [{ fub_user_id: 500, name: "Receiving Agent" }],
    });
    const { rows, diagnostics } = await computeReceivingAgentLeaderboard(env, {
      fromIso: FROM,
      toIso: TO,
      isaIds: [],
    });
    expect(diagnostics.cohortTransferCount).toBe(1);
    expect(diagnostics.tierConfirmedCount).toBe(1);
    expect(diagnostics.unresolvedTransferCount).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.agent_user_id).toBe(500);
    expect(rows[0]!.transfers_received).toBe(1);
    expect(rows[0]!.transfers_received_confirmed).toBe(1);
    expect(rows[0]!.transfers_received_inferred).toBe(0);
    expect(rows[0]!.primary_attribution_tier).toBe("confirmed");
  });

  it("Tier 3 uses leads.last_seen_assigned_user_id when no TE in window", async () => {
    const env = makeLeaderboardEnv({
      cohort: [{ fub_person_id: 302, isa_user_id: 10, first_at: FROM }],
      transferEvents: [],
      leads: [{ fub_person_id: 302, last_seen_assigned_user_id: 777 }],
      agentNames: [{ fub_user_id: 777, name: "Lead Assignee" }],
    });
    const { rows, diagnostics } = await computeReceivingAgentLeaderboard(env, {
      fromIso: FROM,
      toIso: TO,
      isaIds: [],
    });
    expect(diagnostics.tierInferredCount).toBe(1);
    expect(rows[0]!.agent_user_id).toBe(777);
    expect(rows[0]!.primary_attribution_tier).toBe("inferred");
    expect(rows[0]!.transfers_received_inferred).toBe(1);
  });

  it("Tier 2 uses snapshot assignedUserId when TE monitoring without resolved agent", async () => {
    const snapshot = JSON.stringify({ assignedUserId: 888 });
    const env = makeLeaderboardEnv({
      cohort: [{ fub_person_id: 303, isa_user_id: 10, first_at: FROM }],
      transferEvents: [
        {
          id: 2,
          fub_person_id: 303,
          isa_user_id: 10,
          transferred_at: FROM,
          status: "monitoring",
          transferred_to_agent_id: null,
          lead_snapshot_json: snapshot,
        },
      ],
      leads: [{ fub_person_id: 303, last_seen_assigned_user_id: 10 }],
      agentNames: [{ fub_user_id: 888, name: "Snapshot Agent" }],
    });
    const { rows, diagnostics } = await computeReceivingAgentLeaderboard(env, {
      fromIso: FROM,
      toIso: TO,
      isaIds: [],
    });
    expect(diagnostics.tierSnapshotCount).toBe(1);
    expect(rows[0]!.agent_user_id).toBe(888);
    expect(rows[0]!.primary_attribution_tier).toBe("snapshot");
  });

  it("does not count ISA user id as receiving agent", async () => {
    const env = makeLeaderboardEnv({
      cohort: [{ fub_person_id: 304, isa_user_id: 10, first_at: FROM }],
      transferEvents: [],
      leads: [{ fub_person_id: 304, last_seen_assigned_user_id: 10 }],
      agentNames: [],
    });
    const { rows, diagnostics } = await computeReceivingAgentLeaderboard(env, {
      fromIso: FROM,
      toIso: TO,
      isaIds: [],
    });
    expect(diagnostics.unresolvedTransferCount).toBe(1);
    expect(rows).toHaveLength(0);
  });

  it("keeps top agents by volume with top-percent cut", async () => {
    const cohort = [];
    const tes = [];
    const leads = [];
    const names = [];
    for (let i = 0; i < 15; i++) {
      const pid = 400 + i;
      cohort.push({ fub_person_id: pid, isa_user_id: 10, first_at: FROM });
      tes.push({
        id: i + 1,
        fub_person_id: pid,
        isa_user_id: 10,
        transferred_at: FROM,
        status: "resolved",
        transferred_to_agent_id: 6000 + i,
        lead_snapshot_json: "{}",
      });
      leads.push({ fub_person_id: pid, last_seen_assigned_user_id: 6000 + i });
      names.push({ fub_user_id: 6000 + i, name: `A${i}` });
    }
    const env = makeLeaderboardEnv({
      cohort,
      transferEvents: tes,
      leads,
      agentNames: names,
    });
    const { rows, diagnostics } = await computeReceivingAgentLeaderboard(env, {
      fromIso: FROM,
      toIso: TO,
      isaIds: [],
    });
    expect(diagnostics.distinctAgentsBeforeCut).toBe(15);
    expect(receivingAgentDisplaySlots(15)).toBe(5);
    expect(diagnostics.displayedAgentRows).toBe(5);
    expect(rows).toHaveLength(5);
  });
});
