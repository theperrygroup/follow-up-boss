-- 0002_default_isas_inactive.sql
-- Clean-slate migration for the manual ISA picker.
-- Deactivates every row in `isas` so the dashboard ISA dropdown starts empty.
-- Operators then opt users in from the "Manage ISAs" modal.
--
-- Skip this migration if you'd rather start with everyone active and
-- uncheck unwanted users in the modal.

UPDATE isas SET active = 0;
