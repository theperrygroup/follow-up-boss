/**
 * @file apps/web/src/components/TrendSparkline.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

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
