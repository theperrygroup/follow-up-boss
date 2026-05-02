/**
 * Pure helpers for ISA performance pace chart (Y scaling, visual trend, badges).
 * Condition assignment uses data-sufficiency gates, relative slope vs Y-scale range,
 * grouped 6-bucket trend, and optional personnel-driven Power Change.
 */

import type { PacePersonnelChange } from "./types.js";

export const CLEAN_SCALE_UNITS = [
  1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000,
] as const;

export type PerformanceCondition =
  | "insufficient_data"
  | "non_existence"
  | "danger"
  | "emergency"
  | "normal"
  | "affluence"
  | "power"
  | "power_change";

export type PerformanceConfidence = "none" | "new" | "unconfirmed" | "standard" | "confirmed";

export interface AssignPerformanceConditionResult {
  condition: PerformanceCondition;
  confidence: PerformanceConfidence;
  /** When false, hide grouped trend + projection overlays. */
  showTrendLine: boolean;
  /** Primary badge text (condition name or data gate). */
  badgeLabel: string;
  /** Appended after badgeLabel (e.g. unconfirmed disclaimer). */
  badgeSuffix: string;
  /** Grouped 6-bucket trend delta % (0 when not computable). */
  deltaPct: number;
}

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

/** Minimum finite buckets per older/newer half to draw a grouped trend (missing ≠ zero). */
const GROUPED_TREND_MIN_PER_HALF = 2;

function averageFinite(vals: ReadonlyArray<number | null>): number | null {
  const xs = vals.filter((v): v is number => v != null && Number.isFinite(v));
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/**
 * 6-bucket visual trend: split older 3 vs newer 3 of the last 6 completed buckets.
 * Null/missing buckets are excluded from each half-average (not treated as zero).
 * When either half has fewer than {@link GROUPED_TREND_MIN_PER_HALF} finite values, segment and projection are omitted.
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
  const olderSlice = slice.slice(0, 3);
  const newerSlice = slice.slice(3, 6);
  const olderFinite = olderSlice.filter((v): v is number => v != null && Number.isFinite(v));
  const newerFinite = newerSlice.filter((v): v is number => v != null && Number.isFinite(v));

  if (
    olderFinite.length < GROUPED_TREND_MIN_PER_HALF ||
    newerFinite.length < GROUPED_TREND_MIN_PER_HALF
  ) {
    return {
      olderAvg: 0,
      newerAvg: 0,
      deltaPct: 0,
      segment: null,
      projection: null,
      projectionBuckets,
    };
  }

  const olderAvg = averageFinite(olderSlice)!;
  const newerAvg = averageFinite(newerSlice)!;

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

const RANGE_EPS = 1e-9;

/** Map relative slope (delta / Y-scale range) to graph-derived conditions. */
export function relativeSlopeToCondition(
  relativeSlope: number,
): Exclude<PerformanceCondition, "insufficient_data" | "power" | "power_change"> {
  if (!Number.isFinite(relativeSlope)) return "emergency";
  if (relativeSlope < -0.15) return "non_existence";
  if (relativeSlope < -0.03) return "danger";
  if (relativeSlope < 0.001) return "emergency";
  if (relativeSlope <= 0.05) return "normal";
  return "affluence";
}

function computeRelativeSlope(
  thisWeek: number,
  lastWeek: number,
  scaleFloor: number,
  scaleCeiling: number,
): number {
  const range = Math.max(scaleCeiling - scaleFloor, RANGE_EPS);
  return (thisWeek - lastWeek) / range;
}

function lastFiniteMedianValues(
  teamMedian: ReadonlyArray<number | null>,
  endExclusive: number,
): { n: number; thisWeek: number; lastWeek: number } | null {
  const finite: number[] = [];
  for (let i = 0; i < endExclusive; i++) {
    const v = teamMedian[i];
    if (v != null && Number.isFinite(v)) finite.push(v);
  }
  const n = finite.length;
  if (n < 2) return { n, thisWeek: NaN, lastWeek: NaN };
  return {
    n,
    thisWeek: finite[n - 1]!,
    lastWeek: finite[n - 2]!,
  };
}

/** Last `count` bucket slots (excluding trailing incomplete) all finite and ≥ threshold. */
function sustainedHighTail(
  teamMedian: ReadonlyArray<number | null>,
  endExclusive: number,
  count: number,
  minValue: number,
): boolean {
  const start = Math.max(0, endExclusive - count);
  const slice = teamMedian.slice(start, endExclusive);
  if (slice.length < count) return false;
  for (const v of slice) {
    if (v == null || !Number.isFinite(v)) return false;
    if (v < minValue) return false;
  }
  return true;
}

export interface AssignPerformanceConditionInput {
  /** Team median per bucket (same length as pace response). */
  teamMedian: ReadonlyArray<number | null>;
  /** Exclude trailing incomplete bucket(s). Default 1. */
  excludeTrailingBuckets?: number;
  /** Y domain from {@link computePerformanceScale} (threshold / power logic; sustained-high uses ceiling). */
  scaleFloor: number;
  scaleCeiling: number;
  /**
   * Rendered chart Y-axis domain ends (e.g. Recharts `domain={[yMin, yMax]}`).
   * When set, {@link computeRelativeSlope} uses `(chartDomainCeiling - chartDomainFloor)` so badge sensitivity matches pixels.
   */
  chartDomainFloor?: number;
  chartDomainCeiling?: number;
  /** Series for grouped 6-bucket trend (typically summed smoothed pace). */
  teamTotalsForTrend: ReadonlyArray<number | null>;
  projectionBuckets: number;
  personnelChanges?: ReadonlyArray<PacePersonnelChange> | null;
}

/**
 * Data sufficiency gates + relative slope + 6-bucket trend + Power (8+ points).
 * Power Change only when `personnel_changes` includes `trigger_power_change` + prior POWER.
 */
export function assignPerformanceCondition(
  input: AssignPerformanceConditionInput,
): AssignPerformanceConditionResult {
  const exclude = input.excludeTrailingBuckets ?? 1;
  const end = Math.max(0, input.teamMedian.length - exclude);

  const personnel = input.personnelChanges ?? [];
  for (const p of personnel) {
    if (p.trigger_power_change === true && p.prior_condition === "POWER") {
      return {
        condition: "power_change",
        confidence: "confirmed",
        showTrendLine: true,
        badgeLabel: "Power Change",
        badgeSuffix: "",
        deltaPct: 0,
      };
    }
  }

  let finiteCount = 0;
  for (let i = 0; i < end; i++) {
    const v = input.teamMedian[i];
    if (v != null && Number.isFinite(v)) finiteCount++;
  }

  if (finiteCount < 1) {
    return {
      condition: "insufficient_data",
      confidence: "none",
      showTrendLine: false,
      badgeLabel: "No Data Yet",
      badgeSuffix: "",
      deltaPct: 0,
    };
  }

  if (finiteCount === 1) {
    return {
      condition: "non_existence",
      confidence: "new",
      showTrendLine: false,
      badgeLabel: "Non-Existence (New)",
      badgeSuffix: "",
      deltaPct: 0,
    };
  }

  const lastTwo = lastFiniteMedianValues(input.teamMedian, end);
  if (!lastTwo || lastTwo.n < 2 || !Number.isFinite(lastTwo.thisWeek) || !Number.isFinite(lastTwo.lastWeek)) {
    return {
      condition: "insufficient_data",
      confidence: "none",
      showTrendLine: false,
      badgeLabel: "No Data Yet",
      badgeSuffix: "",
      deltaPct: 0,
    };
  }

  const slopeFloor = input.chartDomainFloor ?? input.scaleFloor;
  const slopeCeiling = input.chartDomainCeiling ?? input.scaleCeiling;
  const rel = computeRelativeSlope(lastTwo.thisWeek, lastTwo.lastWeek, slopeFloor, slopeCeiling);
  const slopeCondition = relativeSlopeToCondition(rel);

  const trend = computeGroupedSixBucketTrend(
    {
      series: input.teamTotalsForTrend.map((v) =>
        v != null && Number.isFinite(v) && v > 0 ? v : null,
      ),
      excludeTrailingBuckets: exclude,
    },
    input.projectionBuckets,
  );
  const deltaPct = trend.deltaPct;
  const histMax = input.scaleCeiling;

  if (lastTwo.n < 3) {
    const label = baseConditionLabel(slopeCondition);
    return {
      condition: slopeCondition,
      confidence: "unconfirmed",
      showTrendLine: false,
      badgeLabel: label,
      badgeSuffix: " (Unconfirmed — need more data)",
      deltaPct,
    };
  }

  if (lastTwo.n < 6) {
    const label = baseConditionLabel(slopeCondition);
    return {
      condition: slopeCondition,
      confidence: "standard",
      showTrendLine: false,
      badgeLabel: label,
      badgeSuffix: "",
      deltaPct,
    };
  }

  const olderAvg = trend.olderAvg;
  const trendFrac =
    olderAvg === 0 ? (trend.newerAvg === 0 ? 0 : 1) : (trend.newerAvg - olderAvg) / olderAvg;

  if (lastTwo.n >= 8) {
    const sustained = sustainedHighTail(input.teamMedian, end, 4, 0.85 * histMax);
    const trendFlatish = Math.abs(trendFrac) < 0.05;
    if (sustained && trendFlatish) {
      return {
        condition: "power",
        confidence: "confirmed",
        showTrendLine: true,
        badgeLabel: "Power",
        badgeSuffix: "",
        deltaPct,
      };
    }
  }

  const label = baseConditionLabel(slopeCondition);
  return {
    condition: slopeCondition,
    confidence: "confirmed",
    showTrendLine: true,
    badgeLabel: label,
    badgeSuffix: "",
    deltaPct,
  };
}

function baseConditionLabel(
  c: Exclude<PerformanceCondition, "insufficient_data" | "power" | "power_change">,
): string {
  switch (c) {
    case "non_existence":
      return "Non-Existence";
    case "danger":
      return "Danger";
    case "emergency":
      return "Emergency";
    case "normal":
      return "Normal";
    case "affluence":
      return "Affluence";
    default:
      return c;
  }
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
