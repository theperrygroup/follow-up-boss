-- @file apps/api/migrations/0017_call_audits_suspicious.sql
-- @purpose D1 schema migration 0017 — call audits suspicious.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Suspicious activity / metric gaming flags, ISA subject for rollups, penalty snapshots.

ALTER TABLE call_audits ADD COLUMN audit_subject_isa_user_id INTEGER;

ALTER TABLE call_audits ADD COLUMN suspicious_activity INTEGER NOT NULL DEFAULT 0
  CHECK (suspicious_activity IN (0, 1));

ALTER TABLE call_audits ADD COLUMN suspicious_reason TEXT;

ALTER TABLE call_audits ADD COLUMN suspicious_comment TEXT;

ALTER TABLE call_audits ADD COLUMN suspicious_flagged_at TEXT;

ALTER TABLE call_audits ADD COLUMN suspicious_flagged_by TEXT;

ALTER TABLE call_audits ADD COLUMN suspicious_penalty_applied INTEGER NOT NULL DEFAULT 0
  CHECK (suspicious_penalty_applied >= 0 AND suspicious_penalty_applied <= 15);

ALTER TABLE call_audits ADD COLUMN rolling_suspicious_rate_7d REAL
  CHECK (rolling_suspicious_rate_7d IS NULL OR (rolling_suspicious_rate_7d >= 0 AND rolling_suspicious_rate_7d <= 1));

ALTER TABLE call_audits ADD COLUMN rolling_suspicious_penalty_applied INTEGER NOT NULL DEFAULT 0
  CHECK (rolling_suspicious_penalty_applied >= 0 AND rolling_suspicious_penalty_applied <= 20);

ALTER TABLE call_audits ADD COLUMN suspicious_escalation_status TEXT
  CHECK (
    suspicious_escalation_status IS NULL
    OR suspicious_escalation_status IN ('under_review', 'high_risk_manipulation')
  );

CREATE INDEX IF NOT EXISTS idx_call_audits_isa_updated
  ON call_audits (audit_subject_isa_user_id, updated_at);
