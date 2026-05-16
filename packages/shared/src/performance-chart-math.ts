/**
 * @file packages/shared/src/performance-chart-math.ts
 * @purpose Pure math for ISA pace chart Y-scale, performance condition badges, and trend confidence.
 * @connections apps/web TransferPaceChart, packages/shared/types.ts PacePersonnelChange
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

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
  | "non_existence_new"
  | "non_existence"
  | "danger"
  | "emergency"
  | "normal"
  | "affluence"
  | "power"
  | "power_change";

export type PerformanceConfidence = "none" | "unconfirmed" | "standard" | "confirmed";

export interface AssignPerformanceConditionResult {
  condition: PerformanceCondition;
  confidence: PerformanceConfidence;
  /** When false, hide grouped trend + projection overlays. */
  showTrendLine: boolean;
  /** Primary badge text (condition name or data gate). */
  badgeLabel: string;
  /** Appended after badgeLabel (e.g. unconfirmed disclaimer or trend-warning glyph). */
  badgeSuffix: string;
  /** 3-vs-3 trend delta % over last six finite medians (0 when not computable). */
  deltaPct: number;
  /** Audit string explaining why this condition was assigned. */
  reason: string;
  /**
   * True when 6-bucket trend direction agrees with single-week slope, false when
   * it contradicts (operator monitor-next-week glyph), null when not computable.
   */
  trendConfirms: boolean | null;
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

/** Slope band thresholds (single-source range = historicalMax − historicalMin). */
const SLOPE_DANGER = -0.1;
const SLOPE_EMERGENCY_NEG = -0.001;
const SLOPE_EMERGENCY_FLAT_MAX = 0.001;
const SLOPE_NORMAL_MAX = 0.1;

/** Bottom 5% of historical range → Non-Existence (Collapsed). */
const COLLAPSED_BOTTOM_FRAC = 0.05;

/** Top 15% of historical range → Power top-band threshold. */
const POWER_TOP_BAND_FRAC = 0.15;

/** |trendDelta| ceiling for Power eligibility (3-vs-3 averages over last 6). */
const POWER_TREND_FLAT_FRAC = 0.05;

/** Minimum finite team-median points before Power can fire. */
const POWER_MIN_POINTS = 8;

/** Last N finite team-median values that must all sit in the top band for Power. */
const POWER_SUSTAINED_TAIL = 4;

/**
 * Map relative slope (single-week delta / historical range) to a single-week
 * graph-derived condition. Non-Existence is NOT produced here — only the
 * Collapsed (bottom-5%) and zero-range guards in `assignPerformanceCondition`
 * yield Non-Existence.
 */
export function relativeSlopeToCondition(
  relativeSlope: number,
): Exclude<
  PerformanceCondition,
  "insufficient_data" | "non_existence_new" | "non_existence" | "power" | "power_change"
> {
  if (!Number.isFinite(relativeSlope)) return "emergency";
  if (relativeSlope < SLOPE_DANGER) return "danger";
  if (relativeSlope < SLOPE_EMERGENCY_NEG) return "emergency";
  if (relativeSlope <= SLOPE_EMERGENCY_FLAT_MAX) return "emergency";
  if (relativeSlope <= SLOPE_NORMAL_MAX) return "normal";
  return "affluence";
}

/** Finite values of `teamMedian` on `[0, endExclusive)`. */
function finiteMedianValues(
  teamMedian: ReadonlyArray<number | null>,
  endExclusive: number,
): number[] {
  const out: number[] = [];
  for (let i = 0; i < endExclusive; i++) {
    const v = teamMedian[i];
    if (v != null && Number.isFinite(v)) out.push(v);
  }
  return out;
}

function average(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export interface AssignPerformanceConditionInput {
  /** Team median per bucket (same length as pace response). */
  teamMedian: ReadonlyArray<number | null>;
  /** Exclude trailing incomplete bucket(s). Default 1. */
  excludeTrailingBuckets?: number;
  /**
   * Recent-history universe for the slope denominator and Collapsed/Power thresholds.
   * SPA passes `scaleFloor`/`scaleCeiling` from {@link computePerformanceScale}.
   */
  scaleFloor: number;
  scaleCeiling: number;
  /** Personnel events; Power Change replaces Power only when stats are also Power-eligible. */
  personnelChanges?: ReadonlyArray<PacePersonnelChange> | null;
}

/**
 * Manager-tree condition assignment with explicit gates:
 * 1. No finite medians → INSUFFICIENT_DATA ("No Data").
 * 2. Single finite median → NON_EXISTENCE_NEW ("Non-Existence (New)").
 * 3. range = historicalMax − historicalMin = 0 → EMERGENCY (zero-range guard).
 * 4. Latest median ≤ historicalMin + 5% × range → NON_EXISTENCE (Collapsed).
 * 5. Otherwise: relativeSlope = (last − prior) / range maps to DANGER / EMERGENCY (incl. flat) / NORMAL / AFFLUENCE.
 * 6. n ≥ 8 with last 4 in top-15% band and |3-vs-3 trendDelta| < 5% → POWER (or POWER_CHANGE if personnel gate fires).
 *
 * `range` is sourced from `scaleFloor` / `scaleCeiling` (recent-history universe).
 * No hybrid range, no granularity gating, no Affluence-vs-trend downgrade.
 */
export function assignPerformanceCondition(
  input: AssignPerformanceConditionInput,
): AssignPerformanceConditionResult {
  const exclude = input.excludeTrailingBuckets ?? 1;
  const end = Math.max(0, input.teamMedian.length - exclude);
  const finite = finiteMedianValues(input.teamMedian, end);
  const n = finite.length;

  // ── GATE 1: No data ────────────────────────────────────────────────
  if (n === 0) {
    return {
      condition: "insufficient_data",
      confidence: "none",
      showTrendLine: false,
      badgeLabel: "No Data",
      badgeSuffix: "",
      deltaPct: 0,
      reason: "No finite team-median values on window.",
      trendConfirms: null,
    };
  }

  // ── GATE 2: One point ─────────────────────────────────────────────
  if (n === 1) {
    return {
      condition: "non_existence_new",
      confidence: "none",
      showTrendLine: false,
      badgeLabel: "Non-Existence (New)",
      badgeSuffix: "",
      deltaPct: 0,
      reason: "Single data point — no slope computable.",
      trendConfirms: null,
    };
  }

  const historicalMin = input.scaleFloor;
  const historicalMax = input.scaleCeiling;
  const range = historicalMax - historicalMin;

  // ── ZERO-RANGE GUARD ──────────────────────────────────────────────
  if (!Number.isFinite(range) || range <= 0) {
    return {
      condition: "emergency",
      confidence: "standard",
      showTrendLine: true,
      badgeLabel: "Emergency",
      badgeSuffix: "",
      deltaPct: 0,
      reason: "Zero historical range — all recorded values are identical (flat stat).",
      trendConfirms: null,
    };
  }

  const thisWeek = finite[n - 1]!;
  const lastWeek = finite[n - 2]!;
  const delta = thisWeek - lastWeek;
  const relativeSlope = delta / range;

  // ── COLLAPSED → NON_EXISTENCE ─────────────────────────────────────
  const bottomThreshold = historicalMin + range * COLLAPSED_BOTTOM_FRAC;
  if (thisWeek <= bottomThreshold) {
    return {
      condition: "non_existence",
      confidence: "standard",
      showTrendLine: true,
      badgeLabel: "Non-Existence",
      badgeSuffix: "",
      deltaPct: 0,
      reason: `Value ${thisWeek} at or below bottom 5% threshold (${bottomThreshold.toFixed(2)}).`,
      trendConfirms: null,
    };
  }

  // ── SINGLE-WEEK SLOPE → BAND CONDITION ────────────────────────────
  const slopeCondition = relativeSlopeToCondition(relativeSlope);
  const slopeLabel = baseConditionLabel(slopeCondition);

  // ── GATE 3: Only 2 points → unconfirmed ───────────────────────────
  if (n < 3) {
    return {
      condition: slopeCondition,
      confidence: "unconfirmed",
      showTrendLine: false,
      badgeLabel: slopeLabel,
      badgeSuffix: " (Unconfirmed)",
      deltaPct: 0,
      reason: "Only 2 data points — insufficient trend history.",
      trendConfirms: null,
    };
  }

  // ── 6-BUCKET 3-vs-3 TREND ON FINITE MEDIANS ───────────────────────
  let trendDelta: number | null = null;
  let trendConfirms: boolean | null = null;
  if (n >= 6) {
    const last6 = finite.slice(-6);
    const olderAvg = average(last6.slice(0, 3));
    const newerAvg = average(last6.slice(3, 6));
    trendDelta = olderAvg > 0 ? (newerAvg - olderAvg) / olderAvg : null;
    if (trendDelta !== null) {
      trendConfirms =
        (slopeCondition === "normal" && trendDelta > 0) ||
        (slopeCondition === "affluence" && trendDelta > 0) ||
        (slopeCondition === "emergency" && trendDelta <= 0) ||
        (slopeCondition === "danger" && trendDelta < 0);
    }
  }
  const deltaPct = trendDelta !== null ? trendDelta * 100 : 0;

  // ── POWER (with optional POWER_CHANGE) ────────────────────────────
  if (n >= POWER_MIN_POINTS) {
    const last4 = finite.slice(-POWER_SUSTAINED_TAIL);
    const topThreshold = historicalMax - range * POWER_TOP_BAND_FRAC;
    const allInHighRange =
      last4.length === POWER_SUSTAINED_TAIL && last4.every((v) => v >= topThreshold);
    const trendIsNormalOrFlat = trendDelta !== null && Math.abs(trendDelta) < POWER_TREND_FLAT_FRAC;

    if (allInHighRange && trendIsNormalOrFlat) {
      const personnel = input.personnelChanges ?? [];
      const triggersChange = personnel.some(
        (p) => p.trigger_power_change === true && p.prior_condition === "POWER",
      );
      if (triggersChange) {
        return {
          condition: "power_change",
          confidence: "confirmed",
          showTrendLine: true,
          badgeLabel: "Power Change",
          badgeSuffix: "",
          deltaPct,
          reason: "Personnel change occurred during Power condition.",
          trendConfirms,
        };
      }
      return {
        condition: "power",
        confidence: "confirmed",
        showTrendLine: true,
        badgeLabel: "Power",
        badgeSuffix: "",
        deltaPct,
        reason: `Sustained at high range (>= ${topThreshold.toFixed(2)}) for ${POWER_SUSTAINED_TAIL}+ weeks with flat/normal trend.`,
        trendConfirms,
      };
    }
  }

  // ── FINAL: confirmed slope condition (with optional trend-warning glyph) ──
  const confidence: PerformanceConfidence = n >= 6 ? "confirmed" : "standard";
  const warning = trendConfirms === false ? " ⚠" : "";
  return {
    condition: slopeCondition,
    confidence,
    showTrendLine: true,
    badgeLabel: slopeLabel,
    badgeSuffix: warning,
    deltaPct,
    reason: `relativeSlope=${relativeSlope.toFixed(4)}, delta=${delta}, range=${range.toFixed(2)}${trendConfirms === false ? " — trend contradicts single-week slant" : ""}`,
    trendConfirms,
  };
}

function baseConditionLabel(
  c: Exclude<
    PerformanceCondition,
    "insufficient_data" | "non_existence_new" | "non_existence" | "power" | "power_change"
  >,
): string {
  switch (c) {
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
