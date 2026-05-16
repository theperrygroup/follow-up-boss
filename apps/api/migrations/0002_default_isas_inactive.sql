-- @file apps/api/migrations/0002_default_isas_inactive.sql
-- @purpose D1 schema migration 0002 — default isas inactive.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0002_default_isas_inactive.sql
-- Clean-slate migration for the manual ISA picker.
-- Deactivates every row in `isas` so the dashboard ISA dropdown starts empty.
-- Operators then opt users in from the "Manage ISAs" modal.
--
-- Skip this migration if you'd rather start with everyone active and
-- uncheck unwanted users in the modal.

UPDATE isas SET active = 0;
