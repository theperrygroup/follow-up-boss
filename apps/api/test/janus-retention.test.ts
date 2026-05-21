/**
 * @file apps/api/test/janus-retention.test.ts
 * @purpose Vitest coverage for the Janus daily retention cron — prunes only old rows; never touches agents/keys/latest.
 * @connections apps/api/src/cron/janusRetention.ts, apps/api/src/janus/repo.ts
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import { describe, expect, it } from "vitest";
import { runJanusRetention, JANUS_RETENTION_WINDOW_DAYS } from "../src/cron/janusRetention.js";
import {
  createJanusMockState,
  makeJanusMockEnv,
} from "./janus-mock-d1.js";

const DAY_MS = 86_400_000;

describe("runJanusRetention", () => {
  it("deletes only rows older than 30 days; preserves agents, keys, and latest snapshots", async () => {
    const state = createJanusMockState();
    const now = new Date("2026-06-01T00:00:00.000Z");
    const nowMs = now.getTime();

    state.agents.set("agent_a", {
      id: "agent_a",
      name: "Alice",
      subdomain: null,
      status: "active",
      created_at: nowMs - 200 * DAY_MS,
      last_seen_at: nowMs - DAY_MS,
    });
    state.keys.set("key_a", {
      id: "key_a",
      agent_id: "agent_a",
      token_hash: "h",
      token_prefix: "p",
      created_at: nowMs - 200 * DAY_MS,
      revoked_at: null,
    });
    state.snapshotsLatest.set("agent_a", {
      agent_id: "agent_a",
      sync_timestamp: nowMs,
      status: "active",
      elapsed_ms: 0,
      total_touched: 0,
      dials: 0,
      transfers: 0,
      recycled: 0,
      agent_busy: 0,
      transfer_failed: 0,
      connect_rate: 0,
      transfer_rate: 0,
      dials_per_hour: 0,
      leads_json: "{}",
      log_json: "[]",
      subdomain: "x",
      received_at: nowMs - 200 * DAY_MS, // very old; latest table NOT pruned by spec
    });

    const oldMs = nowMs - (JANUS_RETENTION_WINDOW_DAYS + 1) * DAY_MS;
    const freshMs = nowMs - 1 * DAY_MS;

    state.history.set(`agent_a|${oldMs}`, {
      agent_id: "agent_a",
      sync_timestamp: oldMs,
      payload_json: "{}",
      received_at: oldMs,
    });
    state.history.set(`agent_a|${freshMs}`, {
      agent_id: "agent_a",
      sync_timestamp: freshMs,
      payload_json: "{}",
      received_at: freshMs,
    });
    state.syncLog.push(
      { received_at: oldMs, agent_id: "agent_a", status_code: 200, error: null },
      { received_at: freshMs, agent_id: "agent_a", status_code: 200, error: null },
    );

    const env = makeJanusMockEnv(state);
    const result = await runJanusRetention(env, now);

    expect(result.snapshots_history_deleted).toBe(1);
    expect(result.sync_log_deleted).toBe(1);
    expect(state.history.size).toBe(1);
    expect(state.syncLog).toHaveLength(1);

    expect(state.agents.size).toBe(1);
    expect(state.keys.size).toBe(1);
    expect(state.snapshotsLatest.size).toBe(1);
  });

  it("noop when nothing is older than the cutoff", async () => {
    const state = createJanusMockState();
    const now = new Date("2026-06-01T00:00:00.000Z");
    state.history.set("agent_a|1", {
      agent_id: "agent_a",
      sync_timestamp: 1,
      payload_json: "{}",
      received_at: now.getTime() - 1_000,
    });
    state.syncLog.push({
      received_at: now.getTime() - 1_000,
      agent_id: "agent_a",
      status_code: 200,
      error: null,
    });

    const env = makeJanusMockEnv(state);
    const result = await runJanusRetention(env, now);
    expect(result.snapshots_history_deleted).toBe(0);
    expect(result.sync_log_deleted).toBe(0);
    expect(state.history.size).toBe(1);
    expect(state.syncLog).toHaveLength(1);
  });
});
