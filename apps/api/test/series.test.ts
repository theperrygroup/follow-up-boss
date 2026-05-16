/**
 * @file apps/api/test/series.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (series.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  classifyTrend,
  olsTrend,
  percentileAcross,
  rollingMean,
  trendSeries,
} from "../src/lib/series.js";

describe("rollingMean", () => {
  it("mean over a sliding window of integers", () => {
    expect(rollingMean([1, 2, 3, 4, 5], 3)).toEqual([
      1,
      1.5,
      2,
      3,
      4,
    ]);
  });

  it("treats null as a hole and emits null when the window has zero values", () => {
    expect(rollingMean([null, null, null, 4], 2)).toEqual([
      null,
      null,
      null,
      4,
    ]);
  });

  it("ignores nulls inside a window without distorting the mean", () => {
    // [2, null, 4, null, 6] with window=3:
    //   i=0  window=[2]              -> mean 2
    //   i=1  window=[2, null]        -> mean 2 (null skipped)
    //   i=2  window=[2, null, 4]     -> mean 3
    //   i=3  window=[null, 4, null]  -> mean 4 (only 4 contributes)
    //   i=4  window=[4, null, 6]     -> mean 5
    expect(rollingMean([2, null, 4, null, 6], 3)).toEqual([2, 2, 3, 4, 5]);
  });

  it("rejects non-positive windows", () => {
    expect(() => rollingMean([1, 2], 0)).toThrow(RangeError);
    expect(() => rollingMean([1, 2], -1)).toThrow(RangeError);
    expect(() => rollingMean([1, 2], 1.5)).toThrow(RangeError);
  });
});

describe("percentileAcross", () => {
  it("median across two equal-length series", () => {
    expect(
      percentileAcross(
        [
          [10, 20, 30],
          [30, 40, 50],
        ],
        0.5,
      ),
    ).toEqual([20, 30, 40]);
  });

  it("p25 / p75 interpolate linearly", () => {
    const series = [
      [1, 1, 1],
      [2, 2, 2],
      [3, 3, 3],
      [4, 4, 4],
    ];
    expect(percentileAcross(series, 0.25)).toEqual([1.75, 1.75, 1.75]);
    expect(percentileAcross(series, 0.75)).toEqual([3.25, 3.25, 3.25]);
  });

  it("ignores nulls at each index", () => {
    expect(
      percentileAcross(
        [
          [10, null, 30],
          [null, 40, 50],
        ],
        0.5,
      ),
    ).toEqual([10, 40, 40]);
  });

  it("emits null when all values at an index are null", () => {
    expect(
      percentileAcross(
        [
          [null, 10],
          [null, 20],
        ],
        0.5,
      ),
    ).toEqual([null, 15]);
  });

  it("rejects q outside [0,1]", () => {
    expect(() => percentileAcross([[1, 2]], -0.1)).toThrow(RangeError);
    expect(() => percentileAcross([[1, 2]], 1.5)).toThrow(RangeError);
  });
});

describe("olsTrend", () => {
  it("recovers slope and intercept on a straight line", () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = [1, 3, 5, 7, 9];
    const trend = olsTrend(xs, ys);
    expect(trend).not.toBeNull();
    expect(trend!.slope).toBeCloseTo(2, 10);
    expect(trend!.intercept).toBeCloseTo(1, 10);
  });

  it("returns null with fewer than 2 valid points", () => {
    expect(olsTrend([0], [1])).toBeNull();
    expect(olsTrend([0, 1], [null, null])).toBeNull();
  });

  it("returns null when xs has zero variance", () => {
    expect(olsTrend([3, 3, 3], [1, 2, 3])).toBeNull();
  });

  it("ignores null y values without distorting the fit", () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = [1, null, 5, null, 9];
    const trend = olsTrend(xs, ys);
    expect(trend).not.toBeNull();
    expect(trend!.slope).toBeCloseTo(2, 10);
  });
});

describe("trendSeries / classifyTrend", () => {
  it("emits a straight-line projection over the requested length", () => {
    const trend = { slope: 1.5, intercept: 0.5 };
    expect(trendSeries(trend, 4)).toEqual([0.5, 2, 3.5, 5]);
  });

  it("returns nulls when no trend is supplied", () => {
    expect(trendSeries(null, 3)).toEqual([null, null, null]);
  });

  it("classifies slopes with a tolerance band", () => {
    expect(classifyTrend(0.1)).toBe("up");
    expect(classifyTrend(-0.1)).toBe("down");
    expect(classifyTrend(0.005)).toBe("flat");
    expect(classifyTrend(null)).toBe("unknown");
    expect(classifyTrend(Number.NaN)).toBe("unknown");
  });
});
