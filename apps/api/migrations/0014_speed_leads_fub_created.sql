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
