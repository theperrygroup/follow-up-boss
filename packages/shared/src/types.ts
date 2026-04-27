import type { IsaTag } from "./tags.js";

export type Granularity = "hour" | "day";

export type TransferStatus = "monitoring" | "resolved" | "stale";
export type TransferQaStatus = "pending" | "approved" | "rejected";

export interface IsaRow {
  fub_user_id: number;
  name: string | null;
  email: string | null;
  active: 0 | 1;
  created_at: string;
}

export interface LeadRow {
  fub_person_id: number;
  phone: string | null;
  email: string | null;
  source: string | null;
  source_id: number | null;
  lead_url: string | null;
  last_seen_assigned_user_id: number | null;
  updated_at: string;
}

export interface TagEventRow {
  id: number;
  tag: IsaTag;
  fub_person_id: number;
  isa_user_id: number | null;
  occurred_at: string;
  raw_json: string;
}

export interface TransferEventRow {
  id: number;
  fub_person_id: number;
  isa_user_id: number | null;
  transferred_at: string;
  status: TransferStatus;
  transferred_to_agent_id: number | null;
  agent_assigned_at: string | null;
  lead_snapshot_json: string;
  monitor_until: string;
  qa_status: TransferQaStatus;
  qa_status_at: string | null;
}

export interface CallRow {
  fub_call_id: number;
  fub_person_id: number;
  transfer_event_id: number | null;
  called_at: string;
  duration_seconds: number;
  outcome: string | null;
  is_incoming: 0 | 1;
  recording_url: string | null;
  raw_json: string;
}

export interface TransferStatBucket {
  bucket: string;
  isa_user_id: number | null;
  isa_name: string | null;
  count: number;
}

export interface LeaderboardRow {
  isa_user_id: number;
  isa_name: string | null;
  successful: number;
  attempted_unavailable: number;
  unsuccessful: number;
  working: number;
  recycled: number;
  viewed: number;
  total_touches: number;
}

export interface AgentReceiveLeaderboardRow {
  agent_user_id: number;
  agent_name: string | null;
  transfers_received: number;
}

export interface LeaderboardResponse {
  from: string;
  to: string;
  rows: LeaderboardRow[];
  agent_rows: AgentReceiveLeaderboardRow[];
}

export interface KpiSummary {
  from: string;
  to: string;
  successful: number;
  attempted_unavailable: number;
  unsuccessful: number;
  working: number;
  recycled: number;
  viewed: number;
  unique_leads_touched: number;
  active_isas: number;
}

/**
 * Outcome of a manual `POST /api/admin/reconcile-tags` run. Mirrors the
 * report the CLI script (`apps/api/scripts/backfill-tag-events.mjs`) prints
 * so the dashboard panel can show the same numbers.
 */
export interface ReconcileResult {
  durationMs: number;
  fubApiCalls: number;
  isasInserted: number;
  leadsInserted: number;
  leadsTagStateSeeded: number;
  leadsTagStatePreserved: number;
  tagEventsCandidates: number;
  tagEventsAlreadyPresent: number;
  tagEventsInserted: number;
  tagEventsGhostsDeleted: number;
  ghostsByTag: Record<string, number[]>;
  proxyHistogram: {
    lastActivity: number;
    updated: number;
    created: number;
    now: number;
  };
}

export interface TransferEventDetail {
  id: number;
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  transferred_at: string;
  status: TransferStatus;
  transferred_to_agent_id: number | null;
  transferred_to_agent_name: string | null;
  agent_assigned_at: string | null;
  monitor_until: string;
  qa_status: TransferQaStatus;
  qa_status_at: string | null;
  lead: {
    phone: string | null;
    email: string | null;
    source: string | null;
    lead_url: string | null;
  };
  calls: Array<{
    fub_call_id: number;
    called_at: string;
    duration_seconds: number;
    outcome: string | null;
    is_incoming: 0 | 1;
    recording_url: string | null;
  }>;
}
