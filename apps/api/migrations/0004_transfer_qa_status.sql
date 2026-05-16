-- @file apps/api/migrations/0004_transfer_qa_status.sql
-- @purpose D1 schema migration 0004 — transfer qa status.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- 0004_transfer_qa_status.sql
-- Adds human QA review status for per-transfer call audit outcomes.

ALTER TABLE transfer_events
ADD COLUMN qa_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (qa_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE transfer_events
ADD COLUMN qa_status_at TEXT;

CREATE INDEX IF NOT EXISTS idx_transfer_events_qa_status_time
  ON transfer_events (qa_status, transferred_at);
