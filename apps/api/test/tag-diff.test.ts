import { describe, expect, it } from "vitest";
import { diffNewIsaTags } from "../src/lib/tag-diff.js";

describe("diffNewIsaTags", () => {
  it("returns ISA tags newly added vs previous state", () => {
    const previous = ["ISA-Viewed"];
    const current = ["ISA-Viewed", "ISA_TRANSFER_SUCCESSFUL"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
    ]);
  });

  it("ignores non-ISA tags entirely", () => {
    const previous: string[] = [];
    const current = ["Hot Lead", "ISA-Working", "Buyer", "ISA-Viewed"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA-Working",
      "ISA-Viewed",
    ]);
  });

  it("returns empty when no ISA tags were added", () => {
    const previous = ["ISA_TRANSFER_SUCCESSFUL", "ISA-Viewed"];
    const current = ["ISA_TRANSFER_SUCCESSFUL", "ISA-Viewed", "Hot Lead"];
    expect(diffNewIsaTags(current, previous)).toEqual([]);
  });

  it("handles a tag that was removed and re-added as a fresh add", () => {
    const previous = ["ISA-Working"];
    const current = ["ISA_TRANSFER_SUCCESSFUL", "ISA-Recycle"];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-Recycle",
    ]);
  });

  it("dedupes duplicate ISA tags inside `current`", () => {
    const previous: string[] = [];
    const current = [
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-Viewed",
    ];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA_TRANSFER_SUCCESSFUL",
      "ISA-Viewed",
    ]);
  });

  it("preserves order from `current`", () => {
    const previous: string[] = [];
    const current = [
      "ISA-Viewed",
      "ISA-Working",
      "ISA_TRANSFER_SUCCESSFUL",
    ];
    expect(diffNewIsaTags(current, previous)).toEqual([
      "ISA-Viewed",
      "ISA-Working",
      "ISA_TRANSFER_SUCCESSFUL",
    ]);
  });

  it("treats empty inputs as no diff", () => {
    expect(diffNewIsaTags([], [])).toEqual([]);
    expect(diffNewIsaTags([], ["ISA-Viewed"])).toEqual([]);
  });
});
