/**
 * @file apps/api/test/normalization.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (normalization.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  countToDailyPace,
  countsToDailyPace,
  daysInRangeIso,
  daysPerBucket,
  totalToDailyPace,
} from "@fub-isa/shared/normalization";

describe("daysPerBucket", () => {
  it("hour bucket = 1/24 day", () => {
    expect(daysPerBucket("hour")).toBeCloseTo(1 / 24, 12);
  });
  it("day bucket = 1 day", () => {
    expect(daysPerBucket("day")).toBe(1);
  });
  it("week bucket = 7 days", () => {
    expect(daysPerBucket("week")).toBe(7);
  });
  it("month bucket = 30 days (documented approximation)", () => {
    expect(daysPerBucket("month")).toBe(30);
  });
});

describe("countToDailyPace", () => {
  it("hour count of 2 = 48 transfers/day", () => {
    expect(countToDailyPace(2, "hour")).toBe(48);
  });
  it("day count of 5 = 5 transfers/day", () => {
    expect(countToDailyPace(5, "day")).toBe(5);
  });
  it("week count of 14 = 2 transfers/day", () => {
    expect(countToDailyPace(14, "week")).toBe(2);
  });
  it("month count of 60 = 2 transfers/day", () => {
    expect(countToDailyPace(60, "month")).toBe(2);
  });
  it("null in => null out", () => {
    expect(countToDailyPace(null, "day")).toBeNull();
  });
  it("non-finite in => null out", () => {
    expect(countToDailyPace(Number.NaN, "day")).toBeNull();
  });
});

describe("countsToDailyPace", () => {
  it("normalizes a vector preserving null holes", () => {
    expect(countsToDailyPace([1, null, 3], "hour")).toEqual([24, null, 72]);
  });
});

describe("totalToDailyPace", () => {
  it("divides by days in range", () => {
    expect(totalToDailyPace(10, 5)).toBe(2);
  });
  it("returns null when range is 0 to avoid Infinity", () => {
    expect(totalToDailyPace(10, 0)).toBeNull();
    expect(totalToDailyPace(10, -1)).toBeNull();
  });
  it("supports fractional partial-day windows", () => {
    expect(totalToDailyPace(7, 7 / 24)).toBe(24);
  });
});

describe("daysInRangeIso", () => {
  it("24h window = 1.0 days", () => {
    expect(
      daysInRangeIso("2026-04-25T00:00:00Z", "2026-04-26T00:00:00Z"),
    ).toBeCloseTo(1, 9);
  });
  it("7-day window = 7.0 days", () => {
    expect(
      daysInRangeIso("2026-04-19T00:00:00Z", "2026-04-26T00:00:00Z"),
    ).toBeCloseTo(7, 9);
  });
  it("zero or inverted window = 0", () => {
    expect(
      daysInRangeIso("2026-04-26T00:00:00Z", "2026-04-26T00:00:00Z"),
    ).toBe(0);
    expect(
      daysInRangeIso("2026-04-26T00:00:00Z", "2026-04-25T00:00:00Z"),
    ).toBe(0);
  });
  it("malformed inputs => 0 (does not throw)", () => {
    expect(daysInRangeIso("nope", "2026-04-26T00:00:00Z")).toBe(0);
  });
});
