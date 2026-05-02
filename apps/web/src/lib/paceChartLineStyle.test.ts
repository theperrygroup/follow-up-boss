import { describe, expect, it } from "vitest";
import { paceSmoothedStrokeDash, paceSmoothedStrokeOpacity } from "./paceChartLineStyle.js";

describe("paceChartLineStyle", () => {
  it("dashes smoothed lines only when chart is declining and not president preset", () => {
    expect(paceSmoothedStrokeDash(true, false)).toBe("4 3");
    expect(paceSmoothedStrokeDash(true, true)).toBeUndefined();
    expect(paceSmoothedStrokeDash(false, false)).toBeUndefined();
  });

  it("reduces smoothed opacity when declining", () => {
    expect(paceSmoothedStrokeOpacity(true, false)).toBeLessThan(
      paceSmoothedStrokeOpacity(false, false),
    );
    expect(paceSmoothedStrokeOpacity(false, true)).toBe(0.35);
  });
});
