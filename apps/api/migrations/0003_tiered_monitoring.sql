-- @file apps/api/migrations/0003_tiered_monitoring.sql
-- @purpose D1 schema migration 0003 — tiered monitoring.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0003_tiered_monitoring.sql
-- Adds per-row scheduling so the sweep can apply a tiered cadence
-- (1 min / 5 min / 10 min) inside a 60-minute primary window plus a
-- single 6-hour recheck before terminal stale.

ALTER TABLE transfer_events ADD COLUMN next_check_at TEXT;

ALTER TABLE transfer_events ADD COLUMN monitor_phase TEXT NOT NULL DEFAULT 'primary';

CREATE INDEX IF NOT EXISTS idx_transfer_events_due
  ON transfer_events (status, next_check_at);

-- Backfill in-flight rows so they get picked up on the next cron tick
-- under the new schedule. monitor_until is left untouched as the
-- 60-minute primary boundary (see sweepMonitoring for transition logic).
UPDATE transfer_events
SET next_check_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    monitor_phase = 'primary'
WHERE status = 'monitoring';
