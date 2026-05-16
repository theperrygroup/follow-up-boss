-- @file apps/api/migrations/0010_quality_funnel_stage_copy.sql
-- @purpose D1 schema migration 0010 — quality funnel stage copy.
-- @connections Prior migrations in sequence; Worker code in apps/api/src that reads affected tables
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed 2026-05-15
--

-- Align funnel catalog copy with verified-stage semantics (anchor join + pending labels).

UPDATE quality_stages SET
  hint = 'First occurrence of ISA_TRANSFER_SUCCESSFUL in tag_event_log for the selected range (same contract as KPI tiles).',
  source = 'tag_event_log first_occurrence, tag = ISA_TRANSFER_SUCCESSFUL'
WHERE key = 'transfer_made';

UPDATE quality_stages SET
  label = 'Receiving agent assigned',
  hint = 'FUB assignedUserId changed to a receiving agent (transfer_events resolved; transferred_to_agent_id set).',
  source = 'transfer_events.transferred_to_agent_id after resolveTransfer / sweepMonitoring'
WHERE key = 'connected_to_agent';

UPDATE quality_stages SET
  hint = 'Same anchored transfer event as above with status resolved (and QA gate if enabled).',
  source = 'transfer_events.status = resolved (+ optional qa_status)'
WHERE key = 'accepted_by_agent';

UPDATE quality_stages SET
  hint = 'Linked call on the accepted transfer_event with duration ≥ settings.minCallDurationSeconds.',
  source = 'calls.transfer_event_id → transfer_events; MAX(duration_seconds)'
WHERE key = 'qualifying_call';

UPDATE quality_stages SET
  hint = 'Stage not implemented in Worker yet — requires future FUB appointments/deals ingestion into D1.',
  source = 'Not tracked in dashboard yet (future FUB ingestion)'
WHERE key IN (
  'appointment_set', 'appointment_held', 'opportunity_created', 'in_contract',
  'inspection_complete', 'closed_deal', 'gross_commission', 'reactivated'
);
