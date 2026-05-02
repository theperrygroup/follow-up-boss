import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TrendSparkline } from "./TrendSparkline.js";

describe("TrendSparkline", () => {
  it("exposes numeric summary for screen readers", () => {
    render(
      <TrendSparkline
        values={[1, 2, null, 4]}
        direction="up"
        width={48}
        height={20}
      />,
    );
    expect(screen.getByText(/Sparkline: 3 points, min 1\.00, max 4\.00/)).toBeInTheDocument();
  });
});
