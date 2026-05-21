/**
 * @file apps/api/test/janus-read.test.ts
 * @purpose Vitest coverage for `GET /api/agents/live` + `GET /api/agents/:agentId`.
 * @connections apps/api/src/janus/agents-read.ts, apps/api/src/janus/repo.ts
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import { describe, expect, it } from "vitest";
import { agentsReadRoute } from "../src/janus/agents-read.js";
import { utcStartOfTodayMs } from "../src/janus/repo.js";
import {
  createJanusMockState,
  makeJanusMockEnv,
  type JanusMockState,
} from "./janus-mock-d1.js";

function seedAgent(
  state: JanusMockState,
  id: string,
  name: string,
  status: "active" | "revoked" = "active",
) {
  state.agents.set(id, {
    id,
    name,
    subdomain: "theperry2",
    status,
    created_at: 1_700_000_000_000,
    last_seen_at: 1_700_000_500_000,
  });
}

function seedSnapshot(
  state: JanusMockState,
  agentId: string,
  receivedAtMs: number,
  dials: number,
  syncTimestamp: number,
) {
  state.snapshotsLatest.set(agentId, {
    agent_id: agentId,
    sync_timestamp: syncTimestamp,
    status: "active",
    elapsed_ms: 1000,
    total_touched: 10,
    dials,
    transfers: 1,
    recycled: 1,
    agent_busy: 0,
    transfer_failed: 0,
    connect_rate: 50,
    transfer_rate: 10,
    dials_per_hour: dials,
    leads_json: JSON.stringify({
      viewed: 1,
      working: 1,
      recycled: 1,
      transferOk: 1,
      agentBusy: 0,
      transferFailed: 0,
      handoff: 0,
    }),
    log_json: JSON.stringify([]),
    subdomain: "theperry2",
    received_at: receivedAtMs,
  });
}

describe("GET /api/agents/live", () => {
  it("returns active agents with snapshots from today, sorted by dials desc", async () => {
    const state = createJanusMockState();
    const today = utcStartOfTodayMs();
    seedAgent(state, "agent_a", "Alice");
    seedAgent(state, "agent_b", "Bob");
    seedAgent(state, "agent_c", "Carol", "revoked");
    seedSnapshot(state, "agent_a", today + 1000, 30, 1);
    seedSnapshot(state, "agent_b", today + 2000, 50, 2);
    seedSnapshot(state, "agent_c", today + 3000, 99, 3);
    seedAgent(state, "agent_d", "Dan");
    seedSnapshot(state, "agent_d", today - 86_400_000, 100, 4); // yesterday

    const env = makeJanusMockEnv(state);
    const res = await agentsReadRoute.request("http://local/live", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      asOf: string;
      agents: Array<{ agentId: string; name: string; dials: number }>;
    };
    expect(body.ok).toBe(true);
    expect(body.agents.map((a) => a.agentId)).toEqual(["agent_b", "agent_a"]);
    expect(body.agents[0]?.dials).toBe(50);
    expect(typeof body.agents[0]?.dials).toBe("number");
  });

  it("returns empty list when no agents have snapshots today", async () => {
    const state = createJanusMockState();
    const env = makeJanusMockEnv(state);
    const res = await agentsReadRoute.request("http://local/live", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { agents: unknown[] };
    expect(body.agents).toEqual([]);
  });
});

describe("GET /api/agents/:agentId", () => {
  it("returns latest + history capped at 30 newest first", async () => {
    const state = createJanusMockState();
    seedAgent(state, "agent_a", "Alice");
    const now = Date.now();
    seedSnapshot(state, "agent_a", now, 10, 9999);
    for (let i = 0; i < 35; i++) {
      const ts = 1_000 + i;
      state.history.set(`agent_a|${ts}`, {
        agent_id: "agent_a",
        sync_timestamp: ts,
        payload_json: JSON.stringify({ syncTimestamp: ts }),
        received_at: now - (35 - i) * 1000,
      });
    }

    const env = makeJanusMockEnv(state);
    const res = await agentsReadRoute.request("http://local/agent_a", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      agent: { id: string };
      latest: { syncTimestamp: number; dials: number } | null;
      history: Array<{ syncTimestamp: number }>;
    };
    expect(body.ok).toBe(true);
    expect(body.agent.id).toBe("agent_a");
    expect(body.latest?.syncTimestamp).toBe(9999);
    expect(body.history).toHaveLength(30);
    expect(body.history[0]?.syncTimestamp).toBe(1_034); // newest first
    expect(body.history[29]?.syncTimestamp).toBe(1_005);
  });

  it("404s on unknown agent id", async () => {
    const state = createJanusMockState();
    const env = makeJanusMockEnv(state);
    const res = await agentsReadRoute.request("http://local/nope", {}, env);
    expect(res.status).toBe(404);
  });
});
