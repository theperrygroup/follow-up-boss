/**
 * @file apps/api/test/fub-person-created.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (fub-person-created.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { fubPersonCreatedUnix } from "../src/lib/fub-person-created.js";

describe("fubPersonCreatedUnix", () => {
  it("parses ISO created", () => {
    expect(
      fubPersonCreatedUnix({ created: "2026-05-01T12:00:00.000Z" }),
    ).toBe(Math.floor(Date.parse("2026-05-01T12:00:00.000Z") / 1000));
  });

  it("prefers created over createdAt when both present", () => {
    expect(
      fubPersonCreatedUnix({
        created: "2026-01-01T00:00:00.000Z",
        createdAt: "2027-01-01T00:00:00.000Z",
      }),
    ).toBe(Math.floor(Date.parse("2026-01-01T00:00:00.000Z") / 1000));
  });

  it("falls back to createdAt", () => {
    expect(
      fubPersonCreatedUnix({ createdAt: "2026-06-15T08:30:00.000Z" }),
    ).toBe(Math.floor(Date.parse("2026-06-15T08:30:00.000Z") / 1000));
  });

  it("returns null when missing or invalid", () => {
    expect(fubPersonCreatedUnix({})).toBeNull();
    expect(fubPersonCreatedUnix({ created: "" })).toBeNull();
    expect(fubPersonCreatedUnix({ created: "not-a-date" })).toBeNull();
  });
});
