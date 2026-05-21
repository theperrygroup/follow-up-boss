/**
 * @file apps/api/test/janus-mock-d1.ts
 * @purpose In-memory mock of the four `janus_*` D1 tables for Vitest, covering only the SQL that Janus handlers run.
 * @connections apps/api/src/janus/repo.ts (mirrors), apps/api/test/janus-*.test.ts (consumers)
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import type { Env } from "../src/env.js";

export interface MockJanusAgent {
  id: string;
  name: string;
  subdomain: string | null;
  status: "active" | "revoked";
  created_at: number;
  last_seen_at: number | null;
}

export interface MockJanusKey {
  id: string;
  agent_id: string;
  token_hash: string;
  token_prefix: string;
  created_at: number;
  revoked_at: number | null;
}

export interface MockJanusSnapshotLatest {
  agent_id: string;
  sync_timestamp: number;
  status: string;
  elapsed_ms: number;
  total_touched: number;
  dials: number;
  transfers: number;
  recycled: number;
  agent_busy: number;
  transfer_failed: number;
  connect_rate: number;
  transfer_rate: number;
  dials_per_hour: number;
  leads_json: string;
  log_json: string;
  subdomain: string;
  received_at: number;
}

export interface MockJanusHistoryRow {
  agent_id: string;
  sync_timestamp: number;
  payload_json: string;
  received_at: number;
}

export interface MockJanusSyncLog {
  received_at: number;
  agent_id: string | null;
  status_code: number;
  error: string | null;
}

export interface JanusMockState {
  agents: Map<string, MockJanusAgent>;
  keys: Map<string, MockJanusKey>;
  snapshotsLatest: Map<string, MockJanusSnapshotLatest>;
  history: Map<string, MockJanusHistoryRow>; // key = `${agent_id}|${sync_timestamp}`
  syncLog: MockJanusSyncLog[];
}

export function createJanusMockState(): JanusMockState {
  return {
    agents: new Map(),
    keys: new Map(),
    snapshotsLatest: new Map(),
    history: new Map(),
    syncLog: [],
  };
}

// SQL routing: every prepared statement is matched by a regex, and each
// branch reads the bound params + mutates / reads the in-memory maps.
// The patterns below intentionally mirror SQL in `src/janus/repo.ts`; if
// repo SQL changes shape, update the corresponding branch here.

interface MockStmt {
  sql: string;
  params: unknown[];
  state: JanusMockState;
}

function bearerLookup(stmt: MockStmt): unknown {
  const prefix = stmt.params[0] as string;
  for (const k of stmt.state.keys.values()) {
    if (k.token_prefix !== prefix || k.revoked_at != null) continue;
    const a = stmt.state.agents.get(k.agent_id);
    if (!a || a.status !== "active") continue;
    return {
      key_id: k.id,
      token_hash: k.token_hash,
      agent_id: k.agent_id,
      agent_name: a.name,
      subdomain: a.subdomain,
    };
  }
  return null;
}

function listAgentsWithSummary(state: JanusMockState): MockStmtRow[] {
  const out: MockStmtRow[] = [];
  const arr = [...state.agents.values()].sort((x, y) => y.created_at - x.created_at);
  for (const a of arr) {
    let activeKey: MockJanusKey | null = null;
    for (const k of state.keys.values()) {
      if (k.agent_id !== a.id || k.revoked_at != null) continue;
      if (!activeKey || k.created_at > activeKey.created_at) activeKey = k;
    }
    const latest = state.snapshotsLatest.get(a.id);
    out.push({
      id: a.id,
      name: a.name,
      subdomain: a.subdomain,
      status: a.status,
      created_at: a.created_at,
      last_seen_at: a.last_seen_at,
      token_prefix: activeKey?.token_prefix ?? null,
      latest_sync_timestamp: latest?.sync_timestamp ?? null,
      latest_dials: latest?.dials ?? null,
      latest_received_at: latest?.received_at ?? null,
    });
  }
  return out;
}

type MockStmtRow = Record<string, unknown>;

function listLiveAgents(state: JanusMockState, todayStartMs: number): MockStmtRow[] {
  const rows: MockStmtRow[] = [];
  for (const s of state.snapshotsLatest.values()) {
    const a = state.agents.get(s.agent_id);
    if (!a || a.status !== "active") continue;
    if (s.received_at < todayStartMs) continue;
    rows.push({
      ...s,
      agent_name: a.name,
      last_seen_at_join: a.last_seen_at,
    });
  }
  rows.sort((x, y) => {
    const dx = (x.dials as number) - (y.dials as number);
    if (dx !== 0) return -dx;
    return (
      (y.received_at as number) -
      (x.received_at as number)
    );
  });
  return rows;
}

function dialsToday(state: JanusMockState, since: number): MockStmtRow[] {
  const m = new Map<string, number>();
  for (const s of state.snapshotsLatest.values()) {
    if (s.received_at < since) continue;
    const cur = m.get(s.agent_id) ?? 0;
    if (s.dials > cur) m.set(s.agent_id, s.dials);
  }
  return [...m.entries()].map(([agent_id, dials]) => ({ agent_id, dials }));
}

function listHistoryForAgent(
  state: JanusMockState,
  agentId: string,
  limit: number,
): MockStmtRow[] {
  const rows = [...state.history.values()].filter((h) => h.agent_id === agentId);
  rows.sort((x, y) => y.sync_timestamp - x.sync_timestamp);
  return rows.slice(0, limit).map((h) => ({
    sync_timestamp: h.sync_timestamp,
    received_at: h.received_at,
    payload_json: h.payload_json,
  }));
}

function makeStmt(sql: string, state: JanusMockState) {
  let params: unknown[] = [];
  return {
    bind(...bound: unknown[]) {
      params = [...bound];
      return this;
    },

    first<T>(): Promise<T | null> {
      const stmt: MockStmt = { sql, params, state };

      if (/FROM janus_agent_keys k\s+JOIN janus_agents a ON a\.id = k\.agent_id/i.test(sql)) {
        return Promise.resolve((bearerLookup(stmt) ?? null) as T | null);
      }
      if (/FROM janus_agents WHERE id = \?/i.test(sql)) {
        const id = params[0] as string;
        const a = state.agents.get(id);
        return Promise.resolve(((a ?? null) as unknown) as T | null);
      }
      if (/FROM janus_snapshots_latest WHERE agent_id = \?/i.test(sql)) {
        const id = params[0] as string;
        const s = state.snapshotsLatest.get(id);
        return Promise.resolve(((s ?? null) as unknown) as T | null);
      }
      throw new Error(`mock-d1 first(): unhandled SQL: ${sql}`);
    },

    all<T>(): Promise<{ results: T[] }> {
      if (/FROM janus_agents a\s+LEFT JOIN janus_snapshots_latest s/i.test(sql)) {
        return Promise.resolve({ results: listAgentsWithSummary(state) as T[] });
      }
      if (/FROM janus_snapshots_latest s\s+JOIN janus_agents a/i.test(sql)) {
        const todayStartMs = params[0] as number;
        return Promise.resolve({ results: listLiveAgents(state, todayStartMs) as T[] });
      }
      if (/MAX\(s\.dials\) AS dials/i.test(sql) && /GROUP BY s\.agent_id/i.test(sql)) {
        const since = params[0] as number;
        return Promise.resolve({ results: dialsToday(state, since) as T[] });
      }
      if (/FROM janus_snapshots_history\s+WHERE agent_id = \?/i.test(sql)) {
        const agentId = params[0] as string;
        const limit = params[1] as number;
        return Promise.resolve({
          results: listHistoryForAgent(state, agentId, limit) as T[],
        });
      }
      throw new Error(`mock-d1 all(): unhandled SQL: ${sql}`);
    },

    run(): Promise<{ meta: { changes: number } }> {
      if (/INSERT INTO janus_agents/i.test(sql)) {
        const [id, name, subdomain, created_at] = params as [
          string,
          string,
          string | null,
          number,
        ];
        state.agents.set(id, {
          id,
          name,
          subdomain,
          status: "active",
          created_at,
          last_seen_at: null,
        });
        return Promise.resolve({ meta: { changes: 1 } });
      }
      if (/INSERT INTO janus_agent_keys/i.test(sql)) {
        const [id, agent_id, token_hash, token_prefix, created_at] = params as [
          string,
          string,
          string,
          string,
          number,
        ];
        state.keys.set(id, {
          id,
          agent_id,
          token_hash,
          token_prefix,
          created_at,
          revoked_at: null,
        });
        return Promise.resolve({ meta: { changes: 1 } });
      }
      if (/UPDATE janus_agent_keys\s+SET revoked_at = \?/i.test(sql)) {
        const [revoked_at, agent_id] = params as [number, string];
        let changes = 0;
        for (const k of state.keys.values()) {
          if (k.agent_id === agent_id && k.revoked_at == null) {
            k.revoked_at = revoked_at;
            changes++;
          }
        }
        return Promise.resolve({ meta: { changes } });
      }
      if (/UPDATE janus_agents SET status = \?/i.test(sql)) {
        const [status, id] = params as ["active" | "revoked", string];
        const a = state.agents.get(id);
        if (a) a.status = status;
        return Promise.resolve({ meta: { changes: a ? 1 : 0 } });
      }
      if (/UPDATE janus_agents SET last_seen_at = \?/i.test(sql)) {
        const [last_seen_at, id] = params as [number, string];
        const a = state.agents.get(id);
        if (a) a.last_seen_at = last_seen_at;
        return Promise.resolve({ meta: { changes: a ? 1 : 0 } });
      }
      if (/INSERT INTO janus_snapshots_latest/i.test(sql)) {
        const [
          agent_id,
          sync_timestamp,
          status,
          elapsed_ms,
          total_touched,
          dials,
          transfers,
          recycled,
          agent_busy,
          transfer_failed,
          connect_rate,
          transfer_rate,
          dials_per_hour,
          leads_json,
          log_json,
          subdomain,
          received_at,
        ] = params as [
          string,
          number,
          string,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          string,
          string,
          string,
          number,
        ];
        state.snapshotsLatest.set(agent_id, {
          agent_id,
          sync_timestamp,
          status,
          elapsed_ms,
          total_touched,
          dials,
          transfers,
          recycled,
          agent_busy,
          transfer_failed,
          connect_rate,
          transfer_rate,
          dials_per_hour,
          leads_json,
          log_json,
          subdomain,
          received_at,
        });
        return Promise.resolve({ meta: { changes: 1 } });
      }
      if (/INSERT OR IGNORE INTO janus_snapshots_history/i.test(sql)) {
        const [agent_id, sync_timestamp, payload_json, received_at] = params as [
          string,
          number,
          string,
          number,
        ];
        const k = `${agent_id}|${sync_timestamp}`;
        if (state.history.has(k)) {
          return Promise.resolve({ meta: { changes: 0 } });
        }
        state.history.set(k, { agent_id, sync_timestamp, payload_json, received_at });
        return Promise.resolve({ meta: { changes: 1 } });
      }
      if (/INSERT INTO janus_sync_log/i.test(sql)) {
        const [received_at, agent_id, status_code, error] = params as [
          number,
          string | null,
          number,
          string | null,
        ];
        state.syncLog.push({ received_at, agent_id, status_code, error });
        return Promise.resolve({ meta: { changes: 1 } });
      }
      if (/DELETE FROM janus_sync_log WHERE received_at < \?/i.test(sql)) {
        const cutoff = params[0] as number;
        const before = state.syncLog.length;
        state.syncLog = state.syncLog.filter((r) => r.received_at >= cutoff);
        return Promise.resolve({ meta: { changes: before - state.syncLog.length } });
      }
      if (/DELETE FROM janus_snapshots_history WHERE received_at < \?/i.test(sql)) {
        const cutoff = params[0] as number;
        let changes = 0;
        for (const [k, v] of state.history) {
          if (v.received_at < cutoff) {
            state.history.delete(k);
            changes++;
          }
        }
        return Promise.resolve({ meta: { changes } });
      }
      throw new Error(`mock-d1 run(): unhandled SQL: ${sql}`);
    },
  };
}

export function makeJanusMockEnv(state: JanusMockState): Env {
  const db = {
    prepare(sql: string) {
      return makeStmt(sql, state);
    },
  } as unknown as D1Database;

  return {
    DB: db,
    ENVIRONMENT: "development",
  } as unknown as Env;
}
