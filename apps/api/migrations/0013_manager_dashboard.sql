-- @file apps/api/migrations/0013_manager_dashboard.sql
-- @purpose D1 schema migration 0013 — manager dashboard.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Manager dashboard: additive columns + rollup / inference tables.
-- Existing tables keep prior columns; ALTER runs once per environment (Wrangler migration ledger).

PRAGMA foreign_keys = ON;

-- calls (0001_init): had fub_person_id, called_at, duration_seconds, is_incoming — no person_id/call_type/created_at/duration aliases.
ALTER TABLE calls ADD COLUMN duration INTEGER;
ALTER TABLE calls ADD COLUMN call_type TEXT;
ALTER TABLE calls ADD COLUMN created_at TEXT;
ALTER TABLE calls ADD COLUMN person_id INTEGER;

-- leads: first-touch call timestamp + created-at for speed-to-lead (Unix seconds).
ALTER TABLE leads ADD COLUMN first_call_time INTEGER;
ALTER TABLE leads ADD COLUMN created_at INTEGER;

-- fub_appointments (0011): link outbound attribution from calls.
ALTER TABLE fub_appointments ADD COLUMN attributed_call_id INTEGER REFERENCES calls(fub_call_id);

-- isa_outbound_messages (0012): direction + user_id mirror for manager channel stats.
ALTER TABLE isa_outbound_messages ADD COLUMN direction TEXT;
ALTER TABLE isa_outbound_messages ADD COLUMN user_id INTEGER;

CREATE TABLE IF NOT EXISTS hourly_stats (
  hour_bucket TEXT NOT NULL,
  isa_id INTEGER NOT NULL,
  dials INTEGER NOT NULL DEFAULT 0,
  conversations INTEGER NOT NULL DEFAULT 0,
  transfers INTEGER NOT NULL DEFAULT 0,
  talk_time_seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour_bucket, isa_id)
);

CREATE TABLE IF NOT EXISTS dashboard_counters (
  metric_name TEXT PRIMARY KEY,
  metric_value INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER
);

-- appointment_id references fub_appointments.fub_appointment_id (PK column name in 0011).
CREATE TABLE IF NOT EXISTS appointment_attendance (
  appointment_id INTEGER PRIMARY KEY REFERENCES fub_appointments(fub_appointment_id),
  person_id INTEGER,
  showed INTEGER NOT NULL DEFAULT 0 CHECK (showed IN (0, 1)),
  inferred_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_appt_att_person ON appointment_attendance(person_id);
CREATE INDEX IF NOT EXISTS idx_appt_att_inferred ON appointment_attendance(inferred_at);
