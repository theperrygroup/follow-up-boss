-- @file apps/api/migrations/0007_quality_stage_catalog.sql
-- @purpose D1 schema migration 0007 — quality stage catalog.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0007_quality_stage_catalog.sql
--
-- Catalog of stages used by the Transfer Quality funnel
-- (`/api/stats/quality-funnel`). The dashboard renders a horizontal
-- funnel of stages — some are "verified" (we have real signal in our
-- D1 dataset and can compute a count), others are "pending" (the
-- stage is part of the operational story but the signal isn't
-- ingested yet, so the UI shows a "Pending FUB ingestion" badge
-- instead of a fake number).
--
-- Keeping the catalog in a table (rather than a hard-coded TS
-- array) means we can:
--   * extend the funnel without redeploying — flip a row from
--     `pending` to `verified` and the dashboard picks it up.
--   * teach managers and engineers about the funnel from the same
--     surface (label, hint, source).
--
-- The seed below matches the 12-stage list from the audit plan: 4
-- verified stages we can compute today from `tag_events`,
-- `transfer_events`, and `calls`, and 8 placeholder stages whose
-- data will land via future FUB ingestion work.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS quality_stages (
  -- Position in the funnel, 1-based.
  ord            INTEGER PRIMARY KEY,
  -- Stable identifier used by the API and frontend to look the
  -- stage up. Lowercase + snake_case.
  key            TEXT NOT NULL UNIQUE,
  -- Human-friendly display label.
  label          TEXT NOT NULL,
  -- 'verified' = real query implemented; 'pending' = placeholder.
  status         TEXT NOT NULL CHECK (status IN ('verified','pending')),
  -- One-sentence description shown in the funnel tooltip.
  hint           TEXT NOT NULL,
  -- Where the count comes from. For verified stages, the route
  -- handler maps the key to a concrete SQL query; for pending
  -- stages this is a free-text description of the future signal.
  source         TEXT NOT NULL
);

INSERT INTO quality_stages (ord, key, label, status, hint, source) VALUES
  (1, 'transfer_made',         'Transfer made',         'verified',
    'ISA tagged the lead with ISA_TRANSFER_SUCCESSFUL.',
    'tag_events.tag = ISA_TRANSFER_SUCCESSFUL'),
  (2, 'connected_to_agent',    'Connected to agent',    'verified',
    'A receiving agent was attached to the transfer event.',
    'transfer_events.transferred_to_agent_id IS NOT NULL'),
  (3, 'accepted_by_agent',     'Accepted by agent',     'verified',
    'Transfer event reached resolved status (agent took the lead).',
    'transfer_events.status = resolved'),
  (4, 'qualifying_call',       'Qualifying call',       'verified',
    'At least one linked call exceeded the configurable minimum duration.',
    'calls.duration_seconds >= settings.minCallDurationSeconds'),
  (5, 'appointment_set',       'Appointment set',       'pending',
    'Agent (or ISA) booked an appointment with the lead.',
    'Pending FUB ingestion: appointments / calendar events.'),
  (6, 'appointment_held',      'Appointment held',      'pending',
    'Appointment actually took place (vs. cancelled/no-show).',
    'Pending FUB ingestion: appointment outcome status.'),
  (7, 'opportunity_created',   'Opportunity created',   'pending',
    'A FUB deal/opportunity was opened from the lead.',
    'Pending FUB ingestion: deals/opportunities feed.'),
  (8, 'in_contract',           'In contract',           'pending',
    'Deal moved to under-contract status.',
    'Pending FUB ingestion: deals stage transitions.'),
  (9, 'inspection_complete',   'Inspection complete',   'pending',
    'Inspection contingency cleared.',
    'Pending FUB ingestion: deal milestones.'),
  (10, 'closed_deal',          'Closed deal',           'pending',
    'Deal closed / commission earned.',
    'Pending FUB ingestion: deals.closed_at.'),
  (11, 'gross_commission',     'Gross commission',      'pending',
    'GCI attributable to this transfer.',
    'Pending FUB ingestion: deal commission_value.'),
  (12, 'reactivated',          'Reactivated lead',      'pending',
    'Closed-lost lead later re-entered an active workflow.',
    'Pending FUB ingestion: lead lifecycle re-open events.')
ON CONFLICT(ord) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_quality_stages_status
  ON quality_stages (status);
