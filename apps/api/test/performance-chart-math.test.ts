/**
 * @file apps/api/test/performance-chart-math.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (performance-chart-math.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  alignPaceChartYDomain,
  assignPerformanceCondition,
  computeGroupedSixBucketTrend,
  computePerformanceScale,
  consecutiveDeclinesAtEnd,
  isFlatForWeeks,
  relativeSlopeToCondition,
} from "@fub-isa/shared";

describe("computePerformanceScale", () => {
  it("derives floor, ceiling, and clean division unit", () => {
    const s = computePerformanceScale({
      values: [100, 247, 180, 300],
      targetLine: 120,
      numDivisions: 10,
    });
    expect(s.floor).toBeLessThanOrEqual(100);
    expect(s.ceiling).toBeGreaterThanOrEqual(s.floor);
    expect(s.unitPerDivision).toBeGreaterThan(0);
    expect(s.divisionLabel).toMatch(/^1 div = \d+ events\/day$/);
  });

  it("handles empty values with minimal domain", () => {
    const s = computePerformanceScale({ values: [], numDivisions: 10 });
    expect(s.ceiling).toBeGreaterThan(s.floor);
  });
});

describe("alignPaceChartYDomain", () => {
  it("extends yMax to whole steps and emits ticks matching unitPerDivision", () => {
    const { yMaxAligned, ticks } = alignPaceChartYDomain(0, 273, 25);
    expect(yMaxAligned).toBe(275);
    expect(ticks).toEqual([0, 25, 50, 75, 100, 125, 150, 175, 200, 225, 250, 275]);
  });

  it("keeps exact multiple span without unnecessary extension", () => {
    const { yMaxAligned, ticks } = alignPaceChartYDomain(0, 250, 25);
    expect(yMaxAligned).toBe(250);
    expect(ticks.length).toBe(11);
    expect(ticks[0]).toBe(0);
    expect(ticks[10]).toBe(250);
  });

  it("uses at least one step when yMin equals yMax", () => {
    const { yMaxAligned, ticks } = alignPaceChartYDomain(0, 0, 5);
    expect(yMaxAligned).toBe(5);
    expect(ticks).toEqual([0, 5]);
  });
});

describe("computeGroupedSixBucketTrend", () => {
  it("returns null segments when fewer than 6 completed buckets", () => {
    const r = computeGroupedSixBucketTrend(
      { series: [1, 2, 3, 4, null], excludeTrailingBuckets: 1 },
      7,
    );
    expect(r.segment).toBeNull();
    expect(r.projection).toBeNull();
  });

  it("computes older/newer averages and projection", () => {
    const series = [0, 0, 0, 0, 0, 0, 10, 10, 10, 20, 20, 20];
    const r = computeGroupedSixBucketTrend(
      { series, excludeTrailingBuckets: 0 },
      7,
    );
    expect(r.segment).not.toBeNull();
    expect(r.olderAvg).toBe(10);
    expect(r.newerAvg).toBe(20);
    expect(r.deltaPct).toBeGreaterThan(0);
    expect(r.projection).not.toBeNull();
  });

  it("omits segment when a half has too many missing buckets (null ≠ zero)", () => {
    const series = [100, 100, 100, 100, null, null, null, null, 10, 10, 10, 10];
    const r = computeGroupedSixBucketTrend(
      { series, excludeTrailingBuckets: 0 },
      7,
    );
    expect(r.segment).toBeNull();
    expect(r.projection).toBeNull();
    expect(r.deltaPct).toBe(0);
  });
});

describe("relativeSlopeToCondition", () => {
  it("maps relative slope bands (flat → emergency, no steep-NE path)", () => {
    expect(relativeSlopeToCondition(-0.2)).toBe("danger");
    expect(relativeSlopeToCondition(-0.15)).toBe("danger");
    expect(relativeSlopeToCondition(-0.12)).toBe("danger");
    expect(relativeSlopeToCondition(-0.1)).toBe("emergency");
    expect(relativeSlopeToCondition(-0.02)).toBe("emergency");
    expect(relativeSlopeToCondition(0)).toBe("emergency");
    expect(relativeSlopeToCondition(0.0005)).toBe("emergency");
    expect(relativeSlopeToCondition(0.02)).toBe("normal");
    expect(relativeSlopeToCondition(0.1)).toBe("normal");
    expect(relativeSlopeToCondition(0.11)).toBe("affluence");
  });

  it("returns emergency for non-finite input", () => {
    expect(relativeSlopeToCondition(NaN)).toBe("emergency");
    expect(relativeSlopeToCondition(Infinity)).toBe("emergency");
  });
});

/**
 * Test helper: pass the *finalized* dataPoints array directly (no trailing-bucket
 * exclusion), matching the Step 4 mental model where `dataPoints[i].value` is the
 * already-filtered list of finite team medians.
 */
function assign(
  values: (number | null)[],
  scaleFloor: number,
  scaleCeiling: number,
  personnel?: Parameters<typeof assignPerformanceCondition>[0]["personnelChanges"],
) {
  return assignPerformanceCondition({
    teamMedian: values,
    excludeTrailingBuckets: 0,
    scaleFloor,
    scaleCeiling,
    personnelChanges: personnel ?? [],
  });
}

describe("assignPerformanceCondition — Step 4 scenarios", () => {
  it("No data → insufficient_data", () => {
    const r = assign([], 0, 100);
    expect(r.condition).toBe("insufficient_data");
    expect(r.badgeLabel).toBe("No Data");
    expect(r.confidence).toBe("none");
    expect(r.showTrendLine).toBe(false);
  });

  it("One point → non_existence_new", () => {
    const r = assign([50], 0, 100);
    expect(r.condition).toBe("non_existence_new");
    expect(r.badgeLabel).toBe("Non-Existence (New)");
    expect(r.confidence).toBe("none");
    expect(r.showTrendLine).toBe(false);
  });

  it("Zero value falls in bottom-5% → non_existence (Collapsed) supersedes slope", () => {
    // [5, 0] over [0, 30]: bottomThreshold = 0 + 30*0.05 = 1.5; thisWeek=0 ≤ 1.5 → Collapsed.
    // The bottom-5% rule fires before the slope band, so even though the slope (-0.167)
    // would otherwise read as DANGER, the value-at-floor rule wins.
    const r = assign([5, 0], 0, 30);
    expect(r.condition).toBe("non_existence");
    expect(r.badgeLabel).toBe("Non-Existence");
    expect(r.reason).toContain("bottom 5%");
  });

  it("Flat line (no change) → emergency", () => {
    const r = assign([50, 50], 0, 100);
    expect(r.condition).toBe("emergency");
    expect(r.badgeLabel).toBe("Emergency");
    expect(r.confidence).toBe("unconfirmed");
  });

  it("Flat line (tiny noise within ±0.001 band) → emergency", () => {
    // relativeSlope = (50.05 - 50) / 100 = 0.0005 → emergency (flat band)
    const r = assign([50, 50.05], 0, 100);
    expect(r.condition).toBe("emergency");
  });

  it("Slight rise (slope = 0.05) → normal", () => {
    const r = assign([50, 55], 0, 100);
    expect(r.condition).toBe("normal");
  });

  it("Sharp rise (slope = 0.15) → affluence", () => {
    const r = assign([50, 65], 0, 100);
    expect(r.condition).toBe("affluence");
  });

  it("Slight decline (slope = -0.03) → emergency", () => {
    const r = assign([55, 52], 0, 100);
    expect(r.condition).toBe("emergency");
  });

  it("Sharp decline (slope = -0.15) → danger", () => {
    const r = assign([80, 65], 0, 100);
    expect(r.condition).toBe("danger");
  });

  it("Value in bottom 5% → non_existence (Collapsed)", () => {
    // thisWeek=3, bottomThreshold = 0 + 100*0.05 = 5 → 3 ≤ 5 → non_existence
    const r = assign([10, 3], 0, 100);
    expect(r.condition).toBe("non_existence");
    expect(r.badgeLabel).toBe("Non-Existence");
  });

  it("All values identical (range = 0) → emergency (zero-range guard)", () => {
    const r = assign([42, 42], 42, 42);
    expect(r.condition).toBe("emergency");
    expect(r.reason).toContain("Zero historical range");
  });

  it("Sustained high range (last 4 in top 15%, flat trend) → power", () => {
    // n=8, last4=[90,91,93,92] all ≥ 100 - 100*0.15 = 85; trendDelta ≈ 0.007 < 0.05 → POWER.
    const r = assign([90, 91, 89, 92, 90, 91, 93, 92], 0, 100);
    expect(r.condition).toBe("power");
    expect(r.badgeLabel).toBe("Power");
    expect(r.confidence).toBe("confirmed");
  });
});

describe("assignPerformanceCondition — extra coverage", () => {
  it("two-point input is unconfirmed with ' (Unconfirmed)' suffix", () => {
    const r = assign([1, 2], 0, 10);
    expect(r.confidence).toBe("unconfirmed");
    expect(r.badgeSuffix).toContain("Unconfirmed");
    expect(r.showTrendLine).toBe(false);
  });

  it("3–5 finite points yield 'standard' confidence with overlay flag", () => {
    // Per Step 3 spec: trendLine=true at the final return for n ≥ 3.
    // The actual overlay renders only when computeGroupedSixBucketTrend has 6+ buckets,
    // so showTrendLine=true here is a flag, not a guarantee of visible segments.
    const r = assign([1, 2, 3], 0, 10);
    expect(r.confidence).toBe("standard");
    expect(r.showTrendLine).toBe(true);
  });

  it("≥6 finite points produce 'confirmed' confidence and trendConfirms boolean", () => {
    const r = assign([10, 11, 12, 13, 14, 15], 0, 100);
    expect(r.confidence).toBe("confirmed");
    expect(r.showTrendLine).toBe(true);
    expect(typeof r.trendConfirms === "boolean").toBe(true);
  });

  it("trend contradicts single-week slope → suffix carries warning glyph", () => {
    // 6 medians: older3=[50,50,50] avg=50; newer3=[40,40,80] avg=53.33; trendDelta = +0.067 (rising).
    // Last two = 40 → 80 (delta=40, slope = 40/100 = 0.40 → affluence).
    // Affluence + trendDelta > 0 ⇒ trendConfirms = true.
    // Build a contradictory case: trend declining but slope rising.
    // medians = [80,80,80,40,40,80]: older3=80 avg, newer3=53.33 avg, trendDelta = -0.333.
    // Last two: 40 → 80 (delta=40 slope=0.4 → affluence). Affluence wants trendDelta>0; this trendDelta<0 ⇒ contradicts.
    const r = assign([80, 80, 80, 40, 40, 80], 0, 100);
    expect(r.condition).toBe("affluence");
    expect(r.trendConfirms).toBe(false);
    expect(r.badgeSuffix).toContain("⚠");
  });

  it("personnel power_change fires only when stats are also Power-eligible", () => {
    // Power-eligible streak (top-15%, flat), with personnel trigger → power_change.
    const r = assign(
      [90, 91, 89, 92, 90, 91, 93, 92],
      0,
      100,
      [
        {
          date: "2026-02-06",
          old_name: "Jane",
          new_name: "Bob",
          prior_condition: "POWER",
          trigger_power_change: true,
        },
      ],
    );
    expect(r.condition).toBe("power_change");
    expect(r.badgeLabel).toBe("Power Change");
  });

  it("personnel trigger without Power-eligible stats does NOT produce power_change", () => {
    // Below the top-15% band; Power gate fails; personnel trigger is ignored.
    const r = assign(
      [10, 11, 12, 13, 14, 15, 16, 17],
      0,
      100,
      [
        {
          date: "2026-02-06",
          old_name: "Jane",
          new_name: "Bob",
          prior_condition: "POWER",
          trigger_power_change: true,
        },
      ],
    );
    expect(r.condition).not.toBe("power_change");
  });

  it("ignores personnel row when trigger_power_change is false", () => {
    const r = assign(
      [90, 91, 89, 92, 90, 91, 93, 92],
      0,
      100,
      [
        {
          date: "2026-02-06",
          old_name: "A",
          new_name: "B",
          prior_condition: "POWER",
          trigger_power_change: false,
        },
      ],
    );
    expect(r.condition).toBe("power"); // stats still eligible; no Change marker
  });
});

describe("consecutiveDeclinesAtEnd", () => {
  it("counts strict declines from the end", () => {
    expect(consecutiveDeclinesAtEnd([1, 2, 3])).toBe(0);
    expect(consecutiveDeclinesAtEnd([5, 4, 3, 2])).toBe(3);
    expect(consecutiveDeclinesAtEnd([5, 4, 6, 3])).toBe(1);
  });
});

describe("isFlatForWeeks", () => {
  it("detects flat tail", () => {
    expect(
      isFlatForWeeks({
        series: [1, 1, 1, 1, 2],
        weeksAsBuckets: 2,
        epsilon: 1e-6,
      }),
    ).toBe(false);
    expect(
      isFlatForWeeks({
        series: [2, 3, 5, 5, 5],
        weeksAsBuckets: 2,
        epsilon: 1e-6,
      }),
    ).toBe(true);
  });
});
