-- @file apps/api/migrations/0018_call_audits_transition_quality.sql
-- @purpose D1 schema migration 0018 — call audits transition quality.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Transition Quality replaces separate Handoff + Transfer scored dimensions.
-- Legacy columns score_handoff / score_transfer retained for forensics.

ALTER TABLE call_audits ADD COLUMN score_transition_quality INTEGER
  CHECK (score_transition_quality IS NULL OR (score_transition_quality >= 1 AND score_transition_quality <= 5));

ALTER TABLE call_audits ADD COLUMN comment_transition_quality TEXT;

-- Backfill: average of handoff + transfer when both set (rounded to nearest 1–5); else single non-null; else null.
UPDATE call_audits
SET score_transition_quality = CASE
  WHEN score_handoff IS NOT NULL AND score_transfer IS NOT NULL THEN
    CASE
      WHEN ROUND((score_handoff + score_transfer) / 2.0) < 1 THEN 1
      WHEN ROUND((score_handoff + score_transfer) / 2.0) > 5 THEN 5
      ELSE CAST(ROUND((score_handoff + score_transfer) / 2.0) AS INTEGER)
    END
  WHEN score_handoff IS NOT NULL THEN score_handoff
  WHEN score_transfer IS NOT NULL THEN score_transfer
  ELSE NULL
END
WHERE score_transition_quality IS NULL;
