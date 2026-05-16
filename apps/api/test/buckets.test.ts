/**
 * @file apps/api/test/buckets.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (buckets.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { bucketKey, enumerateBuckets } from "../src/lib/buckets.js";

const TZ = "America/Denver";

describe("bucketKey day", () => {
  it("buckets a UTC instant to the local Denver day", () => {
    expect(bucketKey("2026-04-25T05:00:00Z", "day", TZ)).toBe(
      "2026-04-24T00:00:00",
    );
    expect(bucketKey("2026-04-25T07:00:00Z", "day", TZ)).toBe(
      "2026-04-25T00:00:00",
    );
  });

  it("DST end (Nov 2 2025): 1:30 MDT and 1:30 MST share the same local day", () => {
    const beforeFallBack = bucketKey("2025-11-02T07:30:00Z", "day", TZ);
    const afterFallBack = bucketKey("2025-11-02T08:30:00Z", "day", TZ);
    expect(beforeFallBack).toBe("2025-11-02T00:00:00");
    expect(afterFallBack).toBe("2025-11-02T00:00:00");
    expect(beforeFallBack).toBe(afterFallBack);
  });

  it("DST start (Mar 9 2025): instants on both sides of the spring-forward bucket to the same day", () => {
    const before = bucketKey("2025-03-09T08:30:00Z", "day", TZ);
    const after = bucketKey("2025-03-09T10:30:00Z", "day", TZ);
    expect(before).toBe("2025-03-09T00:00:00");
    expect(after).toBe("2025-03-09T00:00:00");
  });

  it("UTC midnight is the prior local day in Denver", () => {
    expect(bucketKey("2026-04-25T00:00:00Z", "day", TZ)).toBe(
      "2026-04-24T00:00:00",
    );
  });
});

describe("bucketKey hour", () => {
  it("returns a Denver wall-clock hour boundary", () => {
    expect(bucketKey("2026-04-25T13:42:17.123Z", "hour", TZ)).toBe(
      "2026-04-25T07:00:00",
    );
  });

  it("DST end: collapses 1:30 MDT and 1:30 MST to the same wall-clock hour string", () => {
    expect(bucketKey("2025-11-02T07:30:00Z", "hour", TZ)).toBe(
      "2025-11-02T01:00:00",
    );
    expect(bucketKey("2025-11-02T08:30:00Z", "hour", TZ)).toBe(
      "2025-11-02T01:00:00",
    );
  });
});

describe("enumerateBuckets", () => {
  it("includes every local day key touched by a short UTC window (crosses Denver midnight)", () => {
    const TZ = "America/Denver";
    const from = "2026-04-26T05:00:00.000Z";
    const to = "2026-04-26T07:00:00.000Z";
    const keys = enumerateBuckets(from, to, "day", TZ);
    const earlyInRange = bucketKey("2026-04-26T05:30:00.000Z", "day", TZ);
    const lateInRange = bucketKey("2026-04-26T06:30:00.000Z", "day", TZ);
    expect(earlyInRange).not.toBe(lateInRange);
    expect(keys).toContain(earlyInRange);
    expect(keys).toContain(lateInRange);
  });
});

describe("bucketKey UTC", () => {
  it("matches the trailing-Z floor when appTz is UTC", () => {
    expect(bucketKey("2026-04-25T13:42:17.123Z", "day", "UTC")).toBe(
      "2026-04-25T00:00:00",
    );
    expect(bucketKey("2026-04-25T13:42:17.123Z", "hour", "UTC")).toBe(
      "2026-04-25T13:00:00",
    );
  });
});
