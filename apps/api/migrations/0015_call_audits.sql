-- @file apps/api/migrations/0015_call_audits.sql
-- @purpose D1 schema migration 0015 — call audits.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- ISA call QA audits (one row per FUB outbound call id).

CREATE TABLE IF NOT EXISTS call_audits (
  fub_call_id INTEGER PRIMARY KEY REFERENCES calls(fub_call_id) ON DELETE CASCADE,
  auditor_email TEXT NOT NULL,
  feed_context TEXT NOT NULL CHECK (feed_context IN ('live', 'historical')),
  opened_from_tag_event_id INTEGER,
  call_called_at TEXT,
  score_qualification INTEGER
    CHECK (score_qualification IS NULL OR (score_qualification >= 1 AND score_qualification <= 5)),
  accent_qualification TEXT,
  comment_qualification TEXT,
  score_handoff INTEGER
    CHECK (score_handoff IS NULL OR (score_handoff >= 1 AND score_handoff <= 5)),
  accent_handoff TEXT,
  comment_handoff TEXT,
  score_transfer INTEGER
    CHECK (score_transfer IS NULL OR (score_transfer >= 1 AND score_transfer <= 5)),
  accent_transfer TEXT,
  comment_transfer TEXT,
  overall_comment TEXT,
  computed_final_score INTEGER NOT NULL DEFAULT 0
    CHECK (computed_final_score >= 0 AND computed_final_score <= 100),
  computed_final_rating TEXT NOT NULL DEFAULT 'high_risk'
    CHECK (computed_final_rating IN ('excellent', 'strong', 'needs_coaching', 'high_risk')),
  audit_status TEXT NOT NULL DEFAULT 'draft' CHECK (audit_status IN ('draft', 'complete')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_call_audits_status_updated
  ON call_audits (audit_status, updated_at);
