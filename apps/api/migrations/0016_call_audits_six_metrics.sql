-- @file apps/api/migrations/0016_call_audits_six_metrics.sql
-- @purpose D1 schema migration 0016 — call audits six metrics.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Call QA v2: six Likert metrics (no accent-outcome enums). Adds acceptable band.
-- Rebuilds table to replace computed_final_rating CHECK and drop legacy accent_* columns.

CREATE TABLE IF NOT EXISTS call_audits_new (
  fub_call_id INTEGER PRIMARY KEY REFERENCES calls(fub_call_id) ON DELETE CASCADE,
  auditor_email TEXT NOT NULL,
  feed_context TEXT NOT NULL CHECK (feed_context IN ('live', 'historical')),
  opened_from_tag_event_id INTEGER,
  call_called_at TEXT,
  score_qualification INTEGER
    CHECK (score_qualification IS NULL OR (score_qualification >= 1 AND score_qualification <= 5)),
  comment_qualification TEXT,
  score_handoff INTEGER
    CHECK (score_handoff IS NULL OR (score_handoff >= 1 AND score_handoff <= 5)),
  comment_handoff TEXT,
  score_transfer INTEGER
    CHECK (score_transfer IS NULL OR (score_transfer >= 1 AND score_transfer <= 5)),
  comment_transfer TEXT,
  score_accent_intelligibility INTEGER
    CHECK (score_accent_intelligibility IS NULL OR (score_accent_intelligibility >= 1 AND score_accent_intelligibility <= 5)),
  comment_accent_intelligibility TEXT,
  score_speaking_speed INTEGER
    CHECK (score_speaking_speed IS NULL OR (score_speaking_speed >= 1 AND score_speaking_speed <= 5)),
  comment_speaking_speed TEXT,
  score_sentiment INTEGER
    CHECK (score_sentiment IS NULL OR (score_sentiment >= 1 AND score_sentiment <= 5)),
  comment_sentiment TEXT,
  overall_comment TEXT,
  computed_final_score INTEGER NOT NULL DEFAULT 0
    CHECK (computed_final_score >= 0 AND computed_final_score <= 100),
  computed_final_rating TEXT NOT NULL DEFAULT 'high_risk'
    CHECK (computed_final_rating IN (
      'excellent', 'strong', 'acceptable', 'needs_coaching', 'high_risk'
    )),
  audit_status TEXT NOT NULL DEFAULT 'draft' CHECK (audit_status IN ('draft', 'complete')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO call_audits_new (
  fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
  score_qualification, comment_qualification,
  score_handoff, comment_handoff,
  score_transfer, comment_transfer,
  score_accent_intelligibility, comment_accent_intelligibility,
  score_speaking_speed, comment_speaking_speed,
  score_sentiment, comment_sentiment,
  overall_comment,
  computed_final_score, computed_final_rating, audit_status,
  created_at, updated_at
)
SELECT
  fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
  score_qualification, comment_qualification,
  score_handoff, comment_handoff,
  score_transfer, comment_transfer,
  NULL, NULL, NULL, NULL, NULL, NULL,
  overall_comment,
  0, 'high_risk', 'draft',
  created_at, updated_at
FROM call_audits;

DROP TABLE call_audits;
ALTER TABLE call_audits_new RENAME TO call_audits;

CREATE INDEX IF NOT EXISTS idx_call_audits_status_updated
  ON call_audits (audit_status, updated_at);
