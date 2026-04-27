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

export interface DashboardSettings {
  thresholds: DashboardThresholds;
  rollingAverageWindows: RollingAverageWindows;
  /**
   * Minimum sustained call length (seconds) used by the quality funnel's
   * `call_above_threshold` stage. Defaults to 60s.
   */
  minCallDurationSeconds: number;
  /**
   * When `true`, the quality funnel's `qa_approved` stage filters strictly to
   * `qa_status = 'approved'`. When `false` (default), `pending` rows also count
   * for the stage so a non-reviewed transfer is not penalized as "rejected".
   */
  qaApprovedRequiredForFunnel: boolean;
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
] as const;
export type SettingsKey = (typeof SETTINGS_KEYS)[number];

/**
 * Granularity used by the pace chart and normalization helper. Hour and day
 * already exist in the dashboard; week and month are reserved for future range
 * presets so the normalization helper can grow without a schema change.
 */
export type PaceGranularity = "hour" | "day" | "week" | "month";
