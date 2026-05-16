/**
 * @file apps/api/test/time.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (time.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  clampRange,
  isoFloor,
  isoFromMsAgo,
  isoPlusMinutes,
} from "../src/lib/time.js";

describe("isoPlusMinutes", () => {
  it("adds minutes to a base date", () => {
    const base = new Date("2026-04-25T00:00:00Z");
    expect(isoPlusMinutes(15, base)).toBe("2026-04-25T00:15:00.000Z");
    expect(isoPlusMinutes(0, base)).toBe("2026-04-25T00:00:00.000Z");
    expect(isoPlusMinutes(-30, base)).toBe("2026-04-24T23:30:00.000Z");
  });
});

describe("isoFromMsAgo", () => {
  it("returns a value strictly in the past", () => {
    const before = Date.now();
    const v = isoFromMsAgo(60_000);
    const t = new Date(v).getTime();
    expect(t).toBeLessThanOrEqual(before - 60_000 + 5);
    expect(t).toBeGreaterThanOrEqual(before - 60_000 - 5_000);
  });
});

describe("isoFloor", () => {
  it("floors to UTC hour", () => {
    expect(isoFloor("2026-04-25T13:42:17.123Z", "hour")).toBe(
      "2026-04-25T13:00:00.000Z",
    );
  });
  it("floors to UTC day", () => {
    expect(isoFloor("2026-04-25T13:42:17.123Z", "day")).toBe(
      "2026-04-25T00:00:00.000Z",
    );
  });
});

describe("clampRange", () => {
  it("returns supplied from/to as ISO when both are valid", () => {
    const r = clampRange("2026-04-24T00:00:00Z", "2026-04-25T00:00:00Z");
    expect(r.from).toBe("2026-04-24T00:00:00.000Z");
    expect(r.to).toBe("2026-04-25T00:00:00.000Z");
  });

  it("defaults `from` to defaultDays before `to` when only `to` provided", () => {
    const r = clampRange(undefined, "2026-04-25T00:00:00Z", 7);
    expect(r.to).toBe("2026-04-25T00:00:00.000Z");
    expect(r.from).toBe("2026-04-18T00:00:00.000Z");
  });

  it("defaults `to` to now when only `from` provided", () => {
    const before = Date.now();
    const r = clampRange("2026-04-24T00:00:00Z", undefined);
    const after = Date.now();
    const toMs = new Date(r.to).getTime();
    expect(toMs).toBeGreaterThanOrEqual(before);
    expect(toMs).toBeLessThanOrEqual(after + 50);
    expect(r.from).toBe("2026-04-24T00:00:00.000Z");
  });

  it("throws when from > to", () => {
    expect(() =>
      clampRange("2026-04-25T00:00:00Z", "2026-04-24T00:00:00Z"),
    ).toThrow(/`from` must be earlier/);
  });

  it("allows from === to (zero-length range, not an error)", () => {
    const r = clampRange("2026-04-25T00:00:00Z", "2026-04-25T00:00:00Z");
    expect(r.from).toBe(r.to);
  });
});
