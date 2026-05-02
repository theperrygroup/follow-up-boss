import { describe, expect, it } from "vitest";
import {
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
    expect(s.divisionLabel).toMatch(/^1 div = \d+/);
  });

  it("handles empty values with minimal domain", () => {
    const s = computePerformanceScale({ values: [], numDivisions: 10 });
    expect(s.ceiling).toBeGreaterThan(s.floor);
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
    // Last 6 buckets: older half mostly null; newer half solid — should not invent zeros for missing.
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
  it("maps relative slope bands (flat → emergency, not normal)", () => {
    expect(relativeSlopeToCondition(-0.2)).toBe("non_existence");
    expect(relativeSlopeToCondition(-0.1)).toBe("danger");
    expect(relativeSlopeToCondition(-0.02)).toBe("emergency");
    expect(relativeSlopeToCondition(0)).toBe("emergency");
    expect(relativeSlopeToCondition(0.0005)).toBe("emergency");
    expect(relativeSlopeToCondition(0.02)).toBe("normal");
    expect(relativeSlopeToCondition(0.08)).toBe("affluence");
  });
});

function assign(
  teamMedian: (number | null)[],
  teamTotals: number[],
  scaleFloor: number,
  scaleCeiling: number,
  personnel?: Parameters<typeof assignPerformanceCondition>[0]["personnelChanges"],
  chartDomain?: { floor: number; ceiling: number },
) {
  return assignPerformanceCondition({
    teamMedian,
    excludeTrailingBuckets: 1,
    scaleFloor,
    scaleCeiling,
    chartDomainFloor: chartDomain?.floor,
    chartDomainCeiling: chartDomain?.ceiling,
    teamTotalsForTrend: teamTotals,
    projectionBuckets: 14,
    personnelChanges: personnel ?? [],
  });
}

describe("assignPerformanceCondition", () => {
  it("returns insufficient_data when no completed median points", () => {
    const r = assign(
      [null, null, null],
      [0, 0, 0],
      0,
      10,
    );
    expect(r.condition).toBe("insufficient_data");
    expect(r.showTrendLine).toBe(false);
    expect(r.badgeLabel).toBe("No Data Yet");
  });

  it("returns non_existence (new) for a single finite median", () => {
    const r = assign([5, null, null], [1, 0, 0], 0, 10);
    expect(r.condition).toBe("non_existence");
    expect(r.confidence).toBe("new");
    expect(r.showTrendLine).toBe(false);
  });

  it("returns unconfirmed with suffix for two points", () => {
    const r = assign([1, 2, null], [1, 2, 0], 0, 10);
    expect(r.confidence).toBe("unconfirmed");
    expect(r.badgeSuffix).toContain("Unconfirmed");
    expect(r.showTrendLine).toBe(false);
  });

  it("returns standard without trend overlay for 3–5 points", () => {
    const r = assign([1, 2, 3, null, null], [1, 2, 3, 0, 0], 0, 10);
    expect(r.confidence).toBe("standard");
    expect(r.showTrendLine).toBe(false);
  });

  it("returns power when sustained high + flat grouped trend (8+ points)", () => {
    const hi = 100;
    // Fixed Y-scale so 0.85*ceiling clears the high plateau; last two differ enough to avoid flat→emergency.
    const med = [10, 10, 10, hi, hi, hi, hi, hi, 99, 101, null];
    const totals = med.map((v) => (v ?? 0) * 2);
    const r = assign(med, totals, 0, 110);
    expect(r.condition).toBe("power");
    expect(r.showTrendLine).toBe(true);
  });

  it("returns power_change when personnel gate fires", () => {
    const med = Array.from({ length: 10 }, (_, i) => (i < 9 ? 5 : null));
    const totals = med.map((v) => v ?? 0);
    const r = assign(med, totals, 0, 20, [
      {
        date: "2026-02-06",
        old_name: "Jane Smith",
        new_name: "Bob Jones",
        prior_condition: "POWER",
        trigger_power_change: true,
      },
    ]);
    expect(r.condition).toBe("power_change");
    expect(r.badgeLabel).toBe("Power Change");
  });

  it("uses chartDomain for relative slope when provided", () => {
    const med = [100, 102, null];
    const totals = [10, 10, 0];
    const scale = computePerformanceScale({ values: [100, 102], numDivisions: 10 });
    const rChart = assign(med, totals, scale.floor, scale.ceiling, [], {
      floor: 0,
      ceiling: 250,
    });
    const rScale = assign(med, totals, scale.floor, scale.ceiling);
    const slopeConditionChart = relativeSlopeToCondition((102 - 100) / (250 - 0));
    const slopeConditionScale = relativeSlopeToCondition(
      (102 - 100) / Math.max(scale.ceiling - scale.floor, 1e-9),
    );
    expect(rChart.condition).toBe(slopeConditionChart);
    expect(rScale.condition).toBe(slopeConditionScale);
    expect(rChart.condition).not.toBe(rScale.condition);
  });

  it("ignores personnel row when trigger_power_change is false", () => {
    const med = [1, 2, 3, 4, 5, 6, 7, null];
    const totals = [1, 2, 3, 4, 5, 6, 7, 0];
    const scale = computePerformanceScale({ values: med.filter((x): x is number => x != null) });
    const r = assign(med, totals, scale.floor, scale.ceiling, [
      {
        date: "2026-02-06",
        old_name: "A",
        new_name: "B",
        prior_condition: "POWER",
        trigger_power_change: false,
      },
    ]);
    expect(r.condition).not.toBe("power_change");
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
