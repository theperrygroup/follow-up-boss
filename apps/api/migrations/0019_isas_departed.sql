-- @file apps/api/migrations/0019_isas_departed.sql
-- @purpose D1 schema migration 0019 — departed ISA roster state for current-work vs historical KPI retention.
-- @connections apps/api/src/routes/isas.ts, apps/api/src/routes/events.ts, apps/web ManageIsasModal + LiveFeed
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-19
--

-- Manual operator flag: when set on an active ISA row, the user is hidden from
-- current-work feeds (Live activity, default roster) but remains in historical
-- KPI / leaderboard queries that only gate on isas.active = 1.

ALTER TABLE isas ADD COLUMN departed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_isas_active_departed
  ON isas (active, departed_at);
