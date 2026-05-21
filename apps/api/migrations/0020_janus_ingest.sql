-- @file apps/api/migrations/0020_janus_ingest.sql
-- @purpose D1 schema migration 0020 — Janus extension ingest (agents, hashed Bearer keys, snapshots, audit log).
-- @connections apps/api/src/janus/* (auth-bearer, repo, sync, agents-admin, agents-read), apps/api/src/cron/janus-retention.ts
-- @owner D1 schema / Janus ingest
-- @last-reviewed 2026-05-20
--
-- Background:
--   The Janus Chrome extension (Project_Janus, locked at v1.12.1) POSTs one
--   session-metric snapshot per ISA per minute to /api/janus/sync. The route
--   is authenticated by a per-ISA Bearer token (issued by the dashboard,
--   stored as SHA-256 hash here). Admin + read endpoints reuse the existing
--   Worker cookie auth. See memory-bank/decisions.md (2026-05-20 entry) for
--   the full auth split rationale.
--
-- Rollback (manual, no down-migration kept here per project convention):
--   DROP TABLE IF EXISTS janus_sync_log;
--   DROP TABLE IF EXISTS janus_snapshots_history;
--   DROP TABLE IF EXISTS janus_snapshots_latest;
--   DROP TABLE IF EXISTS janus_agent_keys;
--   DROP TABLE IF EXISTS janus_agents;

-- One row per ISA who can post snapshots. `subdomain` is captured for
-- multi-tenant context but is NOT used for authentication.
CREATE TABLE IF NOT EXISTS janus_agents (
  id           TEXT PRIMARY KEY,                            -- 'agent_<random>'
  name         TEXT NOT NULL,
  subdomain    TEXT,
  status       TEXT NOT NULL CHECK (status IN ('active','revoked')) DEFAULT 'active',
  created_at   INTEGER NOT NULL,                            -- unix ms
  last_seen_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_janus_agents_status
  ON janus_agents (status);

-- Hashed Bearer tokens. One agent may have multiple keys over time (rotation
-- issues a new active key and stamps `revoked_at` on the previous one).
-- `token_hash` stores hex(SHA-256(plaintext)); `token_prefix` is the first
-- 12 characters of the plaintext, kept for fast prefix lookup and operator
-- display (never the full token).
CREATE TABLE IF NOT EXISTS janus_agent_keys (
  id           TEXT PRIMARY KEY,
  agent_id     TEXT NOT NULL REFERENCES janus_agents(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  revoked_at   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_janus_agent_keys_prefix_active
  ON janus_agent_keys (token_prefix) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_janus_agent_keys_agent
  ON janus_agent_keys (agent_id);

-- Current snapshot per agent — replaced on every successful POST.
CREATE TABLE IF NOT EXISTS janus_snapshots_latest (
  agent_id        TEXT PRIMARY KEY REFERENCES janus_agents(id) ON DELETE CASCADE,
  sync_timestamp  INTEGER NOT NULL,
  status          TEXT NOT NULL,
  elapsed_ms      INTEGER NOT NULL,
  total_touched   INTEGER NOT NULL,
  dials           INTEGER NOT NULL,
  transfers       INTEGER NOT NULL,
  recycled        INTEGER NOT NULL,
  agent_busy      INTEGER NOT NULL,
  transfer_failed INTEGER NOT NULL,
  connect_rate    INTEGER NOT NULL,
  transfer_rate   INTEGER NOT NULL,
  dials_per_hour  INTEGER NOT NULL,
  leads_json      TEXT NOT NULL,
  log_json        TEXT NOT NULL,
  subdomain       TEXT NOT NULL,
  received_at     INTEGER NOT NULL                          -- server unix ms
);

CREATE INDEX IF NOT EXISTS idx_janus_snapshots_latest_received
  ON janus_snapshots_latest (received_at);

-- Idempotent history. PRIMARY KEY (agent_id, sync_timestamp) makes the
-- ingest path safe to retry: re-posting the same snapshot is a no-op via
-- INSERT OR IGNORE.
CREATE TABLE IF NOT EXISTS janus_snapshots_history (
  agent_id       TEXT NOT NULL REFERENCES janus_agents(id) ON DELETE CASCADE,
  sync_timestamp INTEGER NOT NULL,
  payload_json   TEXT NOT NULL,
  received_at    INTEGER NOT NULL,
  PRIMARY KEY (agent_id, sync_timestamp)
);

CREATE INDEX IF NOT EXISTS idx_janus_snapshots_history_received
  ON janus_snapshots_history (received_at);

-- Audit log for every sync attempt (success + failure). Pruned by the daily
-- retention cron. `agent_id` is nullable because 401 paths cannot resolve
-- an agent yet. `error` carries the validator's first failure message;
-- never the full payload (no PII).
CREATE TABLE IF NOT EXISTS janus_sync_log (
  received_at  INTEGER NOT NULL,
  agent_id     TEXT,
  status_code  INTEGER NOT NULL,
  error        TEXT
);

CREATE INDEX IF NOT EXISTS idx_janus_sync_log_received
  ON janus_sync_log (received_at);
