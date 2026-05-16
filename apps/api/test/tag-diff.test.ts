/**
 * @file apps/api/test/tag-diff.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (tag-diff.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { diffNewIsaTags } from "../src/lib/tag-diff.js";

describe("diffNewIsaTags", () => {
  it("returns ISA tags newly added vs previous state", () => {
    const previous = ["ISA-VIEWED"];
    const current = ["ISA-VIEWED", "ISA_TRANSFER_SUCCESSFUL"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
    ]);
  });

  it("ignores non-ISA tags entirely", () => {
    const previous: string[] = [];
    const current = ["Hot Lead", "ISA-Working", "Buyer", "ISA-Viewed"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA-WORKING",
      "ISA-VIEWED",
    ]);
  });

  it("returns empty when no ISA tags were added", () => {
    const previous = ["ISA_TRANSFER_SUCCESSFUL", "ISA-VIEWED"];
    const current = ["ISA_TRANSFER_SUCCESSFUL", "ISA-VIEWED", "Hot Lead"];
    expect(diffNewIsaTags(current, previous)).toEqual([]);
  });

  it("handles a tag that was removed and re-added as a fresh add", () => {
    const previous = ["ISA-WORKING"];
    const current = ["ISA_TRANSFER_SUCCESSFUL", "ISA-RECYCLE"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-RECYCLE",
    ]);
  });

  it("dedupes duplicate ISA tags inside `current`", () => {
    const previous: string[] = [];
    const current = [
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-VIEWED",
    ];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-VIEWED",
    ]);
  });

  it("preserves order from `current`", () => {
    const previous: string[] = [];
    const current = [
      "ISA-VIEWED",
      "ISA-WORKING",
      "ISA_TRANSFER_SUCCESSFUL",
    ];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA-VIEWED",
      "ISA-WORKING",
      "ISA_TRANSFER_SUCCESSFUL",
    ]);
  });

  it("treats empty inputs as no diff", () => {
    expect(diffNewIsaTags([], [])).toEqual([]);
    expect(diffNewIsaTags([], ["ISA-VIEWED"])).toEqual([]);
  });
});
