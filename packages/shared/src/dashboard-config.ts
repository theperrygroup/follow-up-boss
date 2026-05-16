/**
 * @file packages/shared/src/dashboard-config.ts
 * @purpose Default dashboard settings and threshold shapes mirrored in D1 `settings` and `GET /api/settings`.
 * @connections apps/api services/settings.ts, apps/web useSettings, Worker stats routes
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

/**
 * Shared dashboard configuration. Values defined here are the **defaults** the
 * UI and Worker fall back to when the `settings` D1 table does not have a row
 * for a given key. Admins can override any key via `PUT /api/settings`; the
 * resolved values are returned by `GET /api/settings` and consumed by the
 * `useSettings()` React hook plus every chart calculation route.
 *
 * Keep this file dependency-free so both the Worker (apps/api) and the SPA
 * (apps/web) can import it without pulling React, Hono, or D1 types.
 */

export interface DashboardThresholds {
  /** Minimum acceptable daily pace; below this is the red band. */
  minDailyTransfers: number;
  /** Target daily pace; at/above this is the green band. */
  targetDailyTransfers: number;
  /** Stretch reference line drawn over the chart. */
  stretchDailyTransfers: number;
  /** Exceptional reference line drawn over the chart. */
  exceptionalDailyTransfers: number;
}

export interface RollingAverageWindows {
  /** Hour-bucket smoothing window (in buckets). */
  hour: number;
  /** Day-bucket smoothing window (in buckets). */
  day: number;
  /** Week-bucket smoothing window (in buckets). */
  week: number;
  /** Month-bucket smoothing window (in buckets). */
  month: number;
}

/**
 * Cohort dedup rule for the Transfer & handoff performance funnel. When a
 * single person fires both `ISA_TRANSFER_SUCCESSFUL` (live) and `ISA-HANDOFF`
 * inside the date range:
 *   - `live_wins` (default) collapses to a single live entry.
 *   - `handoff_wins` collapses to a single handoff entry.
 *   - `count_both` keeps the person in both sub-cohorts (use only when the
 *     team genuinely treats live + handoff as separate journeys).
 */
export type FunnelEntryDedupRule = "live_wins" | "handoff_wins" | "count_both";

/** Arc targets for ISA Communication Volume (per-calendar-day goals). Week view scales by ×7 in the API. */
export interface CommunicationTargets {
  dailyCalls: number;
  dailyEmails: number;
  dailySms: number;
}

/**
 * Manager Dashboard targets (per-ISA daily transfer goal + team-wide daily
 * transfer gauge max). Replaces the magic numbers previously hard-coded in
 * `apps/web/src/pages/ManagerDashboard.tsx` (audit AUD-2026-05-04 §B2). The
 * Worker echoes these via `GET /api/settings` so the SPA gauge and
 * leaderboard badge highlights stay in lockstep with admin overrides.
 */
export interface ManagerTargets {
  /** Per-ISA daily transfer goal used by the leaderboard badge highlight. */
  isaDailyTransferGoal: number;
  /** Team-wide daily transfer count that fills the manager command-bar gauge. */
  teamDailyTransferTarget: number;
}

export interface DashboardSettings {
  thresholds: DashboardThresholds;
  rollingAverageWindows: RollingAverageWindows;
  /**
   * Minimum sustained call length (seconds) used by the funnel's
   * `qualifying_call` stage **and** the manager dashboard's "conversation"
   * threshold (calls >= this duration count as conversations in
   * `/api/manager/overview` and `/api/manager/leaderboard`). Defaults to 60s.
   */
  minCallDurationSeconds: number;
  /**
   * When `true`, the funnel's `accepted_by_agent` stage filters strictly to
   * `qa_status = 'approved'` for live transfers. When `false` (default),
   * `pending` rows also count so a non-reviewed transfer is not penalized.
   */
  qaApprovedRequiredForFunnel: boolean;
  /**
   * Cohort dedup rule for live + handoff overlap. See {@link FunnelEntryDedupRule}.
   */
  funnelEntryDedupRule: FunnelEntryDedupRule;
  /**
   * Handoff stage 2 (`received_by_agent`): require an `assigned_user_id` (or
   * `lead_assignments` row) to land within this many minutes of the entry tag.
   */
  funnelHandoffAssignmentWindowMinutes: number;
  /**
   * Handoff stage 3 (`accepted_by_agent`): require the assignee to be
   * retained for at least this many minutes (i.e. not auto-bounced back to a
   * nurture pool). Used as a quality gate that the receiving agent
   * actually picked up the lead.
   */
  funnelHandoffRetentionMinutesForAccepted: number;
  /**
   * Post-entry window (days) for agent work-back volume, SMS/email counts,
   * engagement score, and stalled fallout (default 14).
   */
  handoffWorkbackActivityWindowDays: number;
  communicationTargets: CommunicationTargets;
  managerTargets: ManagerTargets;
}

export const DEFAULT_DASHBOARD_SETTINGS: DashboardSettings = {
  thresholds: {
    minDailyTransfers: 3,
    targetDailyTransfers: 5,
    stretchDailyTransfers: 8,
    exceptionalDailyTransfers: 10,
  },
  rollingAverageWindows: {
    hour: 6,
    day: 7,
    week: 4,
    month: 3,
  },
  minCallDurationSeconds: 60,
  qaApprovedRequiredForFunnel: false,
  funnelEntryDedupRule: "live_wins",
  funnelHandoffAssignmentWindowMinutes: 60,
  funnelHandoffRetentionMinutesForAccepted: 60,
  handoffWorkbackActivityWindowDays: 14,
  communicationTargets: {
    dailyCalls: 25,
    dailyEmails: 15,
    dailySms: 20,
  },
  managerTargets: {
    isaDailyTransferGoal: 4,
    teamDailyTransferTarget: 20,
  },
};

/**
 * Keys that the `settings` D1 table is allowed to store. Anything outside this
 * set is rejected by `PUT /api/settings`. Keeps the surface area auditable.
 */
export const SETTINGS_KEYS = [
  "thresholds",
  "rollingAverageWindows",
  "minCallDurationSeconds",
  "qaApprovedRequiredForFunnel",
  "funnelEntryDedupRule",
  "funnelHandoffAssignmentWindowMinutes",
  "funnelHandoffRetentionMinutesForAccepted",
  "handoffWorkbackActivityWindowDays",
  "communicationTargets",
  "managerTargets",
] as const;
export type SettingsKey = (typeof SETTINGS_KEYS)[number];

/**
 * Granularity used by the pace chart and normalization helper. Hour and day
 * already exist in the dashboard; week and month are reserved for future range
 * presets so the normalization helper can grow without a schema change.
 */
export type PaceGranularity = "hour" | "day" | "week" | "month";
