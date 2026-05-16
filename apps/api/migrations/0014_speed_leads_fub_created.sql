-- @file apps/api/migrations/0014_speed_leads_fub_created.sql
-- @purpose D1 schema migration 0014 — speed leads fub created.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Speed to lead: true FUB person creation time + smart-list membership snapshot.

PRAGMA foreign_keys = ON;

ALTER TABLE leads ADD COLUMN fub_created_at INTEGER;

CREATE TABLE IF NOT EXISTS speed_leads_list_members (
  fub_person_id INTEGER NOT NULL,
  list_id       INTEGER NOT NULL,
  synced_at     INTEGER NOT NULL,
  PRIMARY KEY (fub_person_id, list_id)
);

CREATE INDEX IF NOT EXISTS idx_speed_leads_list_members_list
  ON speed_leads_list_members (list_id);
