/**
 * @file packages/shared/src/normalization.ts
 * @purpose Convert raw per-bucket transfer counts into comparable daily-pace rates for charts and leaderboard.
 * @connections apps/api stats services, apps/web pace charts, dashboard-config PaceGranularity
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

/**
 * Daily-pace normalization. Every chart that says "X transfers per day"
 * computes through this helper so hourly, daily, weekly, and monthly views
 * are directly comparable: the y-axis is always "transfers per day" and
 * only the x-axis granularity changes.
 *
 * Used by both the Worker (apps/api stats routes) and the SPA
 * (apps/web charts), so it lives in `packages/shared` and stays
 * dependency-free.
 */

import type { PaceGranularity } from "./dashboard-config.js";

/**
 * Number of days a single bucket of the given granularity represents.
 *
 * - `hour`: 1/24 day  (24 buckets per day).
 * - `day`:  1 day.
 * - `week`: 7 days.   Bucket boundary = Monday 00:00 in the app timezone
 *   (server-side bucketing decides this; the helper only needs the count).
 * - `month`: 30 days. Approximation. Months have 28-31 days; using 30 gives
 *   a calendar-stable conversion factor that matches the `daysInRange`
 *   accounting used by the leaderboard so totals do not drift across
 *   chart and table views. Documented here so future readers don't try to
 *   "fix" it with `daysInMonth(date)` and re-introduce the off-by-one
 *   that breaks day/week/month reconciliation.
 */
export function daysPerBucket(granularity: PaceGranularity): number {
  switch (granularity) {
    case "hour":
      return 1 / 24;
    case "day":
      return 1;
    case "week":
      return 7;
    case "month":
      return 30;
  }
}

/**
 * Convert a raw count for a single bucket into a "transfers per day" rate.
 * Returns the count divided by the number of days the bucket represents;
 * for an hour bucket that is `count * 24`, for a day bucket the value is
 * unchanged, etc.
 *
 * Returns `null` when the input is `null` so missing observations stay
 * missing all the way through the pipeline (charts must not interpolate).
 */
export function countToDailyPace(
  count: number | null,
  granularity: PaceGranularity,
): number | null {
  if (count === null) return null;
  if (!Number.isFinite(count)) return null;
  return count / daysPerBucket(granularity);
}

/** Vector form of {@link countToDailyPace}. */
export function countsToDailyPace(
  counts: ReadonlyArray<number | null>,
  granularity: PaceGranularity,
): Array<number | null> {
  const factor = daysPerBucket(granularity);
  return counts.map((c) =>
    c === null || !Number.isFinite(c) ? null : c / factor,
  );
}

/**
 * Convert an absolute total over a date range into a "per day" rate.
 * Used by the leaderboard's `pace_per_day` column. `daysInRange` should be
 * computed in the same timezone the bucketing helper uses (Denver), and
 * any fractional partial-day at the edges of the range counts (a 7-hour
 * range divides by 7/24, not 1).
 *
 * Returns `null` if `daysInRange <= 0` so the UI can render a placeholder
 * instead of `Infinity`.
 */
export function totalToDailyPace(
  total: number,
  daysInRange: number,
): number | null {
  if (!Number.isFinite(total) || !Number.isFinite(daysInRange)) return null;
  if (daysInRange <= 0) return null;
  return total / daysInRange;
}

/**
 * Returns the inclusive-exclusive number of days between `fromIso` and
 * `toIso`. The window is interpreted as `[from, to)` so a 24h range gives
 * `1`, matching `clampRange` semantics on the Worker side.
 */
export function daysInRangeIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.max(0, (toMs - fromMs) / (1000 * 60 * 60 * 24));
}
