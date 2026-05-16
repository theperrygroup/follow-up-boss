/**
 * @file apps/api/test/isa-attribution.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (isa-attribution.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { creditIsaUserIdForTag } from "../src/lib/isa-attribution.js";

describe("creditIsaUserIdForTag", () => {
  const added = ["ISA_TRANSFER_SUCCESSFUL"] as const;

  it("prefers previous assignee when tag is newly added", () => {
    expect(
      creditIsaUserIdForTag("ISA_TRANSFER_SUCCESSFUL", added, 500, 600),
    ).toBe(500);
  });

  it("falls back to current assignee when no prior assignee stored", () => {
    expect(
      creditIsaUserIdForTag("ISA_TRANSFER_SUCCESSFUL", added, null, 600),
    ).toBe(600);
  });

  it("uses current assignee for snapshot-only rows (tag not in added set)", () => {
    expect(creditIsaUserIdForTag("ISA-WORKING", added, 500, 600)).toBe(600);
  });
});
