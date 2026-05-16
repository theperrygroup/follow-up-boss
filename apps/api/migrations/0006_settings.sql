-- @file apps/api/migrations/0006_settings.sql
-- @purpose D1 schema migration 0006 — settings.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0006_settings.sql
-- Server-side dashboard settings layer. Single key/value table so every chart,
-- leaderboard, and tooltip can read the same threshold, smoothing window, and
-- min-call-duration values. Defaults are seeded inline so a fresh database
-- behaves identically to a long-running one.
--
-- Read order (apps/api/src/routes/settings.ts):
--   1. SELECT all rows from `settings`.
--   2. Merge into the static defaults exported from
--      `packages/shared/src/dashboard-config.ts`.
--   3. Return a fully-resolved `DashboardSettings` object.
--
-- This means a missing row falls back to the shared default and an admin can
-- override any subset via PUT without re-pushing all values.

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by  TEXT
);

INSERT INTO settings (key, value_json) VALUES
  ('thresholds', json_object(
    'minDailyTransfers', 3,
    'targetDailyTransfers', 5,
    'stretchDailyTransfers', 8,
    'exceptionalDailyTransfers', 10
  )),
  ('rollingAverageWindows', json_object(
    'hour', 6,
    'day', 7,
    'week', 4,
    'month', 3
  )),
  ('minCallDurationSeconds', json('60')),
  ('qaApprovedRequiredForFunnel', json('false'))
ON CONFLICT(key) DO NOTHING;
