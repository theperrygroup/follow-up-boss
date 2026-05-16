/**
 * @file apps/web/src/components/HourlyHeatmap.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { HourlyHeatmapResponse } from "@fub-isa/shared/types";

const hourlyHeatmap = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    hourlyHeatmap: (...args: unknown[]) => hourlyHeatmap(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { HourlyHeatmap } from "./HourlyHeatmap.js";

function makeCells(countForHour8: number): HourlyHeatmapResponse["rows"][0]["cells"] {
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: hour === 8 ? countForHour8 : 0,
    trend_slope: null,
    trend_direction: null,
  }));
}

function makeHeatmapResponse(): HourlyHeatmapResponse {
  return {
    from: "2026-05-01T00:00:00.000Z",
    to: "2026-05-02T00:00:00.000Z",
    metric: "successful",
    hour_totals: Array.from({ length: 24 }, () => 0),
    settings: { minDailyTransfers: 3, targetDailyTransfers: 5 },
    rows: [
      {
        isa_user_id: 1,
        isa_name: "Heat ISA",
        total: 1,
        cells: makeCells(1),
      },
    ],
  };
}

describe("HourlyHeatmap", () => {
  beforeEach(() => {
    hourlyHeatmap.mockReset();
  });

  it("renders explicit 0 for zero-count visible-hour cells", async () => {
    hourlyHeatmap.mockResolvedValue(makeHeatmapResponse());

    render(
      <HourlyHeatmap
        fromIso="2026-05-01T00:00:00.000Z"
        toIso="2026-05-02T00:00:00.000Z"
        isaIds={[]}
      />,
    );

    await waitFor(() => {
      expect(hourlyHeatmap).toHaveBeenCalled();
    });

    const table = await screen.findByRole("table");
    const tbody = within(table).getAllByRole("rowgroup")[1]!;
    expect(within(tbody).getAllByText("0").length).toBeGreaterThan(0);
    expect(within(tbody).getAllByText("1").length).toBeGreaterThanOrEqual(1);
  });
});
