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
  /** Label e.g. "1 div = 25 events/day" */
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
    divisionLabel: `1 div = ${unitPerDivision} events/day`,
  };
}

/**
 * After clamping Y domain (e.g. pin 0, extend for exceptional reference), align the top
 * to an integer number of {@link ComputeScaleResult.unitPerDivision} steps from `yMin`
 * so Recharts ticks match `divisionLabel`.
 */
export function alignPaceChartYDomain(
  yMin: number,
  yMax: number,
  step: number,
): { yMaxAligned: number; ticks: number[] } {
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || !(step > 0)) {
    return { yMaxAligned: yMax, ticks: [yMin, yMax].filter((x) => Number.isFinite(x)) };
  }
  if (yMax < yMin) return { yMaxAligned: yMin, ticks: [yMin] };
  const span = yMax - yMin;
  const nDiv = Math.max(1, Math.ceil(span / step - 1e-9));
  const yMaxAligned = yMin + nDiv * step;
  const ticks: number[] = [];
  for (let k = 0; k <= nDiv; k++) ticks.push(yMin + k * step);
  return { yMaxAligned, ticks };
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

/** Grouped-trend gate: Affluence downgrades to Normal when weaker than this (matches pace decline styling). */
export const AFFLUENCE_DOWNGRADE_DELTA_PCT = -2;

/** Top ~15% of scale reference for Power sustained streak. */
export const POWER_TOP_BAND_FRAC = 0.85;

/** Consecutive daily buckets required in the top band for Power (calendar lanes). */
export const POWER_STREAK_BUCKETS_DAILY = 28;

const SLOPE_NON_EXISTENCE_STEEP = -0.15;
const SLOPE_DANGER = -0.1;
const SLOPE_EMERGENCY_NEG = -0.001;
const SLOPE_EMERGENCY_FLAT_MAX = 0.001;
const SLOPE_NORMAL_MAX = 0.1;

/** Near historical floor: collapse toward Non-Existence (not New). */
const COLLAPSED_NEAR_MIN_FRAC = 0.05;

export type PaceBadgeGranularity = "hour" | "day";

/**
 * Hybrid denominator for badge relative slope: max(data span, chart span, ε)
 * so neither collapsed data-only ranges nor pixel stretch dominates alone.
 */
export function computeHybridBadgeSlopeRange(input: {
  teamMedian: ReadonlyArray<number | null>;
  endExclusive: number;
  chartDomainFloor?: number;
  chartDomainCeiling?: number;
  scaleFloor: number;
  scaleCeiling: number;
}): {
  range: number;
  dataSpan: number;
  chartSpan: number;
  histMinData: number;
  histMaxData: number;
} {
  let histMinData = Infinity;
  let histMaxData = -Infinity;
  for (let i = 0; i < input.endExclusive; i++) {
    const v = input.teamMedian[i];
    if (v != null && Number.isFinite(v)) {
      histMinData = Math.min(histMinData, v);
      histMaxData = Math.max(histMaxData, v);
    }
  }
  if (!Number.isFinite(histMinData)) histMinData = 0;
  if (!Number.isFinite(histMaxData)) histMaxData = 0;
  const dataSpan = Math.max(histMaxData - histMinData, RANGE_EPS);
  const cf = input.chartDomainFloor ?? input.scaleFloor;
  const cc = input.chartDomainCeiling ?? input.scaleCeiling;
  const chartSpan = Math.max(cc - cf, RANGE_EPS);
  const range = Math.max(RANGE_EPS, dataSpan, chartSpan);
  return { range, dataSpan, chartSpan, histMinData, histMaxData };
}

/** Last `length` bucket slots before `endExclusive` must each be finite and ≥ `minValue`. */
export function sustainedHighRun(
  teamMedian: ReadonlyArray<number | null>,
  endExclusive: number,
  length: number,
  minValue: number,
): boolean {
  if (length <= 0 || endExclusive < length) return false;
  const start = endExclusive - length;
  for (let i = start; i < endExclusive; i++) {
    const v = teamMedian[i];
    if (v == null || !Number.isFinite(v) || v < minValue) return false;
  }
  return true;
}

/**
 * Map relative slope (week-over-week delta / hybrid range). Precedence:
 * Non-Existence (steep) → Danger → Emergency (downward or flat) → Normal → Affluence.
 */
export function relativeSlopeToCondition(
  relativeSlope: number,
): Exclude<PerformanceCondition, "insufficient_data" | "power" | "power_change"> {
  if (!Number.isFinite(relativeSlope)) return "emergency";
  if (relativeSlope <= SLOPE_NON_EXISTENCE_STEEP) return "non_existence";
  if (relativeSlope <= SLOPE_DANGER) return "danger";
  if (relativeSlope < SLOPE_EMERGENCY_NEG) return "emergency";
  if (relativeSlope <= SLOPE_EMERGENCY_FLAT_MAX) return "emergency";
  if (relativeSlope <= SLOPE_NORMAL_MAX) return "normal";
  return "affluence";
}

function computeRelativeSlope(thisWeek: number, lastWeek: number, range: number): number {
  return (thisWeek - lastWeek) / Math.max(range, RANGE_EPS);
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
   * Feeds {@link computeHybridBadgeSlopeRange} **chartSpan** with scale ends as fallback.
   */
  chartDomainFloor?: number;
  chartDomainCeiling?: number;
  /** Series for grouped 6-bucket trend (typically summed smoothed pace). */
  teamTotalsForTrend: ReadonlyArray<number | null>;
  projectionBuckets: number;
  personnelChanges?: ReadonlyArray<PacePersonnelChange> | null;
  /** Power sustained streak uses `POWER_STREAK_BUCKETS_DAILY` only when `day`; `hour` disables Power. */
  granularity?: PaceBadgeGranularity;
}

/**
 * Data sufficiency gates + hybrid relative slope + grouped trend + Power (daily: 28 buckets in top band).
 * Power Change only when `personnel_changes` includes `trigger_power_change` + prior POWER.
 */
export function assignPerformanceCondition(
  input: AssignPerformanceConditionInput,
): AssignPerformanceConditionResult {
  const exclude = input.excludeTrailingBuckets ?? 1;
  const end = Math.max(0, input.teamMedian.length - exclude);
  const granularity: PaceBadgeGranularity = input.granularity ?? "day";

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

  const hybrid = computeHybridBadgeSlopeRange({
    teamMedian: input.teamMedian,
    endExclusive: end,
    chartDomainFloor: input.chartDomainFloor,
    chartDomainCeiling: input.chartDomainCeiling,
    scaleFloor: input.scaleFloor,
    scaleCeiling: input.scaleCeiling,
  });
  const rel = computeRelativeSlope(lastTwo.thisWeek, lastTwo.lastWeek, hybrid.range);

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

  /** Scale reference for Power top band (rendered ceiling when passed). */
  const histRef = Math.max(
    input.scaleCeiling,
    input.chartDomainCeiling ?? input.scaleCeiling,
  );
  const topBandMin = POWER_TOP_BAND_FRAC * histRef;

  const hasMedianSpread = hybrid.histMaxData > hybrid.histMinData + 1e-9;
  const collapsedFloor =
    hybrid.histMinData + COLLAPSED_NEAR_MIN_FRAC * Math.max(hybrid.dataSpan, RANGE_EPS);
  const isCollapsed =
    hasMedianSpread &&
    lastTwo.n >= 2 &&
    finiteCount >= 2 &&
    lastTwo.thisWeek <= collapsedFloor &&
    !Number.isNaN(collapsedFloor);

  let slopeCondition: Exclude<
    PerformanceCondition,
    "insufficient_data" | "power" | "power_change"
  >;
  let badgeLabelCustom: string | null = null;

  if (isCollapsed) {
    slopeCondition = "non_existence";
    badgeLabelCustom = "Non-Existence (Collapsed)";
  } else {
    slopeCondition = relativeSlopeToCondition(rel);
  }

  let condition: PerformanceCondition = slopeCondition;
  let badgeSuffix = "";

  if (condition === "affluence" && deltaPct < AFFLUENCE_DOWNGRADE_DELTA_PCT) {
    condition = "normal";
    badgeSuffix = " (spike vs trend)";
  }

  const crisisHeadline =
    condition === "danger" ||
    condition === "emergency" ||
    condition === "non_existence";

  const powerStreakLen = granularity === "day" ? POWER_STREAK_BUCKETS_DAILY : 0;
  const powerStreakOk =
    powerStreakLen > 0 &&
    sustainedHighRun(input.teamMedian, end, powerStreakLen, topBandMin);

  const powerEligible =
    granularity === "day" &&
    lastTwo.n >= 8 &&
    deltaPct >= AFFLUENCE_DOWNGRADE_DELTA_PCT &&
    !isCollapsed &&
    !crisisHeadline &&
    powerStreakOk &&
    (condition === "normal" || condition === "affluence");

  if (powerEligible) {
    return {
      condition: "power",
      confidence: "confirmed",
      showTrendLine: true,
      badgeLabel: "Power",
      badgeSuffix: "",
      deltaPct,
    };
  }

  const label =
    badgeLabelCustom ??
    (condition === "normal" && badgeSuffix.trim()
      ? "Normal"
      : baseConditionLabel(
          condition as Exclude<
            PerformanceCondition,
            "insufficient_data" | "power" | "power_change"
          >,
        ));

  if (lastTwo.n < 3) {
    const unconfirmedNote = "(Unconfirmed — need more data)";
    const suffixMerged = [badgeSuffix.trim(), unconfirmedNote].filter(Boolean).join(" ");
    return {
      condition,
      confidence: "unconfirmed",
      showTrendLine: false,
      badgeLabel: label,
      badgeSuffix: suffixMerged ? ` ${suffixMerged}` : "",
      deltaPct,
    };
  }

  if (lastTwo.n < 6) {
    return {
      condition,
      confidence: "standard",
      showTrendLine: false,
      badgeLabel: label,
      badgeSuffix: badgeSuffix.trim(),
      deltaPct,
    };
  }

  return {
    condition,
    confidence: "confirmed",
    showTrendLine: true,
    badgeLabel: label,
    badgeSuffix: badgeSuffix.trim(),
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
