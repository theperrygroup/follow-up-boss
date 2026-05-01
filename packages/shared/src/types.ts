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

/**
 * Response shape for `/api/stats/pace`. Every numeric field is a "transfers
 * per day" rate so hourly, daily, weekly, and monthly views are directly
 * comparable on the same axis. `null` slots mean "no observation" and must
 * be rendered as gaps -- the chart never interpolates.
 *
 * Layout:
 *   - `buckets`: stable, sorted bucket keys (DST-safe in `APP_TZ`).
 *   - `series[i].raw[j]`: ISA i's raw daily-pace at bucket j.
 *   - `series[i].smoothed[j]`: trailing rolling-mean (`smoothingWindow` buckets,
 *      clamped to 3–5 server-side from settings).
 *   - `series[i].trend[j]`: OLS-fit trendline value at bucket j.
 *   - `team.median[j]` / `p25[j]` / `p75[j]`: cross-sectional stats across
 *      ISAs at bucket j (active ISAs only; no historical phantoms).
 *   - `team.trend[j]`: trendline of the team-median series.
 *   - `thresholds`: copied from the active settings so the chart can render
 *      bands without an extra round-trip.
 */
export interface PaceSeries {
  isa_user_id: number;
  isa_name: string | null;
  raw: Array<number | null>;
  smoothed: Array<number | null>;
  trend: Array<number | null>;
  trendSlope: number | null;
}

export interface TeamPaceSeries {
  median: Array<number | null>;
  p25: Array<number | null>;
  p75: Array<number | null>;
  trend: Array<number | null>;
  trendSlope: number | null;
}

export interface PaceResponse {
  from: string;
  to: string;
  granularity: "hour" | "day";
  smoothingWindow: number;
  buckets: string[];
  series: PaceSeries[];
  team: TeamPaceSeries;
  thresholds: {
    minDailyTransfers: number;
    targetDailyTransfers: number;
    stretchDailyTransfers: number;
    exceptionalDailyTransfers: number;
  };
}

/**
 * Trend direction relative to the OLS slope of the smoothed
 * daily-pace series. Computed on the backend so the leaderboard,
 * sparkline arrows, and pace chart all agree.
 */
export type TrendDirection = "up" | "down" | "flat";

export interface LeaderboardRow {
  isa_user_id: number;
  isa_name: string | null;
  successful: number;
  attempted_unavailable: number;
  unsuccessful: number;
  working: number;
  recycled: number;
  viewed: number;
  handoff: number;
  total_touches: number;
  /**
   * Successful transfers / day, computed by dividing the row's
   * `successful` count by the number of calendar days in the visible
   * range (so it stays comparable across hour/day/week views). `null`
   * when the range is empty.
   */
  transfers_per_day: number | null;
  /**
   * `transfers_per_day / settings.thresholds.targetDailyTransfers`.
   * 1.0 == hitting target. `null` when the target is unset or the
   * daily pace is unknown.
   */
  pct_of_target: number | null;
  /** Slope of the OLS regression on the daily-pace series. */
  trend_slope: number | null;
  /** Discrete classification of `trend_slope` for fast UI badges. */
  trend_direction: TrendDirection | null;
  /**
   * Smoothed daily-pace samples, one per bucket of the active range,
   * rendered as a tiny sparkline next to the trend arrow. `null` slots
   * are gaps. Always aligned with `PaceResponse.buckets` so a future
   * tooltip can cross-reference the main chart.
   */
  sparkline: Array<number | null>;
}

/** How receiving-agent attribution was resolved for leaderboard aggregates. */
export type ReceivingAgentAttributionTier =
  | "confirmed"
  | "snapshot"
  | "inferred";

export interface AgentReceiveLeaderboardRow {
  agent_user_id: number;
  agent_name: string | null;
  transfers_received: number;
  /** Count attributed via resolved `transfer_events.transferred_to_agent_id`. */
  transfers_received_confirmed: number;
  /** Count attributed via snapshot (`lead_snapshot_json`) or lead fallback (`last_seen_assigned_user_id`). */
  transfers_received_inferred: number;
  /**
   * Share of this agent's `transfers_received` within total cohort-attributed volume (0..1).
   */
  pct_share_of_attributed: number | null;
  /**
   * Dominant tier when counts mix; lowest-trust tier present wins for the badge.
   */
  primary_attribution_tier: ReceivingAgentAttributionTier;
  /**
   * `transfers_received / daysInRange`. Mirrors the ISA leaderboard's
   * `transfers_per_day` so management can compare load on the receiving
   * side using the same units. `null` for empty ranges.
   */
  transfers_per_day: number | null;
  /**
   * Resolved transfers with an agent_id divided by all transfer_events
   * for this agent (resolved + monitoring + stale). `null` when no
   * transfer_events were attempted toward this agent in the window
   * (typical for historical rows that pre-date webhook coverage).
   */
  acceptance_rate: number | null;
  /** Slope of OLS regression on the receiving daily-pace series. */
  trend_slope: number | null;
  /** Discrete classification of `trend_slope`. */
  trend_direction: TrendDirection | null;
  /** Smoothed daily-pace samples, one per bucket. */
  sparkline: Array<number | null>;
}

/** Developer-facing diagnostics for receiving-agent leaderboard attribution (also shown lightly in UI when cohort > 0). */
export interface ReceivingAgentLeaderboardDiagnostics {
  /** `isaIds` query length; 0 means full roster scope (no chip filter). */
  selectedIsaFilterCount: number;
  /** Successful-transfer cohort size (`ISA_TRANSFER_SUCCESSFUL` first-in-range), aligned with reconciliation `isaGeneratedTotal`. */
  cohortTransferCount: number;
  tierConfirmedCount: number;
  tierSnapshotCount: number;
  tierInferredCount: number;
  unresolvedTransferCount: number;
  /** Distinct agents with ≥1 attributed transfer before top-% cut. */
  distinctAgentsBeforeCut: number;
  /** Rows returned after `min(N, 15, max(5, ceil(N * 0.10)))`. */
  displayedAgentRows: number;
  /** Human-readable rule, e.g. `min(N, 15, max(5, ceil(N * 0.10)))`. */
  topPercentCutoffRule: string;
  /** Sum of attributed transfers (excludes unresolved). */
  totalAttributedTransfers: number;
}

export interface LeaderboardResponse {
  from: string;
  to: string;
  rows: LeaderboardRow[];
  agent_rows: AgentReceiveLeaderboardRow[];
  agent_leaderboard_diagnostics?: ReceivingAgentLeaderboardDiagnostics;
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
  handoff: number;
  unique_leads_touched: number;
  active_isas: number;
}

/** Live transfer = first-occurrence of any ISA_TRANSFER_* tag; handoff = ISA-HANDOFF. */
export interface IsaOutcomesByIsa {
  isa_user_id: number;
  isa_name: string | null;
  live_transfer_firsts: number;
  handoff_firsts: number;
  /** `live / handoff`, or `null` if `handoff === 0`. */
  live_to_handoff_ratio: number | null;
}

export interface IsaOutcomesBySource {
  source: string | null;
  live_transfer_firsts: number;
  handoff_firsts: number;
  live_to_handoff_ratio: number | null;
}

export interface IsaOutcomesByAssignedUserProxy {
  last_seen_assigned_user_id: number | null;
  name: string | null;
  handoff_firsts: number;
  /** FUB assignment at ingest time; not a true “receiving agent” for handoff. */
  is_proxy: true;
}

export interface IsaOutcomesResponse {
  from: string;
  to: string;
  live_transfer_firsts: number;
  handoff_firsts: number;
  live_to_handoff_ratio: number | null;
  by_isa: IsaOutcomesByIsa[];
  by_source: IsaOutcomesBySource[];
  by_assigned_user_proxy: IsaOutcomesByAssignedUserProxy[];
}

/**
 * Outcome of a manual `POST /api/admin/reconcile-tags` run. Mirrors the
 * report the CLI script (`apps/api/scripts/backfill-tag-events.mjs`) prints
 * so the dashboard panel can show the same numbers.
 */
export interface ReconcileResult {
  durationMs: number;
  fubApiCalls: number;
  /** Distinct FUB assignee IDs that received an INSERT … ON CONFLICT upsert in this run (not necessarily new DB rows). */
  isasUpserted: number;
  leadsInserted: number;
  leadsTagStateSeeded: number;
  leadsTagStatePreserved: number;
  /**
   * Lead rows whose `tag_state_json` was rewritten after a ghost `tag_events`
   * delete so the stored list matches FUB (see reconcile service).
   */
  leadsTagStateGhostsRepaired: number;
  tagEventsCandidates: number;
  tagEventsAlreadyPresent: number;
  tagEventsInserted: number;
  tagEventsGhostsDeleted: number;
  /**
   * `tag_event_log` rows appended for new `tag_events` pairs, when no row
   * already existed for `(tag, fub_person_id)` in the log (0008+ KPI source).
   */
  tagEventLogAppended: number;
  ghostsByTag: Record<string, number[]>;
  proxyHistogram: {
    lastActivity: number;
    updated: number;
    created: number;
    now: number;
  };
}

/** Result of `POST /api/admin/backfill-transfer-events-from-log`. */
export interface TransferEventsBackfillResult {
  from: string;
  to: string;
  dryRun: boolean;
  restrictToActiveIsaRoster: boolean;
  /** Rows that qualify as tag-log successes missing a TE in the window. */
  candidates: number;
  /** Rows written when `apply` is true; always 0 on dry run. */
  inserted: number;
}

/**
 * Reconciliation between ISA-generated transfers (`ISA_TRANSFER_SUCCESSFUL`
 * first-occurrence row in `tag_event_log`) and Agent-received transfers (resolved
 * `transfer_events` rows). The two sources never quite line up because:
 *   - some tag events fire before the matching `transfer_events` row is
 *     monitored to `resolved` (still in flight);
 *   - some tag events have no `transfer_events` row at all (pre-webhook
 *     historical rows; user manually applied the tag without a real
 *     transfer);
 *   - some `transfer_events` resolved rows have no matching tag in the
 *     same window (assigned-out transfer landed but the ISA forgot to
 *     tag, or vice versa).
 *
 * The `/api/stats/reconciliation` route returns this object so the
 * Agent leaderboard footer can show "Generated 42 / Received 38, 3 in
 * monitoring + 1 untagged" and the validation panel can flag the
 * underlying root cause.
 */
/**
 * Hourly heatmap response. Rows are ISAs (sorted by total
 * descending), each carrying 24 hour-of-day cells. Each cell has a
 * raw count plus an OLS slope and direction over the range's
 * calendar days, so the UI can render a per-cell trend triangle that
 * communicates whether that (ISA, hour) pair is improving over time.
 *
 * Bucketing uses `APP_TZ` (default "America/Denver") so a 7am call
 * in Denver always counts toward the 7am column even across DST.
 */
export interface HeatmapCell {
  hour: number;
  count: number;
  trend_slope: number | null;
  trend_direction: TrendDirection | null;
}

export interface HeatmapRow {
  isa_user_id: number;
  isa_name: string | null;
  total: number;
  cells: HeatmapCell[];
}

/**
 * Heatmap metric selector. Seven per-KPI values mirror the KPI strip
 * (`KpiTooltipKey`): each maps 1:1 to a canonical `IsaTag`. Aggregates:
 *  - `all`      → all 7 `ISA_TAGS`
 *  - `touches`  → legacy 4 workflow tags (`ISA_HEATMAP_TOUCH_TAGS`)
 */
export type HeatmapMetric =
  | "all"
  | "successful"
  | "attempted_unavailable"
  | "unsuccessful"
  | "working"
  | "recycled"
  | "viewed"
  | "handoff"
  | "touches";

export interface HourlyHeatmapResponse {
  from: string;
  to: string;
  metric: HeatmapMetric;
  hour_totals: number[];
  rows: HeatmapRow[];
  settings: { minDailyTransfers: number; targetDailyTransfers: number };
}

/**
 * Quality-funnel response. The `stages` array preserves the catalog
 * ordering from the `quality_stages` D1 table. Verified stages emit
 * a numeric `count`, conversion rate from previous, and an OLS trend
 * slope/direction across the range's calendar days. Pending stages
 * emit `count = null` and an explanatory `hint`/`source` so the UI
 * can render a "Pending FUB ingestion" badge instead of a fake
 * number.
 */
export type QualityStageStatus = "verified" | "pending";

export interface QualityStage {
  ord: number;
  key: string;
  label: string;
  status: QualityStageStatus;
  hint: string;
  source: string;
  count: number | null;
  rate_from_previous: number | null;
  trend_slope: number | null;
  trend_direction: TrendDirection | null;
}

export interface QualityFunnelResponse {
  from: string;
  to: string;
  min_call_duration_seconds: number;
  qa_approved_required: boolean;
  stages: QualityStage[];
}

/** GET /api/admin/quality-funnel-diagnostics — cohort anchor breakdown (debug). */
export interface QualityFunnelDiagnostics {
  from: string;
  to: string;
  cohort_rule: string;
  anchor_window_ms: number;
  transfer_events_rows_for_cohort_persons: number;
  stage1_transfer_made: number;
  persons_with_anchor_transfer: number;
  persons_without_anchor_transfer: number;
  anchor_with_agent_id: number;
  anchor_monitoring_or_stale_no_agent: number;
  connected_to_agent: number;
  accepted_by_agent: number;
  qualifying_call: number;
  min_call_duration_seconds: number;
  qa_approved_required: boolean;
}

export interface TransferReconciliation {
  from: string;
  to: string;
  /** ISA successful first-occurrences in the window (canonical "generated" count). */
  isaGeneratedTotal: number;
  /** Resolved transfer_events with an agent_id in the window. */
  agentReceivedTotal: number;
  /** Open transfer_events still being monitored in the window. */
  inFlightMonitoring: number;
  /** Transfer events that aged past their monitor window without an agent. */
  staleUnreceived: number;
  /**
   * First-occurrence ISA_TRANSFER_SUCCESSFUL rows that have no corresponding
   * `transfer_events` row inside the window. Pre-webhook historical
   * data lives here.
   */
  taggedWithoutTransferEvent: number;
  /**
   * Resolved transfer_events whose owning ISA has no matching
   * `ISA_TRANSFER_SUCCESSFUL` tag event in the window. Operationally
   * "the agent received it but the ISA didn't tag it".
   */
  receivedWithoutTag: number;
  /**
   * Net mismatch = isaGeneratedTotal - agentReceivedTotal. Positive
   * means the ISAs reported more than the agents got; negative means
   * agents got more than the ISAs reported.
   */
  netMismatch: number;
  /**
   * Distinct persons with first-in-range ISA-HANDOFF and a transfer_events row
   * in the same window (same metric as validation tag_integrity).
   */
  handoffWithTransferEventConflicts: number;
}

/**
 * Per-component audit finding rendered in the dashboard's validation panel.
 * Mirrors `apps/api/src/services/validation.ts`. Kept in shared types so the
 * frontend can render it strongly typed without re-declaring the shape.
 */
export interface ValidationFinding {
  id: string;
  title: string;
  status: "ok" | "watch" | "todo";
  intent: string;
  shows: string;
  formula: string;
  caveats: string[];
}

export interface ValidationConflict {
  conflict: string;
  resolution: string;
}

export interface TagIntegritySnapshot {
  /** First-occurrence `ISA-HANDOFF` in range, but a `transfer_events` row exists in the same window. */
  handoff_with_transfer_event_conflicts: number;
}

export interface ValidationReport {
  generated_at: string;
  settings: {
    minDailyTransfers: number;
    targetDailyTransfers: number;
    stretchDailyTransfers: number;
    exceptionalDailyTransfers: number;
    minCallDurationSeconds: number;
    qaApprovedRequiredForFunnel: boolean;
  };
  reconciliation: TransferReconciliation;
  findings: ValidationFinding[];
  conflict_log: ValidationConflict[];
  confirmation: string;
  tag_integrity: TagIntegritySnapshot;
  /** Same numbers as `GET /api/stats/isa-outcomes` for the active range. */
  isa_outcomes: IsaOutcomesResponse;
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

/** `GET /api/stats/qa-summary` — QA counts for transfer events (active ISAs only). */
export interface QaSummaryIsaRow {
  isa_user_id: number;
  isa_name: string | null;
  pending: number;
  approved: number;
  rejected: number;
  total: number;
}

export interface QaSummaryResponse {
  from: string;
  to: string;
  pending: number;
  approved: number;
  rejected: number;
  total: number;
  by_isa: QaSummaryIsaRow[];
}
