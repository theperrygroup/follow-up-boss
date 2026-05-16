-- @file apps/api/migrations/0001_init.sql
-- @purpose D1 schema migration 0001 — init.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0001_init.sql
-- Schema for the FUB ISA dashboard.
-- Times stored as ISO-8601 strings in UTC (e.g. "2026-04-25T20:34:00Z").

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS isas (
  fub_user_id   INTEGER PRIMARY KEY,
  name          TEXT,
  email         TEXT,
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS leads (
  fub_person_id              INTEGER PRIMARY KEY,
  phone                      TEXT,
  email                      TEXT,
  source                     TEXT,
  source_id                  INTEGER,
  lead_url                   TEXT,
  last_seen_assigned_user_id INTEGER,
  tag_state_json             TEXT NOT NULL DEFAULT '[]',
  updated_at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tag_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tag           TEXT NOT NULL,
  fub_person_id INTEGER NOT NULL,
  isa_user_id   INTEGER,
  occurred_at   TEXT NOT NULL,
  raw_json      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tag_events_tag_time
  ON tag_events (tag, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tag_events_isa_time
  ON tag_events (isa_user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tag_events_person_time
  ON tag_events (fub_person_id, occurred_at);

CREATE TABLE IF NOT EXISTS transfer_events (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  fub_person_id            INTEGER NOT NULL,
  isa_user_id              INTEGER,
  transferred_at           TEXT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'monitoring'
    CHECK (status IN ('monitoring','resolved','stale')),
  transferred_to_agent_id  INTEGER,
  agent_assigned_at        TEXT,
  lead_snapshot_json       TEXT NOT NULL,
  monitor_until            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transfer_events_isa_time
  ON transfer_events (isa_user_id, transferred_at);
CREATE INDEX IF NOT EXISTS idx_transfer_events_status
  ON transfer_events (status, monitor_until);
CREATE INDEX IF NOT EXISTS idx_transfer_events_person_time
  ON transfer_events (fub_person_id, transferred_at);

CREATE TABLE IF NOT EXISTS calls (
  fub_call_id        INTEGER PRIMARY KEY,
  fub_person_id      INTEGER NOT NULL,
  transfer_event_id  INTEGER,
  called_at          TEXT NOT NULL,
  duration_seconds   INTEGER NOT NULL DEFAULT 0,
  outcome            TEXT,
  is_incoming        INTEGER NOT NULL DEFAULT 0 CHECK (is_incoming IN (0, 1)),
  recording_url      TEXT,
  raw_json           TEXT NOT NULL,
  FOREIGN KEY (transfer_event_id) REFERENCES transfer_events(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_calls_person_time
  ON calls (fub_person_id, called_at);
CREATE INDEX IF NOT EXISTS idx_calls_transfer
  ON calls (transfer_event_id);

CREATE TABLE IF NOT EXISTS webhook_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  event         TEXT NOT NULL,
  event_id      TEXT,
  signature_ok  INTEGER NOT NULL DEFAULT 0 CHECK (signature_ok IN (0, 1)),
  received_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  body_json     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_log_event_time
  ON webhook_log (event, received_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_webhook_log_event_id
  ON webhook_log (event, event_id) WHERE event_id IS NOT NULL;
