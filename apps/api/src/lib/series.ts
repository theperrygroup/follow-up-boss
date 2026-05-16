/**
 * @file apps/api/src/lib/series.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Numeric helpers for the dashboard's time-series math: rolling means,
 * percentile across same-index values, and ordinary least-squares slope.
 *
 * All helpers accept `null` to represent "no observation for this bucket"
 * (e.g. an ISA was off that day) and are conservative about it:
 *  - rolling means treat `null` as a hole and only emit a value when at
 *    least one non-null observation exists in the window.
 *  - percentile across series ignores `null` values at each index.
 *  - OLS slope ignores `null` values, but requires at least two distinct
 *    x-values (otherwise slope is undefined).
 *
 * Kept dependency-free so the route handlers can call it from the Worker
 * without bundling a numerical library.
 */

export type Numlike = number | null;

/**
 * Trailing rolling mean of length `window`. Output[i] is the mean of
 * `values[i-window+1 .. i]` (clamped at the start), considering only
 * non-null values. If the window has zero non-null values, the slot is
 * `null`. `window` must be a positive integer.
 */
export function rollingMean(values: Numlike[], window: number): Numlike[] {
  if (!Number.isInteger(window) || window < 1) {
    throw new RangeError(`rollingMean: window must be a positive integer (got ${window})`);
  }
  const out: Numlike[] = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  // Two-pointer trailing window. When a value enters the window, add it to
  // (sum, count) only if it is non-null. When the head exits, subtract it
  // only if it was non-null. This keeps each step O(1).
  for (let i = 0; i < values.length; i++) {
    const incoming = values[i];
    if (incoming !== null && incoming !== undefined && Number.isFinite(incoming)) {
      sum += incoming;
      count += 1;
    }
    if (i >= window) {
      const outgoing = values[i - window];
      if (outgoing !== null && outgoing !== undefined && Number.isFinite(outgoing)) {
        sum -= outgoing;
        count -= 1;
      }
    }
    out[i] = count > 0 ? sum / count : null;
  }
  return out;
}

/**
 * Cross-sectional percentile at each index across the supplied series.
 * Pass `series = [seriesA, seriesB, ...]` aligned by bucket index, and
 * `q ∈ [0, 1]`. At each index, ignores `null` values. If fewer than 1
 * non-null observation exists at that index, returns `null` for that slot.
 *
 * Uses linear interpolation between sorted values (numpy's "linear" /
 * SciPy "linear" method). q=0.5 gives the median.
 */
export function percentileAcross(
  series: Numlike[][],
  q: number,
): Numlike[] {
  if (!Number.isFinite(q) || q < 0 || q > 1) {
    throw new RangeError(`percentileAcross: q must be in [0,1] (got ${q})`);
  }
  const length = series.reduce((m, s) => Math.max(m, s.length), 0);
  const out: Numlike[] = new Array(length).fill(null);
  for (let i = 0; i < length; i++) {
    const buf: number[] = [];
    for (const s of series) {
      const v = s[i];
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        buf.push(v);
      }
    }
    if (buf.length === 0) {
      out[i] = null;
      continue;
    }
    if (buf.length === 1) {
      out[i] = buf[0]!;
      continue;
    }
    buf.sort((a, b) => a - b);
    const pos = q * (buf.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) {
      out[i] = buf[lo]!;
    } else {
      const frac = pos - lo;
      out[i] = buf[lo]! * (1 - frac) + buf[hi]! * frac;
    }
  }
  return out;
}

/**
 * Ordinary least-squares slope and intercept of `(xs, ys)` where `xs[i]`
 * is the bucket-index (or any monotonic numeric x) and `ys[i]` is the
 * observation. `null` entries in `ys` are skipped (their `xs[i]` is also
 * skipped). Returns `null` when there are fewer than 2 valid points or
 * the variance of `xs` is zero (slope undefined). The trendline value at
 * any index `i` is `slope * xs[i] + intercept`.
 */
export function olsTrend(
  xs: number[],
  ys: Numlike[],
): { slope: number; intercept: number } | null {
  if (xs.length !== ys.length) {
    throw new RangeError(
      `olsTrend: length mismatch (xs=${xs.length}, ys=${ys.length})`,
    );
  }
  let n = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || !Number.isFinite(x)) continue;
    if (y === null || y === undefined || !Number.isFinite(y)) continue;
    n += 1;
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
  }
  if (n < 2) return null;
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

/** Builds the trendline series `slope * i + intercept` for the given length. */
export function trendSeries(
  trend: { slope: number; intercept: number } | null,
  length: number,
  xs?: number[],
): Numlike[] {
  if (!trend) return new Array(length).fill(null);
  const out: Numlike[] = new Array(length).fill(null);
  for (let i = 0; i < length; i++) {
    const x = xs?.[i] ?? i;
    out[i] = trend.slope * x + trend.intercept;
  }
  return out;
}

/**
 * Convenience: `direction("up" | "down" | "flat")` for a slope, classifying
 * with a small epsilon so noise-level slopes are reported as "flat". The
 * epsilon scales with the supplied `tolerance` (default 0.01 daily-pace
 * units per bucket -- empirically below the precision a manager would
 * argue with).
 */
export function classifyTrend(
  slope: number | null,
  tolerance = 0.01,
): "up" | "down" | "flat" | "unknown" {
  if (slope === null || !Number.isFinite(slope)) return "unknown";
  if (slope > tolerance) return "up";
  if (slope < -tolerance) return "down";
  return "flat";
}
