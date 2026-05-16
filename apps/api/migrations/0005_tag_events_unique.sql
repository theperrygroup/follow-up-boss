-- @file apps/api/migrations/0005_tag_events_unique.sql
-- @purpose D1 schema migration 0005 — tag events unique.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0005_tag_events_unique.sql
-- Collapse duplicate (tag, fub_person_id) rows that crept in from concurrent
-- peopleTagsCreated deliveries (two FUB webhook fires for the same tag a few
-- seconds apart, both reading an empty tag_state_json baseline before either
-- had committed its lead upsert -- a classic read-modify-write race in the
-- Worker). For each duplicate group we keep the row with the highest id,
-- which on this database also corresponds to the latest occurred_at because
-- tag_events.id is autoincrement and webhook deliveries arrive monotonically.
DELETE FROM tag_events
WHERE id NOT IN (
  SELECT MAX(id) FROM tag_events GROUP BY tag, fub_person_id
);

-- Enforce one row per (tag, fub_person_id) so future duplicates -- whether
-- from race conditions, FUB webhook retries, or re-running the historical
-- backfill -- are eliminated at the storage layer rather than relying on
-- application-level dedupe.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tag_events_tag_person
  ON tag_events (tag, fub_person_id);
