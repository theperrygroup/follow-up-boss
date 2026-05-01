import { describe, expect, it } from "vitest";
import {
  classifyPerformanceCondition,
  computeGroupedSixBucketTrend,
  computePerformanceScale,
  consecutiveDeclinesAtEnd,
  isFlatForWeeks,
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
});

describe("classifyPerformanceCondition", () => {
  it("maps delta bands", () => {
    expect(classifyPerformanceCondition(-10)).toBe("danger");
    expect(classifyPerformanceCondition(-2)).toBe("emergency");
    expect(classifyPerformanceCondition(2)).toBe("normal");
    expect(classifyPerformanceCondition(10)).toBe("affluence");
    expect(classifyPerformanceCondition(25, { atHistoricalHigh: true })).toBe("power");
    expect(classifyPerformanceCondition(25, { atHistoricalHigh: false })).toBe("affluence");
    expect(
      classifyPerformanceCondition(0, { flatForTwoPlusWeeks: true }),
    ).toBe("non_existence");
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
