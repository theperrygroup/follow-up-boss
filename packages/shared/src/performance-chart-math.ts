/**
 * Pure helpers for ISA performance pace chart (Y scaling, visual trend, badges).
 * Spec: grouped 6-point trend, performance condition from delta%, consecutive declines.
 */

export const CLEAN_SCALE_UNITS = [
  1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000,
] as const;

export type PerformanceCondition =
  | "danger"
  | "emergency"
  | "normal"
  | "affluence"
  | "power"
  | "non_existence";

export interface ComputeScaleInput {
  /** Recent values (e.g. last ~6 months of bucket totals); NaN/null skipped. */
  values: readonly number[];
  /** Optional quota ceiling from settings (successful transfers). */
  targetLine?: number | null;
  /** Vertical grid divisions (default 10). */
  numDivisions?: number;
}

export interface ComputeScaleResult {
  floor: number;
  ceiling: number;
  unitPerDivision: number;
  /** Label e.g. "1 div = 25" */
  divisionLabel: string;
}

function roundDownToClean(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(v));
  const n = v / magnitude;
  let base = 1;
  if (n >= 5) base = 5;
  else if (n >= 2) base = 2;
  else base = 1;
  return Math.floor(v / (base * magnitude)) * base * magnitude;
}

function roundUpToCleanUnit(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return CLEAN_SCALE_UNITS[0]!;
  for (const u of CLEAN_SCALE_UNITS) {
    if (u >= step) return u;
  }
  return CLEAN_SCALE_UNITS[CLEAN_SCALE_UNITS.length - 1]!;
}

/**
 * Y-axis domain from recent history + optional target, per manager-chart spec.
 */
export function computePerformanceScale(input: ComputeScaleInput): ComputeScaleResult {
  const numDivisions = input.numDivisions ?? 10;
  const finite = input.values.filter((x) => typeof x === "number" && Number.isFinite(x));
  const minRaw = finite.length > 0 ? Math.min(...finite) : 0;
  const maxRaw = finite.length > 0 ? Math.max(...finite) : 1;

  const floor = minRaw <= 0 ? 0 : roundDownToClean(minRaw);

  let ceiling: number;
  if (input.targetLine != null && Number.isFinite(input.targetLine) && input.targetLine > 0) {
    ceiling = Math.max(maxRaw, input.targetLine) * 1.12;
  } else {
    ceiling = maxRaw * 1.12;
  }
  if (ceiling <= floor) ceiling = floor + 1;

  const range = ceiling - floor;
  const roughStep = range / numDivisions;
  const unitPerDivision = roundUpToCleanUnit(roughStep);
  const recalcCeiling = floor + unitPerDivision * numDivisions;

  return {
    floor,
    ceiling: recalcCeiling,
    unitPerDivision,
    divisionLabel: `1 div = ${unitPerDivision}`,
  };
}

export interface GroupedTrendInput {
  /** One value per time bucket (e.g. team sum of smoothed pace); trailing bucket may be excluded separately. */
  series: ReadonlyArray<number | null>;
  /** Exclude this many buckets from the end as "incomplete" (e.g. 1). */
  excludeTrailingBuckets?: number;
}

export interface TrendSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface GroupedTrendResult {
  olderAvg: number;
  newerAvg: number;
  deltaPct: number;
  /** Solid segment in bucket-index space. */
  segment: TrendSegment | null;
  /** Dashed projection forward (bucket indices). */
  projection: TrendSegment | null;
  /** Buckets to extend forward (e.g. 7 for daily → ~1 week; caller passes 14 for 2 weeks). */
  projectionBuckets: number;
}

/**
 * 6-bucket visual trend: split older 3 vs newer 3 of the last 6 completed buckets.
 */
export function computeGroupedSixBucketTrend(
  input: GroupedTrendInput,
  projectionBuckets: number,
): GroupedTrendResult {
  const exclude = input.excludeTrailingBuckets ?? 1;
  const s = input.series;
  const end = s.length - exclude;
  if (end < 6) {
    return {
      olderAvg: 0,
      newerAvg: 0,
      deltaPct: 0,
      segment: null,
      projection: null,
      projectionBuckets,
    };
  }

  const slice = s.slice(end - 6, end);
  const nums = slice.map((v) => (v != null && Number.isFinite(v) ? v : 0));

  const olderAvg = (nums[0]! + nums[1]! + nums[2]!) / 3;
  const newerAvg = (nums[3]! + nums[4]! + nums[5]!) / 3;

  const xOlderMid = end - 6 + 1;
  const xNewerMid = end - 6 + 4;

  const deltaPct =
    olderAvg === 0 ? (newerAvg === 0 ? 0 : 100) : ((newerAvg - olderAvg) / olderAvg) * 100;

  const segment: TrendSegment = {
    x0: xOlderMid,
    y0: olderAvg,
    x1: xNewerMid,
    y1: newerAvg,
  };

  const slope =
    xNewerMid !== xOlderMid ? (newerAvg - olderAvg) / (xNewerMid - xOlderMid) : 0;
  const projX1 = xNewerMid + projectionBuckets;
  const projY1 = newerAvg + slope * projectionBuckets;

  const projection: TrendSegment = {
    x0: xNewerMid,
    y0: newerAvg,
    x1: projX1,
    y1: projY1,
  };

  return {
    olderAvg,
    newerAvg,
    deltaPct,
    segment,
    projection,
    projectionBuckets,
  };
}

export interface FlatWeeksInput {
  /** Same series as trend; non-null buckets. */
  series: ReadonlyArray<number | null>;
  weeksAsBuckets: number;
  /** Max absolute delta between consecutive bucket values to count as "flat". */
  epsilon?: number;
}

/** True if last `weeksAsBuckets` consecutive comparisons are all ~flat. */
export function isFlatForWeeks(input: FlatWeeksInput): boolean {
  const w = input.weeksAsBuckets;
  if (w < 2 || input.series.length < w + 1) return false;
  const eps = input.epsilon ?? 1e-6;
  const s = input.series;
  for (let i = s.length - w - 1; i < s.length - 1; i++) {
    const a = s[i];
    const b = s[i + 1];
    if (a == null || b == null) return false;
    if (Math.abs(b - a) > eps) return false;
  }
  return true;
}

/**
 * Performance badge from grouped trend delta; optional flat-weeks → non_existence.
 */
export function classifyPerformanceCondition(
  deltaPct: number,
  options: {
    flatForTwoPlusWeeks?: boolean;
    atHistoricalHigh?: boolean;
  } = {},
): PerformanceCondition {
  if (options.flatForTwoPlusWeeks) return "non_existence";

  if (deltaPct < -5) return "danger";
  if (deltaPct < 0) return "emergency";
  if (deltaPct < 5) return "normal";
  if (deltaPct < 20) return "affluence";
  if (options.atHistoricalHigh) return "power";
  return "affluence";
}

/**
 * Count consecutive strict declines at end of series (bucket-to-bucket).
 * Uses only finite numbers; stops at null gap.
 */
export function consecutiveDeclinesAtEnd(values: ReadonlyArray<number | null>): number {
  let n = 0;
  for (let i = values.length - 1; i > 0; i--) {
    const cur = values[i];
    const prev = values[i - 1];
    if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) break;
    if (cur < prev) n++;
    else break;
  }
  return n;
}

/** Sum non-null values per index across series arrays (same length). */
export function sumAcrossSeriesAtIndex(
  matrices: ReadonlyArray<ReadonlyArray<number | null>>,
  index: number,
): number {
  let t = 0;
  for (const row of matrices) {
    const v = row[index];
    if (v != null && Number.isFinite(v)) t += v;
  }
  return t;
}
