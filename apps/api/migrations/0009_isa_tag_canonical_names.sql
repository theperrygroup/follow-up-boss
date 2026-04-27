-- 0009_isa_tag_canonical_names.sql
-- Renames legacy workflow tag strings in D1 to ALL-CAPS. Maps
-- TRANSFERRED TO AGENT → ISA-HANDOFF. Run `migrate-isa-tag-json.mjs`
-- afterwards to rewrite `leads.tag_state_json`.

UPDATE tag_events SET tag = 'ISA-VIEWED' WHERE tag = 'ISA-Viewed';
UPDATE tag_events SET tag = 'ISA-WORKING' WHERE tag = 'ISA-Working';
UPDATE tag_events SET tag = 'ISA-RECYCLE' WHERE tag = 'ISA-Recycle';
UPDATE tag_events SET tag = 'ISA-HANDOFF' WHERE tag = 'TRANSFERRED TO AGENT';

UPDATE tag_event_log SET tag = 'ISA-VIEWED' WHERE tag = 'ISA-Viewed';
UPDATE tag_event_log SET tag = 'ISA-WORKING' WHERE tag = 'ISA-Working';
UPDATE tag_event_log SET tag = 'ISA-RECYCLE' WHERE tag = 'ISA-Recycle';
UPDATE tag_event_log SET tag = 'ISA-HANDOFF' WHERE tag = 'TRANSFERRED TO AGENT';
