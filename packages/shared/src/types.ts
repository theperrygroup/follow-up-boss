/**
 * @file packages/shared/src/types.ts
 * @purpose Shared TypeScript contracts for D1-shaped rows, stats API payloads, and dashboard UI so Worker and SPA stay aligned.
 * @connections apps/api routes and services, apps/web/src/lib/api.ts, packages/shared/*.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

import type { IsaTag } from "./tags.js";
import type { PaceChartMetric } from "./pace-metric.js";

/** Re-export from `./pace-metric.js` — pace chart metric key for pace API + UI. */
export type { PaceChartMetric };
export type Granularity = "hour" | "day";

/** `transfer_events.status` lifecycle from monitoring through resolution or staleness. */
export type TransferStatus = "monitoring" | "resolved" | "stale";

/** Manager QA gate on a resolved transfer row (`transfer_events.qa_status`). */
export type TransferQaStatus = "pending" | "approved" | "rejected";

/** D1 `isas` row mirror of an ISA sub-user in Follow Up Boss. */
export interface IsaRow {
  fub_user_id: number;
  name: string | null;
  email: string | null;
  active: 0 | 1;
  /** When set on an active row, ISA is departed: hidden from current-work feeds, kept in historical KPIs. */
  departed_at: string | null;
  created_at: string;
}

/** `GET /api/isas/activation-hints` — inactive roster users with recent dashboard activity. */
export interface IsaActivationHint {
  fub_user_id: number;
  name: string | null;
  has_recent_calls_7d: boolean;
  has_recent_tag_events_7d: boolean;
  last_activity_at: string | null;
}

/** D1 `leads` row keyed by FUB person id; assignment + tag_state_json live here. */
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

/** D1 `tag_events` append-only audit of canonical ISA tag applications. */
export interface TagEventRow {
  id: number;
  tag: IsaTag;
  fub_person_id: number;
  isa_user_id: number | null;
  occurred_at: string;
  raw_json: string;
}

/** D1 `transfer_events` row representing a live transfer handoff attempt and QA state. */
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

/** D1 `calls` row (FUB call id) used for duration filters, recordings, and work-back latency. */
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

/** One ISA-attributed count inside a pace or stats bucket key. */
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

/**
 * Dormant until populated by a future roster/post assignment signal.
 * When any row has `trigger_power_change === true` and `prior_condition === "POWER"`,
 * the pace chart shows Power Change instead of graph-derived conditions.
 */
export interface PacePersonnelChange {
  date: string;
  old_name: string;
  new_name: string;
  prior_condition: "POWER";
  trigger_power_change: boolean;
}

export interface PaceResponse {
  from: string;
  to: string;
  granularity: "hour" | "day";
  smoothingWindow: number;
  buckets: string[];
  series: PaceSeries[];
  team: TeamPaceSeries;
  /** Successful vs handoff first-occurrence stream. */
  paceMetric: PaceChartMetric;
  /** When false, UI must not frame thresholds as goals for this metric. */
  thresholdBandsApplicable: boolean;
  thresholds: {
    minDailyTransfers: number;
    targetDailyTransfers: number;
    stretchDailyTransfers: number;
    exceptionalDailyTransfers: number;
  };
  /**
   * Optional personnel transitions for Power Change (see `PacePersonnelChange`).
   * Empty until wired to a live data source; API currently returns `[]`.
   */
  personnel_changes?: PacePersonnelChange[];
}

/**
 * Trend direction relative to the OLS slope of the smoothed
 * daily-pace series. Computed on the backend so the leaderboard,
 * sparkline arrows, and pace chart all agree.
 */
export type TrendDirection = "up" | "down" | "flat";

/** One ISA row for `/api/stats/leaderboard` with tag counts, daily pace, and sparkline samples. */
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

/** `/api/stats/leaderboard` envelope: ISA rows plus optional receiving-agent leaderboard and diagnostics. */
export interface LeaderboardResponse {
  from: string;
  to: string;
  rows: LeaderboardRow[];
  agent_rows: AgentReceiveLeaderboardRow[];
  agent_leaderboard_diagnostics?: ReceivingAgentLeaderboardDiagnostics;
}

/** `/api/stats/summary` KPI strip totals for the selected date range. */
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

/** Outcome firsts grouped by FUB lead `source` string for manager drill-downs. */
export interface IsaOutcomesBySource {
  source: string | null;
  live_transfer_firsts: number;
  handoff_firsts: number;
  live_to_handoff_ratio: number | null;
}

/** Handoff firsts attributed to FUB assignee proxy when receiving-agent id is unknown. */
export interface IsaOutcomesByAssignedUserProxy {
  last_seen_assigned_user_id: number | null;
  name: string | null;
  handoff_firsts: number;
  /** FUB assignment at ingest time; not a true “receiving agent” for handoff. */
  is_proxy: true;
}

/** `/api/stats/isa-outcomes` cohort breakdown (internal + validation embedding). */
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
  /** True when `maxInserts` capped applied inserts below `candidates`. */
  truncated?: boolean;
}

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

/** One ISA row in `/api/stats/hourly-heatmap` with 24 hour-of-day cells. */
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

/** `/api/stats/hourly-heatmap` response: metric selector + per-ISA hour grid + threshold echo. */
export interface HourlyHeatmapResponse {
  from: string;
  to: string;
  metric: HeatmapMetric;
  hour_totals: number[];
  rows: HeatmapRow[];
  settings: { minDailyTransfers: number; targetDailyTransfers: number };
}

/**
 * Transfer & handoff performance funnel — replacement response shape.
 *
 * Cohort = first-occurrence in range of `ISA_TRANSFER_SUCCESSFUL` (live)
 * OR `ISA-HANDOFF` (handoff), deduplicated per the configured
 * `funnelEntryDedupRule` (default: `live_wins`). Stages are computed
 * per-person with a strict monotonicity invariant: `count[N+1] <= count[N]`
 * (a violation surfaces in the warnings panel).
 */
/** Cohort slice: live vs handoff vs both after deduplication. */
export type FunnelEntryKind = "live" | "handoff" | "both";

/** Catalog row mapping status for a funnel stage definition. */
export type FunnelStageStatus = "verified" | "unmapped" | "pending";

/** Per-ISA counts inside a single funnel stage row. */
export interface FunnelByIsaSegment {
  isa_user_id: number;
  isa_name: string | null;
  count: number;
  count_live: number;
  count_handoff: number;
}

/** One row in the ordered funnel ladder with rates and per-ISA breakdown. */
export interface FunnelStage {
  ord: number;
  key: string;
  label: string;
  status: FunnelStageStatus;
  hint: string;
  source: string;
  count: number;
  count_live: number;
  count_handoff: number;
  rate_from_previous: number | null;
  rate_from_entry: number | null;
  byIsa: FunnelByIsaSegment[];
}

/** `/api/stats/transfer-handoff-funnel` primary JSON: cohort, stages, and dedup echo. */
export interface TransferHandoffFunnelResponse {
  from: string;
  to: string;
  entry_kind: FunnelEntryKind;
  cohort_total: number;
  cohort_total_live: number;
  cohort_total_handoff: number;
  /** Manager-configurable dedup rule actually applied (echoed for the UI tooltip). */
  entry_dedup_rule: "live_wins" | "handoff_wins" | "count_both";
  min_call_duration_seconds: number;
  handoff_assignment_window_minutes: number;
  handoff_retention_minutes_for_accepted: number;
  stages: FunnelStage[];
  /** Distinct ISAs represented across the cohort, in display order. */
  isas: Array<{ isa_user_id: number; isa_name: string | null; total: number }>;
}

/** One person in a funnel stage drill-down cohort listing. */
export interface FunnelCohortPerson {
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  entry_kind: "live" | "handoff";
  entry_at: string;
  current_pipeline_stage: string | null;
  current_lead_stage: string | null;
}

/** `/api/stats/transfer-handoff-funnel/cohort` (or equivalent) stage slice response. */
export interface FunnelCohortResponse {
  from: string;
  to: string;
  stage_key: string;
  rows: FunnelCohortPerson[];
}

/** Machine-readable funnel warning category for UI badges and modals. */
export type FunnelWarningKind =
  | "unmapped_pipeline_stage"
  | "unmapped_lead_stage"
  | "unmapped_appointment_outcome"
  | "cohort_without_assignment"
  | "negative_funnel_step"
  | "stale_webhook_pipeline"
  | "commission_without_close"
  | "close_without_in_contract";

/** One funnel integrity or mapping warning surfaced to managers. */
export interface FunnelWarning {
  kind: FunnelWarningKind;
  count: number;
  /** Sample primary keys (max 25) so the modal can deep-link without a second fetch. */
  sample_ids: Array<string | number>;
  detail: string;
}

/** `/api/stats/funnel-warnings` envelope listing integrity issues for the cohort window. */
export interface FunnelWarningsResponse {
  from: string;
  to: string;
  warnings: FunnelWarning[];
}

/** Histogram bucket for first outbound call latency (seconds since cohort entry). */
export interface HandoffAgentWorkbackHistogramBin {
  label: "≤1h" | "1h–4h" | "4h–24h" | "1d–3d" | "3d–7d" | ">7d";
  count: number;
}

/** How the receiving agent id was derived (aligned with receiving-agent leaderboard). */
export type HandoffWorkbackAttributionTier =
  | "confirmed"
  | "snapshot"
  | "inferred"
  | "unresolved";

/**
 * `by_isa`: credited ISA (`isa_user_id`). Touch = first outbound call within 7d
 * of cohort entry (`calls.is_incoming = 0`).
 */
export interface HandoffAgentWorkbackRollupRow {
  isa_user_id: number;
  isa_name: string | null;
  cohort: number;
  touched_168h: number;
  median_sec_to_first_outbound: number | null;
}

/**
 * Per receiving agent (`isa_user_id` re-used for JSON shape); `0` = unresolved assignee.
 * Outcomes and activity-window metrics align with the transfer & handoff funnel ladder.
 */
export interface HandoffAgentWorkbackAgentRollupRow {
  isa_user_id: number;
  isa_name: string | null;
  cohort: number;
  touched_168h: number;
  median_sec_to_first_outbound: number | null;
  attribution_tier_primary: HandoffWorkbackAttributionTier;
  outbound_calls_after_entry: number;
  outbound_call_seconds_after_entry: number;
  sms_outbound_after_entry: number;
  email_outbound_after_entry: number;
  engagement_score_sum: number;
  engagement_score_mean: number | null;
  outcome_success: number;
  outcome_in_flight: number;
  outcome_fallout_no_agent: number;
  outcome_fallout_stalled: number;
  median_sec_to_qualifying: number | null;
  median_sec_to_appointment: number | null;
}

/** Data-quality and attribution mix for Agent work-back (schema v3+). */
export interface HandoffAgentWorkbackDiagnostics {
  receiving_tier_cohort: {
    confirmed: number;
    snapshot: number;
    inferred: number;
    unresolved: number;
  };
  /** Cohort members whose funnel ladder marks stage 2 (received) true. */
  funnel_stage2_received_count: number;
  /** Interpolation used for `p90_seconds_to_first_outbound` (PERCENTILE.INC-style on sorted seconds). */
  percentile_interpolation: "linear_inclusive";
}

/**
 * SLA + engagement work-back for the transfer + handoff cohort (see
 * `GET /api/stats/handoff-agent-workback`). `schema_version` 2 adds scoring,
 * activity-window comms volume, funnel outcome buckets, and slippage medians.
 * `schema_version` 3 aligns funnel stage-2 “received” with tiered receiving-agent
 * resolution, adds diagnostics, linear p90, and an explicit activity-window median
 * for first outbound.
 */
export interface HandoffAgentWorkbackResponse {
  schema_version?: 1 | 2 | 3;
  scoring_model_version?: string;
  /** Weights used for `engagement_score_*` (EngagementScore v1). */
  scoring_weights?: Record<string, number>;
  activity_window_days?: number;
  from: string;
  to: string;
  entry_kind: FunnelEntryKind;
  cohort_total: number;
  cohort_rule: string;
  entry_dedup_rule: "live_wins" | "handoff_wins" | "count_both";
  min_call_duration_seconds: number;
  /** Among leads with ≥1 outbound call after entry (any delay). */
  median_seconds_to_first_outbound: number | null;
  /**
   * Among leads whose first outbound falls inside the engagement activity window
   * (N days from settings). Null when no such lead.
   */
  median_seconds_to_first_outbound_in_activity_window?: number | null;
  /**
   * 90th percentile seconds to first outbound (any delay), linear interpolation
   * on sorted samples (`percentile_interpolation` in `workback_diagnostics`).
   */
  p90_seconds_to_first_outbound: number | null;
  with_outbound_within_24h: number;
  with_outbound_within_168h: number;
  /**
   * Leads with an outbound call within 7d where `calls.raw_json.userId` ≠ credited
   * ISA (or unknown ISA); excludes rows with null userId.
   */
  with_non_isa_outbound_within_168h: number;
  with_qualifying_call_within_168h: number;
  /** At least one `lead_stage_events` row in (entry, entry+7d]. */
  with_stage_move_within_168h: number;
  no_outbound_touch_168h: number;
  touch_latency_histogram: HandoffAgentWorkbackHistogramBin[];
  by_isa: HandoffAgentWorkbackRollupRow[];
  by_agent: HandoffAgentWorkbackAgentRollupRow[];
  total_outbound_calls_activity_window?: number;
  total_outbound_call_seconds_activity_window?: number;
  total_sms_activity_window?: number;
  total_email_activity_window?: number;
  cohort_success?: number;
  cohort_in_flight?: number;
  cohort_fallout_no_agent?: number;
  cohort_fallout_stalled?: number;
  mean_engagement_score?: number | null;
  median_hours_to_first_outbound?: number | null;
  median_hours_to_qualifying?: number | null;
  median_hours_to_appointment?: number | null;
  workback_diagnostics?: HandoffAgentWorkbackDiagnostics;
}

/** `/api/stats/transfer-handoff-funnel/diagnostics` — ingestion counts, map coverage, webhook freshness. */
export interface TransferHandoffFunnelDiagnostics {
  from: string;
  to: string;
  cohort_rule: string;
  cohort_total: number;
  cohort_total_live: number;
  cohort_total_handoff: number;
  /** Per-source-table row counts for the range (sanity check ingestion is wired). */
  source_table_rows: {
    fub_appointments: number;
    fub_deals: number;
    lead_stage_events: number;
    lead_assignments: number;
    transfer_events: number;
    calls: number;
  };
  map_coverage: {
    pipeline_stage_map_total: number;
    pipeline_stage_map_unmapped: number;
    lead_stage_map_total: number;
    lead_stage_map_unmapped: number;
    appointment_outcome_map_total: number;
    appointment_outcome_map_unmapped: number;
  };
  webhook_freshness: {
    /** Newest received_at per webhook event we care about; null if never received. */
    appointmentsCreated: string | null;
    appointmentsUpdated: string | null;
    dealsCreated: string | null;
    dealsUpdated: string | null;
    peopleStageUpdated: string | null;
  };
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

/** Human-readable conflict row from validation `conflict_log`. */
export interface ValidationConflict {
  conflict: string;
  resolution: string;
}

/** Snapshot metric for handoff vs transfer_event alignment inside validation. */
export interface TagIntegritySnapshot {
  /** First-occurrence `ISA-HANDOFF` in range, but a `transfer_events` row exists in the same window. */
  handoff_with_transfer_event_conflicts: number;
}

/** `/api/stats/validation` full payload for the dashboard validation panel. */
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
  /** Same cohort as `computeIsaOutcomes()` (internal service; no dedicated HTTP route). */
  isa_outcomes: IsaOutcomesResponse;
}

/** Transfer event + nested lead/call context for transfer detail modals (when exposed). */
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

/** `/api/stats/qa-summary` roll-up of transfer QA states by status and per ISA. */
export interface QaSummaryResponse {
  from: string;
  to: string;
  pending: number;
  approved: number;
  rejected: number;
  total: number;
  by_isa: QaSummaryIsaRow[];
}

/** Day vs week window selector for communication volume arcs. */
export type CommunicationVolumePeriod = "day" | "week";

/** `GET /api/stats/communication-volume` — counts end-anchored on dashboard range (`to`), not full `[from,to]` span. */
export interface CommunicationVolumeWindow {
  from: string;
  /** Exclusive UTC ISO upper bound for SQL filters (`>= from AND < toExclusive`). */
  toExclusive: string;
  anchorDayKey: string;
}

/** One ISA row in `/api/stats/communication-volume` with call/email/SMS counts in the anchored window. */
export interface CommunicationVolumeRow {
  isa_user_id: number;
  isa_name: string | null;
  calls_made: number;
  emails_sent: number;
  sms_sent: number;
}

/** `/api/stats/communication-volume` envelope: window metadata, rows, and arc targets. */
export interface CommunicationVolumeResponse {
  window: CommunicationVolumeWindow;
  period: CommunicationVolumePeriod;
  rows: CommunicationVolumeRow[];
  /** Effective arc caps (settings × period scale, or max visible count when target ≤ 0). */
  targets: { calls: number; emails: number; sms: number };
  gauge_max: { calls: number; emails: number; sms: number };
}

/** Per-tag lead counts; keys match canonical `IsaTag` / dashboard ISA_TAGS order. */
export type IsaPipelineTagCounts = Record<IsaTag, number>;

/** `GET /api/stats/isa-pipeline-snapshot` — one assignee bucket (`assigned_user_id` = FUB assignee). */
export interface IsaPipelineSnapshotAssigneeRow {
  assigned_user_id: number | null;
  assignee_name: string | null;
  counts_by_tag: IsaPipelineTagCounts;
  /** Distinct people with ≥1 ISA tag for this assignee. */
  total_distinct_isa_leads: number;
}

/** Account-wide sums (per-tag column totals; distinct sum = unique ISA-tagged leads in D1). */
export interface IsaPipelineSnapshotTotals {
  counts_by_tag: IsaPipelineTagCounts;
  total_distinct_isa_leads: number;
}

/** D1 `leads.tag_state_json` + `last_seen_assigned_user_id` snapshot (not live FUB). */
export interface IsaPipelineSnapshotResponse {
  source: "d1_leads";
  generated_at: string;
  /** Column order for `counts_by_tag` (canonical ISA tags). */
  tag_order: IsaTag[];
  totals: IsaPipelineSnapshotTotals;
  rows: IsaPipelineSnapshotAssigneeRow[];
}
