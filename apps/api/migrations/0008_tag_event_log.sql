-- @file apps/api/migrations/0008_tag_event_log.sql
-- @purpose D1 schema migration 0008 — tag event log.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0008_tag_event_log.sql
-- Append-only event log for ISA tag applications. Distinct from `tag_events`,
-- which is now a CURRENT-STATE table (one row per (tag, fub_person_id),
-- enforced by `idx_tag_events_tag_person` from migration 0005). The state
-- table is the right shape for "is this lead currently working?" but is
-- structurally wrong for "how many leads were tagged ISA-Working today?":
-- when FUB automation removes-then-re-adds a tag, the state row gets
-- DELETEd by `applyTagRemovalDiff` and then INSERTed fresh by
-- `processPersonTagsChange`, so the new `occurred_at` is "today" even
-- though the lead has been in this state for weeks. The dashboard
-- previously counted that as today's activity.
--
-- This table fixes the semantic by recording every ISA-tag observation
-- the Worker sees, and the dashboard date-range KPIs read it via
-- `MIN(occurred_at) GROUP BY (tag, fub_person_id)` so re-applies after
-- a removal cannot inflate the count: the FIRST application wins.
--
-- The partial UNIQUE on `event_id` makes the log idempotent against FUB
-- webhook retries (same `eventId` redelivered) without blocking
-- legitimate same-(tag, person) events that happen to share a NULL
-- `event_id` (backfill rows). A retry of a real webhook will be a no-op,
-- but two different FUB events for the same (tag, person) -- e.g. a
-- remove-then-readd cycle -- both land as separate rows, which is what
-- a true event log requires.

CREATE TABLE IF NOT EXISTS tag_event_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tag           TEXT NOT NULL,
  fub_person_id INTEGER NOT NULL,
  isa_user_id   INTEGER,
  occurred_at   TEXT NOT NULL,
  event_id      TEXT,
  source        TEXT NOT NULL CHECK (source IN ('webhook','backfill_webhook_log','backfill_tag_events')),
  raw_json      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tel_tag_person_time
  ON tag_event_log (tag, fub_person_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tel_tag_time
  ON tag_event_log (tag, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tel_isa_time
  ON tag_event_log (isa_user_id, occurred_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tel_event_id
  ON tag_event_log (tag, fub_person_id, event_id)
  WHERE event_id IS NOT NULL;
