-- @file apps/api/migrations/0009_isa_tag_canonical_names.sql
-- @purpose D1 schema migration 0009 — isa tag canonical names.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0009_isa_tag_canonical_names.sql
-- Renames legacy workflow tag strings in D1 to ALL-CAPS. Maps
-- TRANSFERRED TO AGENT → ISA-HANDOFF. Run `migrate-isa-tag-json.mjs`
-- afterwards to rewrite `leads.tag_state_json`.
--
-- If a lead already has both legacy and canonical spellings, DELETE the
-- legacy row(s) first so UPDATE does not violate UNIQUE(tag, fub_person_id).

DELETE FROM tag_events WHERE tag = 'ISA-Viewed' AND fub_person_id IN (SELECT fub_person_id FROM tag_events WHERE tag = 'ISA-VIEWED');
DELETE FROM tag_events WHERE tag = 'ISA-Working' AND fub_person_id IN (SELECT fub_person_id FROM tag_events WHERE tag = 'ISA-WORKING');
DELETE FROM tag_events WHERE tag = 'ISA-Recycle' AND fub_person_id IN (SELECT fub_person_id FROM tag_events WHERE tag = 'ISA-RECYCLE');
DELETE FROM tag_events WHERE tag = 'TRANSFERRED TO AGENT' AND fub_person_id IN (SELECT fub_person_id FROM tag_events WHERE tag = 'ISA-HANDOFF');

DELETE FROM tag_event_log WHERE tag = 'ISA-Viewed' AND fub_person_id IN (SELECT fub_person_id FROM tag_event_log WHERE tag = 'ISA-VIEWED');
DELETE FROM tag_event_log WHERE tag = 'ISA-Working' AND fub_person_id IN (SELECT fub_person_id FROM tag_event_log WHERE tag = 'ISA-WORKING');
DELETE FROM tag_event_log WHERE tag = 'ISA-Recycle' AND fub_person_id IN (SELECT fub_person_id FROM tag_event_log WHERE tag = 'ISA-RECYCLE');
DELETE FROM tag_event_log WHERE tag = 'TRANSFERRED TO AGENT' AND fub_person_id IN (SELECT fub_person_id FROM tag_event_log WHERE tag = 'ISA-HANDOFF');

UPDATE tag_events SET tag = 'ISA-VIEWED' WHERE tag = 'ISA-Viewed';
UPDATE tag_events SET tag = 'ISA-WORKING' WHERE tag = 'ISA-Working';
UPDATE tag_events SET tag = 'ISA-RECYCLE' WHERE tag = 'ISA-Recycle';
UPDATE tag_events SET tag = 'ISA-HANDOFF' WHERE tag = 'TRANSFERRED TO AGENT';

UPDATE tag_event_log SET tag = 'ISA-VIEWED' WHERE tag = 'ISA-Viewed';
UPDATE tag_event_log SET tag = 'ISA-WORKING' WHERE tag = 'ISA-Working';
UPDATE tag_event_log SET tag = 'ISA-RECYCLE' WHERE tag = 'ISA-Recycle';
UPDATE tag_event_log SET tag = 'ISA-HANDOFF' WHERE tag = 'TRANSFERRED TO AGENT';
