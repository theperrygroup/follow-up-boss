/**
 * @file apps/web/src/components/IsaCommunicationVolume.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { CommunicationVolumeResponse } from "@fub-isa/shared/types";

const communicationVolume = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    communicationVolume: (...args: unknown[]) => communicationVolume(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("./PlainInfoTooltip.js", () => ({
  PlainInfoTooltip: ({ label }: { label: string }) => <span data-testid="plain-info-tooltip">{label}</span>,
}));

import { IsaCommunicationVolume } from "./IsaCommunicationVolume.js";

const COLLAPSE_KEY = "hephaestus_comm_volume_collapsed";

function makeVolumeResponse(overrides?: Partial<CommunicationVolumeResponse>): CommunicationVolumeResponse {
  return {
    window: {
      from: "2026-05-01T06:00:00.000Z",
      toExclusive: "2026-05-02T06:00:00.000Z",
      anchorDayKey: "2026-05-01",
    },
    period: "day",
    rows: [
      {
        isa_user_id: 42,
        isa_name: "Test ISA",
        calls_made: 3,
        emails_sent: 2,
        sms_sent: 1,
      },
    ],
    targets: { calls: 25, emails: 15, sms: 20 },
    gauge_max: { calls: 25, emails: 15, sms: 20 },
    ...overrides,
  };
}

describe("IsaCommunicationVolume", () => {
  beforeEach(() => {
    communicationVolume.mockReset();
    sessionStorage.removeItem(COLLAPSE_KEY);
  });

  afterEach(() => {
    sessionStorage.removeItem(COLLAPSE_KEY);
  });

  it("passes isaIds to the API when a single ISA is selected", async () => {
    communicationVolume.mockResolvedValue(makeVolumeResponse());

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[42]} />);

    await waitFor(() => {
      expect(communicationVolume).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "2026-05-01T18:00:00.000Z",
          period: "day",
          isaIds: [42],
        }),
      );
    });
  });

  it("expanded: renders radial gauge labels after data loads", async () => {
    communicationVolume.mockResolvedValue(makeVolumeResponse());

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[]} />);

    await waitFor(() => {
      expect(communicationVolume).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByText("ISA Communication Volume")).toBeInTheDocument();
    });

    expect(screen.getByTestId("plain-info-tooltip")).toHaveTextContent(
      "About communication volume stars",
    );

    await waitFor(() => {
      expect(screen.getAllByText("Calls").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Emails").length).toBeGreaterThan(0);
      expect(screen.getAllByText("SMS").length).toBeGreaterThan(0);
    });
  });

  it("collapsed: shows team totals and expand hint without expanding", async () => {
    sessionStorage.setItem(COLLAPSE_KEY, "1");
    communicationVolume.mockResolvedValue(makeVolumeResponse());

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[]} />);

    await waitFor(() => {
      expect(screen.getByText(/Day totals/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Calls 3/)).toBeInTheDocument();
    expect(screen.getByText(/Emails 2/)).toBeInTheDocument();
    expect(screen.getByText(/SMS 1/)).toBeInTheDocument();
    expect(screen.getByText(/Click to expand for per-ISA gauges/)).toBeInTheDocument();
    expect(screen.queryAllByText("Test ISA").length).toBe(0);
  });

  it("shows Above cap when a metric exceeds gauge_max", async () => {
    communicationVolume.mockResolvedValue(
      makeVolumeResponse({
        rows: [
          {
            isa_user_id: 42,
            isa_name: "Test ISA",
            calls_made: 40,
            emails_sent: 2,
            sms_sent: 1,
          },
        ],
        gauge_max: { calls: 25, emails: 15, sms: 20 },
      }),
    );

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[]} />);

    expect(await screen.findByText(/Above cap 25/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText("40").length).toBeGreaterThanOrEqual(1);
  });

  it("collapsed: shows API error without expanding", async () => {
    sessionStorage.setItem(COLLAPSE_KEY, "1");
    communicationVolume.mockRejectedValue(new Error("stats unavailable"));

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[]} />);

    await waitFor(() => {
      expect(screen.getByText("stats unavailable")).toBeInTheDocument();
    });
    expect(screen.getByText(/Click the header to show per-ISA radial gauges/)).toBeInTheDocument();
  });

  it("shows a calls star with day-specific title when one ISA leads calls among two", async () => {
    communicationVolume.mockResolvedValue(
      makeVolumeResponse({
        rows: [
          {
            isa_user_id: 42,
            isa_name: "Leader ISA",
            calls_made: 10,
            emails_sent: 1,
            sms_sent: 1,
          },
          {
            isa_user_id: 99,
            isa_name: "Other ISA",
            calls_made: 5,
            emails_sent: 1,
            sms_sent: 1,
          },
        ],
      }),
    );

    render(<IsaCommunicationVolume toIso="2026-05-01T18:00:00.000Z" isaIds={[]} />);

    await waitFor(() => {
      expect(screen.getByText("Leader ISA")).toBeInTheDocument();
    });

    expect(
      screen.getByTitle("#1 on calls for the selected day among ISAs shown here. Ties share #1."),
    ).toBeInTheDocument();
  });
});
