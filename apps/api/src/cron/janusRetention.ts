/**
 * @file apps/api/src/cron/janusRetention.ts
 * @purpose Daily Janus retention sweep — deletes `janus_sync_log` and `janus_snapshots_history` rows older than 30 days.
 * @connections apps/api/src/index.ts (scheduled handler), apps/api/src/janus/repo.ts, D1 tables `janus_sync_log` + `janus_snapshots_history`
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * Pruning policy (matches the prompt):
 *   - `janus_sync_log` and `janus_snapshots_history` are pruned strictly
 *     by `received_at < now - 30 days`.
 *   - `janus_snapshots_latest` is **never** pruned here — it has at most
 *     one row per agent and is operator-bounded.
 *   - `janus_agents` and `janus_agent_keys` are operator-controlled
 *     (rotate / revoke); the cron does not delete those rows.
 */

import type { Env } from "../env.js";
import { JanusRepo } from "../janus/repo.js";

export const JANUS_RETENTION_WINDOW_DAYS = 30;

export interface JanusRetentionResult {
  cutoff_iso: string;
  sync_log_deleted: number;
  snapshots_history_deleted: number;
}

/**
 * Computes the retention cutoff (now - {@link JANUS_RETENTION_WINDOW_DAYS}
 * days) as unix ms. Exported for unit tests so the caller can pin time.
 */
export function janusRetentionCutoffMs(now: Date = new Date()): number {
  return now.getTime() - JANUS_RETENTION_WINDOW_DAYS * 86_400_000;
}

export async function runJanusRetention(
  env: Env,
  now: Date = new Date(),
): Promise<JanusRetentionResult> {
  const repo = new JanusRepo(env.DB);
  const cutoff = janusRetentionCutoffMs(now);

  const [syncLogDeleted, historyDeleted] = await Promise.all([
    repo.pruneSyncLogBefore(cutoff),
    repo.pruneHistoryBefore(cutoff),
  ]);

  return {
    cutoff_iso: new Date(cutoff).toISOString(),
    sync_log_deleted: syncLogDeleted,
    snapshots_history_deleted: historyDeleted,
  };
}
