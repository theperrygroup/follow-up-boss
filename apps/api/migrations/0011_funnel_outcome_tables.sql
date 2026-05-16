-- @file apps/api/migrations/0011_funnel_outcome_tables.sql
-- @purpose D1 schema migration 0011 — funnel outcome tables.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Transfer & handoff performance funnel: outcome ingestion tables.
--
-- See `apps/api/src/services/transfer-handoff-funnel.ts` and the ADR
-- "Transfer & handoff performance funnel replaces transfer quality funnel"
-- in `memory-bank/decisions.md`. These tables are **append/upsert** mirrors
-- of the canonical FUB resources we now consume via webhook + cron backfill:
--   - `fub_appointments` <- appointmentsCreated/Updated
--   - `fub_deals`         <- dealsCreated/Updated
--   - `lead_stage_events` <- peopleStageUpdated (append-only history)
--   - `lead_assignments`  <- assignment changes detected from peopleUpdated
--
-- The three `*_map` tables (`pipeline_stage_map`, `lead_stage_map`,
-- `appointment_outcome_map`) are manager-editable catalogs that translate
-- raw FUB ids/names into the funnel's canonical `stage_class` /
-- `outcome_class` taxonomy (e.g. `pipeline_stage_id=4123 -> 'in_contract'`).
-- Unmapped ids surface as funnel warnings; they never silently advance a
-- person to a downstream stage.

CREATE TABLE IF NOT EXISTS fub_appointments (
  fub_appointment_id   INTEGER PRIMARY KEY,
  fub_person_id        INTEGER NOT NULL,
  type_id              INTEGER,
  outcome_id           INTEGER,
  outcome_class        TEXT,
  starts_at            TEXT NOT NULL,
  ends_at              TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  raw_json             TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fub_appointments_person_time
  ON fub_appointments (fub_person_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fub_appointments_outcome
  ON fub_appointments (outcome_class);

CREATE TABLE IF NOT EXISTS fub_deals (
  fub_deal_id          INTEGER PRIMARY KEY,
  fub_person_id        INTEGER NOT NULL,
  pipeline_id          INTEGER,
  pipeline_stage_id    INTEGER,
  pipeline_stage_class TEXT,
  status               TEXT,
  commission_value     REAL,
  closed_at            TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  raw_json             TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fub_deals_person_time
  ON fub_deals (fub_person_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fub_deals_stage
  ON fub_deals (pipeline_stage_id);
CREATE INDEX IF NOT EXISTS idx_fub_deals_stage_class
  ON fub_deals (pipeline_stage_class);

CREATE TABLE IF NOT EXISTS lead_stage_events (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  fub_person_id        INTEGER NOT NULL,
  from_stage           TEXT,
  to_stage             TEXT NOT NULL,
  to_stage_class       TEXT,
  occurred_at          TEXT NOT NULL,
  event_id             TEXT,
  raw_json             TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_stage_events_person_time
  ON lead_stage_events (fub_person_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_lead_stage_events_class
  ON lead_stage_events (to_stage_class);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lead_stage_events_event_id
  ON lead_stage_events (event_id) WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_assignments (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  fub_person_id        INTEGER NOT NULL,
  assigned_user_id     INTEGER,
  previous_user_id     INTEGER,
  changed_at           TEXT NOT NULL,
  source               TEXT NOT NULL DEFAULT 'peopleUpdated'
);

CREATE INDEX IF NOT EXISTS idx_lead_assignments_person_time
  ON lead_assignments (fub_person_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_lead_assignments_assignee
  ON lead_assignments (assigned_user_id);

CREATE TABLE IF NOT EXISTS pipeline_stage_map (
  pipeline_stage_id    INTEGER PRIMARY KEY,
  pipeline_id          INTEGER,
  stage_class          TEXT NOT NULL DEFAULT 'unmapped',
  display_label        TEXT,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS lead_stage_map (
  stage_name           TEXT PRIMARY KEY,
  stage_class          TEXT NOT NULL DEFAULT 'unmapped',
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS appointment_outcome_map (
  outcome_id           INTEGER PRIMARY KEY,
  outcome_class        TEXT NOT NULL DEFAULT 'unmapped',
  display_label        TEXT,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Default lead-stage class hints for typical FUB out-of-the-box stages.
-- Manager can override later via /api/admin/funnel-maps/lead-stage. These
-- defaults align "Under Contract"-style stages to `in_contract` so that
-- teams without FUB Deals still get stage 8 + 10 when they keep a clean
-- Lead Stage workflow. ON CONFLICT DO NOTHING leaves manual edits intact
-- if the migration is re-applied.
INSERT INTO lead_stage_map (stage_name, stage_class) VALUES
  ('Under Contract', 'in_contract'),
  ('Pending', 'in_contract'),
  ('Contract', 'in_contract'),
  ('Closed', 'closed_won'),
  ('Sold', 'closed_won'),
  ('Won', 'closed_won'),
  ('Lost', 'closed_lost'),
  ('Trash', 'closed_lost'),
  ('Reactivated', 'reactivated'),
  ('Re-engaged', 'reactivated')
  ON CONFLICT(stage_name) DO NOTHING;
