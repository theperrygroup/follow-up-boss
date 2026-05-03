import { describe, expect, it } from "vitest";
import {
  alignPaceChartYDomain,
  assignPerformanceCondition,
  computeGroupedSixBucketTrend,
  computeHybridBadgeSlopeRange,
  computePerformanceScale,
  consecutiveDeclinesAtEnd,
  isFlatForWeeks,
  relativeSlopeToCondition,
  sustainedHighRun,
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
    expect(relativeSlopeToCondition(-0.15)).toBe("non_existence");
    expect(relativeSlopeToCondition(-0.12)).toBe("danger");
    expect(relativeSlopeToCondition(-0.1)).toBe("danger");
    expect(relativeSlopeToCondition(-0.02)).toBe("emergency");
    expect(relativeSlopeToCondition(0)).toBe("emergency");
    expect(relativeSlopeToCondition(0.0005)).toBe("emergency");
    expect(relativeSlopeToCondition(0.02)).toBe("normal");
    expect(relativeSlopeToCondition(0.1)).toBe("normal");
    expect(relativeSlopeToCondition(0.11)).toBe("affluence");
  });
});

function assign(
  teamMedian: (number | null)[],
  teamTotals: number[],
  scaleFloor: number,
  scaleCeiling: number,
  personnel?: Parameters<typeof assignPerformanceCondition>[0]["personnelChanges"],
  chartDomain?: { floor: number; ceiling: number },
  granularity?: Parameters<typeof assignPerformanceCondition>[0]["granularity"],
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
    granularity: granularity ?? "day",
  });
}

describe("sustainedHighRun", () => {
  it("returns false when one bucket in the run is below the floor", () => {
    const med: (number | null)[] = Array.from({ length: 30 }, () => 100);
    med[15] = 50;
    expect(sustainedHighRun(med, 30, 28, 93.5)).toBe(false);
  });
});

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

  it("returns power when 28-day top-band streak + grouped trend ≥ −2% (daily)", () => {
    const hi = 100;
    const low = 10;
    const med: (number | null)[] = [];
    for (let i = 0; i < 7; i++) med.push(low);
    for (let i = 0; i < 28; i++) med.push(hi);
    med.push(99, 101, null);
    expect(med.length).toBe(38);
    const totals = med.map((v) => Math.max(1, (v ?? 0) * 2));
    const end = med.length - 1;
    expect(sustainedHighRun(med, end, 28, 0.85 * 110)).toBe(true);
    const r = assign(med, totals, 0, 110);
    expect(r.condition).toBe("power");
    expect(r.showTrendLine).toBe(true);
  });

  it("does not promote Power when hourly granularity", () => {
    const hi = 100;
    const low = 10;
    const med: (number | null)[] = [];
    for (let i = 0; i < 7; i++) med.push(low);
    for (let i = 0; i < 28; i++) med.push(hi);
    med.push(99, 101, null);
    const totals = med.map((v) => Math.max(1, (v ?? 0) * 2));
    const r = assign(med, totals, 0, 110, undefined, undefined, "hour");
    expect(r.condition).not.toBe("power");
  });

  it("downgrades Affluence slope to Normal when grouped Δ% < −2%", () => {
    const med: (number | null)[] = Array.from({ length: 35 }, () => 50);
    med.push(50, 90, null);
    const totals = med.map((v) => Math.max(1, (v ?? 0) * 2));
    totals[31] = 300;
    totals[32] = 300;
    totals[33] = 300;
    totals[34] = 100;
    totals[35] = 100;
    totals[36] = 100;
    const scale = computePerformanceScale({ values: [50, 90], numDivisions: 10 });
    const r = assign(med, totals, scale.floor, scale.ceiling);
    expect(r.condition).toBe("normal");
    expect(r.badgeLabel).toBe("Normal");
    expect(r.badgeSuffix).toContain("spike vs trend");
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

  it("uses hybrid slope range (data span vs chart vs scale span)", () => {
    const med = [100, 115, null];
    const totals = [200, 230, 0];
    const scale = computePerformanceScale({ values: [100, 115], numDivisions: 10 });
    const end = 2;
    const hybridWide = computeHybridBadgeSlopeRange({
      teamMedian: med,
      endExclusive: end,
      chartDomainFloor: 0,
      chartDomainCeiling: 250,
      scaleFloor: scale.floor,
      scaleCeiling: scale.ceiling,
    });
    const hybridScaleOnly = computeHybridBadgeSlopeRange({
      teamMedian: med,
      endExclusive: end,
      scaleFloor: scale.floor,
      scaleCeiling: scale.ceiling,
    });
    expect(hybridWide.range).toBe(Math.max(15, 250));
    expect(hybridScaleOnly.range).toBe(Math.max(15, scale.ceiling - scale.floor));

    const rChart = assign(med, totals, scale.floor, scale.ceiling, [], {
      floor: 0,
      ceiling: 250,
    });
    const rScale = assign(med, totals, scale.floor, scale.ceiling);
    const relChart = (115 - 100) / hybridWide.range;
    const relScale = (115 - 100) / hybridScaleOnly.range;
    expect(rChart.condition).toBe(relativeSlopeToCondition(relChart));
    expect(rScale.condition).toBe(relativeSlopeToCondition(relScale));
    expect(relChart).toBeLessThan(relScale);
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
