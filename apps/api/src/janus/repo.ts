/**
 * @file apps/api/src/janus/repo.ts
 * @purpose Typed D1 query layer for Janus ingest tables (agents, keys, snapshots, audit log).
 * @connections apps/api/src/janus/sync.ts, apps/api/src/janus/agents-admin.ts, apps/api/src/janus/agents-read.ts
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * All times persisted as **unix milliseconds** (INTEGER) to match the
 * extension's `syncTimestamp` and avoid timezone ambiguity. ISO strings
 * are produced at the read boundary only (see {@link toIso}).
 */

import type {
  JanusAgentLive,
  JanusAgentPublic,
  JanusLeadCounts,
  JanusLogEntry,
  JanusSessionStatus,
  JanusSyncPayload,
} from "@fub-isa/shared/janus";

export interface JanusAgentRow {
  id: string;
  name: string;
  subdomain: string | null;
  status: "active" | "revoked";
  created_at: number;
  last_seen_at: number | null;
}

export interface JanusAgentSummaryRow extends JanusAgentRow {
  token_prefix: string | null;
  latest_sync_timestamp: number | null;
  latest_dials: number | null;
  latest_received_at: number | null;
}

export interface JanusSnapshotLatestRow {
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

export interface JanusAgentKeyRow {
  id: string;
  agent_id: string;
  token_hash: string;
  token_prefix: string;
  created_at: number;
  revoked_at: number | null;
}

function toIso(ms: number | null): string | null {
  return ms == null ? null : new Date(ms).toISOString();
}

function safeParseLeads(s: string): JanusLeadCounts {
  try {
    const parsed = JSON.parse(s) as JanusLeadCounts;
    return parsed;
  } catch {
    return {
      viewed: 0,
      working: 0,
      recycled: 0,
      transferOk: 0,
      agentBusy: 0,
      transferFailed: 0,
      handoff: 0,
    };
  }
}

function safeParseLog(s: string): JanusLogEntry[] {
  try {
    const parsed = JSON.parse(s) as JanusLogEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export class JanusRepo {
  constructor(private readonly db: D1Database) {}

  async insertAgent(row: {
    id: string;
    name: string;
    subdomain: string | null;
    createdAtMs: number;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO janus_agents (id, name, subdomain, status, created_at)
         VALUES (?, ?, ?, 'active', ?)`,
      )
      .bind(row.id, row.name, row.subdomain, row.createdAtMs)
      .run();
  }

  async insertKey(row: {
    id: string;
    agentId: string;
    tokenHash: string;
    tokenPrefix: string;
    createdAtMs: number;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO janus_agent_keys (id, agent_id, token_hash, token_prefix, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        row.id,
        row.agentId,
        row.tokenHash,
        row.tokenPrefix,
        row.createdAtMs,
      )
      .run();
  }

  async revokeAllKeysForAgent(agentId: string, revokedAtMs: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE janus_agent_keys
            SET revoked_at = ?
          WHERE agent_id = ? AND revoked_at IS NULL`,
      )
      .bind(revokedAtMs, agentId)
      .run();
  }

  async setAgentStatus(
    agentId: string,
    status: "active" | "revoked",
  ): Promise<void> {
    await this.db
      .prepare(`UPDATE janus_agents SET status = ? WHERE id = ?`)
      .bind(status, agentId)
      .run();
  }

  async getAgent(agentId: string): Promise<JanusAgentRow | null> {
    const row = await this.db
      .prepare(
        `SELECT id, name, subdomain, status, created_at, last_seen_at
           FROM janus_agents WHERE id = ?`,
      )
      .bind(agentId)
      .first<JanusAgentRow>();
    return row ?? null;
  }

  async listAgentsWithSummary(): Promise<JanusAgentSummaryRow[]> {
    const rs = await this.db
      .prepare(
        `SELECT a.id,
                a.name,
                a.subdomain,
                a.status,
                a.created_at,
                a.last_seen_at,
                (SELECT k.token_prefix
                   FROM janus_agent_keys k
                  WHERE k.agent_id = a.id AND k.revoked_at IS NULL
                  ORDER BY k.created_at DESC LIMIT 1) AS token_prefix,
                s.sync_timestamp AS latest_sync_timestamp,
                s.dials AS latest_dials,
                s.received_at AS latest_received_at
           FROM janus_agents a
           LEFT JOIN janus_snapshots_latest s ON s.agent_id = a.id
          ORDER BY a.created_at DESC`,
      )
      .all<JanusAgentSummaryRow>();
    return rs.results ?? [];
  }

  async upsertLatestSnapshot(
    agentId: string,
    payload: JanusSyncPayload,
    receivedAtMs: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO janus_snapshots_latest (
           agent_id, sync_timestamp, status, elapsed_ms, total_touched,
           dials, transfers, recycled, agent_busy, transfer_failed,
           connect_rate, transfer_rate, dials_per_hour,
           leads_json, log_json, subdomain, received_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET
           sync_timestamp  = excluded.sync_timestamp,
           status          = excluded.status,
           elapsed_ms      = excluded.elapsed_ms,
           total_touched   = excluded.total_touched,
           dials           = excluded.dials,
           transfers       = excluded.transfers,
           recycled        = excluded.recycled,
           agent_busy      = excluded.agent_busy,
           transfer_failed = excluded.transfer_failed,
           connect_rate    = excluded.connect_rate,
           transfer_rate   = excluded.transfer_rate,
           dials_per_hour  = excluded.dials_per_hour,
           leads_json      = excluded.leads_json,
           log_json        = excluded.log_json,
           subdomain       = excluded.subdomain,
           received_at     = excluded.received_at`,
      )
      .bind(
        agentId,
        payload.syncTimestamp,
        payload.status,
        payload.elapsedMs,
        payload.totalTouched,
        payload.dials,
        payload.transfers,
        payload.recycled,
        payload.agentBusy,
        payload.transferFailed,
        payload.connectRate,
        payload.transferRate,
        payload.dialsPerHour,
        JSON.stringify(payload.leads),
        JSON.stringify(payload.log),
        payload.subdomain,
        receivedAtMs,
      )
      .run();
  }

  async insertHistoryIfNew(
    agentId: string,
    payload: JanusSyncPayload,
    receivedAtMs: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO janus_snapshots_history
           (agent_id, sync_timestamp, payload_json, received_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(agentId, payload.syncTimestamp, JSON.stringify(payload), receivedAtMs)
      .run();
  }

  async touchAgentLastSeen(agentId: string, lastSeenAtMs: number): Promise<void> {
    await this.db
      .prepare(`UPDATE janus_agents SET last_seen_at = ? WHERE id = ?`)
      .bind(lastSeenAtMs, agentId)
      .run();
  }

  async appendSyncLog(row: {
    receivedAtMs: number;
    agentId: string | null;
    statusCode: number;
    error: string | null;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO janus_sync_log (received_at, agent_id, status_code, error)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(row.receivedAtMs, row.agentId, row.statusCode, row.error)
      .run();
  }

  async getLatestSnapshot(
    agentId: string,
  ): Promise<JanusSnapshotLatestRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM janus_snapshots_latest WHERE agent_id = ?`)
      .bind(agentId)
      .first<JanusSnapshotLatestRow>();
    return row ?? null;
  }

  /**
   * Latest snapshot per **active** agent that has a snapshot today
   * (server UTC). Sorted by dials desc, then received_at desc.
   * `todayStartMs` is computed by the caller so this method can be
   * unit-tested without the caller pinning system time.
   */
  async listLiveAgents(todayStartMs: number): Promise<
    Array<JanusSnapshotLatestRow & { agent_name: string }>
  > {
    const rs = await this.db
      .prepare(
        `SELECT s.*, a.name AS agent_name, a.last_seen_at AS last_seen_at_join
           FROM janus_snapshots_latest s
           JOIN janus_agents a ON a.id = s.agent_id
          WHERE a.status = 'active' AND s.received_at >= ?
          ORDER BY s.dials DESC, s.received_at DESC`,
      )
      .bind(todayStartMs)
      .all<JanusSnapshotLatestRow & { agent_name: string }>();
    return rs.results ?? [];
  }

  async listHistoryForAgent(
    agentId: string,
    limit: number,
  ): Promise<
    Array<{ sync_timestamp: number; received_at: number; payload_json: string }>
  > {
    const rs = await this.db
      .prepare(
        `SELECT sync_timestamp, received_at, payload_json
           FROM janus_snapshots_history
          WHERE agent_id = ?
          ORDER BY sync_timestamp DESC
          LIMIT ?`,
      )
      .bind(agentId, limit)
      .all<{ sync_timestamp: number; received_at: number; payload_json: string }>();
    return rs.results ?? [];
  }

  async sumDialsTodayPerAgent(
    todayStartMs: number,
  ): Promise<Map<string, number>> {
    const rs = await this.db
      .prepare(
        `SELECT s.agent_id AS agent_id, MAX(s.dials) AS dials
           FROM janus_snapshots_latest s
          WHERE s.received_at >= ?
          GROUP BY s.agent_id`,
      )
      .bind(todayStartMs)
      .all<{ agent_id: string; dials: number | null }>();
    const out = new Map<string, number>();
    for (const r of rs.results ?? []) {
      out.set(r.agent_id, r.dials ?? 0);
    }
    return out;
  }

  async pruneSyncLogBefore(cutoffMs: number): Promise<number> {
    const r = await this.db
      .prepare(`DELETE FROM janus_sync_log WHERE received_at < ?`)
      .bind(cutoffMs)
      .run();
    return r.meta?.changes ?? 0;
  }

  async pruneHistoryBefore(cutoffMs: number): Promise<number> {
    const r = await this.db
      .prepare(`DELETE FROM janus_snapshots_history WHERE received_at < ?`)
      .bind(cutoffMs)
      .run();
    return r.meta?.changes ?? 0;
  }
}

/**
 * Projects a `janus_agents`-row + summary fields to the SPA-facing
 * {@link JanusAgentPublic} shape. `dialsToday` may be `null` when the
 * caller did not hydrate today's dials map (admin list always does).
 */
export function projectAgentPublic(
  row: JanusAgentSummaryRow,
  dialsToday: number | null,
): JanusAgentPublic {
  return {
    id: row.id,
    name: row.name,
    subdomain: row.subdomain,
    status: row.status,
    tokenPrefix: row.token_prefix,
    createdAt: new Date(row.created_at).toISOString(),
    lastSeenAt: toIso(row.last_seen_at),
    latestSyncTimestamp: row.latest_sync_timestamp,
    dialsToday,
  };
}

export function projectAgentLive(
  row: JanusSnapshotLatestRow & { agent_name: string },
  lastSeenAtMs: number | null,
): JanusAgentLive {
  return {
    agentId: row.agent_id,
    name: row.agent_name,
    subdomain: row.subdomain,
    status: row.status as JanusSessionStatus,
    syncTimestamp: row.sync_timestamp,
    receivedAt: new Date(row.received_at).toISOString(),
    lastSeenAt: toIso(lastSeenAtMs),
    elapsedMs: row.elapsed_ms,
    totalTouched: row.total_touched,
    dials: row.dials,
    transfers: row.transfers,
    recycled: row.recycled,
    agentBusy: row.agent_busy,
    transferFailed: row.transfer_failed,
    connectRate: row.connect_rate,
    transferRate: row.transfer_rate,
    dialsPerHour: row.dials_per_hour,
    leads: safeParseLeads(row.leads_json),
    log: safeParseLog(row.log_json),
  };
}

export function projectSnapshotLatest(
  row: JanusSnapshotLatestRow,
): {
  syncTimestamp: number;
  receivedAt: string;
  status: JanusSessionStatus;
  elapsedMs: number;
  totalTouched: number;
  dials: number;
  transfers: number;
  recycled: number;
  agentBusy: number;
  transferFailed: number;
  connectRate: number;
  transferRate: number;
  dialsPerHour: number;
  leads: JanusLeadCounts;
  log: JanusLogEntry[];
  subdomain: string;
} {
  return {
    syncTimestamp: row.sync_timestamp,
    receivedAt: new Date(row.received_at).toISOString(),
    status: row.status as JanusSessionStatus,
    elapsedMs: row.elapsed_ms,
    totalTouched: row.total_touched,
    dials: row.dials,
    transfers: row.transfers,
    recycled: row.recycled,
    agentBusy: row.agent_busy,
    transferFailed: row.transfer_failed,
    connectRate: row.connect_rate,
    transferRate: row.transfer_rate,
    dialsPerHour: row.dials_per_hour,
    leads: safeParseLeads(row.leads_json),
    log: safeParseLog(row.log_json),
    subdomain: row.subdomain,
  };
}

/** Server UTC midnight (start of today) in unix ms. */
export function utcStartOfTodayMs(now: Date = new Date()): number {
  return Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0,
    0,
  );
}
