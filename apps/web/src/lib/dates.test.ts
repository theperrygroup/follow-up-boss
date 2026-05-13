import { describe, expect, it } from "vitest";
import { inputValueToIso, localToInputValue } from "./dates.js";

describe("inputValueToIso", () => {
  it("round-trips localToInputValue for arbitrary local instants", () => {
    const samples = [
      new Date(2024, 5, 15, 14, 0, 0, 0),
      new Date(2024, 0, 1, 0, 0, 0, 0),
      new Date(2024, 11, 31, 23, 59, 0, 0),
    ];
    for (const t of samples) {
      const input = localToInputValue(t);
      expect(new Date(inputValueToIso(input)).getTime()).toBe(t.getTime());
    }
  });

  it("accepts optional seconds segment", () => {
    const t = new Date(2024, 2, 10, 9, 8, 7, 0);
    const iso = inputValueToIso("2024-03-10T09:08:07");
    expect(new Date(iso).getTime()).toBe(t.getTime());
  });

  it("rejects malformed values", () => {
    expect(() => inputValueToIso("")).toThrow(RangeError);
    expect(() => inputValueToIso("not-a-date")).toThrow(RangeError);
  });
});
