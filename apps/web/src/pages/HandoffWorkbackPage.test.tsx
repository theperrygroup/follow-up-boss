/**
 * @file apps/web/src/pages/HandoffWorkbackPage.test.tsx
 * @purpose Vitest — Handoff Workback page contract + diagnostics (Hephaestus ISA dashboard).
 * @connections HandoffWorkbackPage.tsx, api.ts, @fub-isa/shared/types
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { HandoffAgentWorkbackResponse, IsaRow } from "@fub-isa/shared/types";

vi.mock("../lib/api.js", () => ({
  api: {
    isas: vi.fn(),
    handoffAgentWorkback: vi.fn(),
  },
}));

import { api } from "../lib/api.js";
import { HandoffWorkbackPage } from "./HandoffWorkbackPage.js";

const MOCK_ISA: IsaRow = {
  fub_user_id: 100,
  name: "Alice",
  email: null,
  active: 1,
  departed_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
};

function makeV3Workback(): HandoffAgentWorkbackResponse {
  return {
    schema_version: 3,
    scoring_model_version: "test",
    scoring_weights: { outbound_call_agent: 1 },
    activity_window_days: 14,
    from: "2026-04-20T00:00:00.000Z",
    to: "2026-04-27T00:00:00.000Z",
    entry_kind: "both",
    cohort_total: 2,
    cohort_rule: "test_rule",
    entry_dedup_rule: "live_wins",
    min_call_duration_seconds: 60,
    median_seconds_to_first_outbound: 3600,
    median_seconds_to_first_outbound_in_activity_window: 1800,
    p90_seconds_to_first_outbound: 7200,
    with_outbound_within_24h: 1,
    with_outbound_within_168h: 2,
    with_non_isa_outbound_within_168h: 0,
    with_qualifying_call_within_168h: 1,
    with_stage_move_within_168h: 0,
    no_outbound_touch_168h: 0,
    touch_latency_histogram: [
      { label: "≤1h", count: 1 },
      { label: "1h–4h", count: 0 },
      { label: "4h–24h", count: 1 },
      { label: "1d–3d", count: 0 },
      { label: "3d–7d", count: 0 },
      { label: ">7d", count: 0 },
    ],
    by_isa: [
      {
        isa_user_id: 100,
        isa_name: "Alice",
        cohort: 2,
        touched_168h: 2,
        median_sec_to_first_outbound: 3600,
      },
    ],
    by_agent: [
      {
        isa_user_id: 200,
        isa_name: "Agent Z",
        cohort: 8,
        touched_168h: 8,
        median_sec_to_first_outbound: 3600,
        attribution_tier_primary: "confirmed",
        outbound_calls_after_entry: 4,
        outbound_call_seconds_after_entry: 400,
        sms_outbound_after_entry: 1,
        email_outbound_after_entry: 0,
        engagement_score_sum: 80,
        engagement_score_mean: 40,
        outcome_success: 0,
        outcome_in_flight: 2,
        outcome_fallout_no_agent: 0,
        outcome_fallout_stalled: 0,
        median_sec_to_qualifying: null,
        median_sec_to_appointment: null,
      },
    ],
    total_outbound_calls_activity_window: 4,
    total_outbound_call_seconds_activity_window: 400,
    total_sms_activity_window: 1,
    total_email_activity_window: 0,
    cohort_success: 0,
    cohort_in_flight: 2,
    cohort_fallout_no_agent: 0,
    cohort_fallout_stalled: 0,
    mean_engagement_score: 40,
    median_hours_to_first_outbound: 1,
    median_hours_to_qualifying: null,
    median_hours_to_appointment: null,
    workback_diagnostics: {
      receiving_tier_cohort: {
        confirmed: 2,
        snapshot: 0,
        inferred: 0,
        unresolved: 0,
      },
      funnel_stage2_received_count: 2,
      percentile_interpolation: "linear_inclusive",
    },
  };
}

describe("HandoffWorkbackPage", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    vi.mocked(api.isas).mockResolvedValue({
      rows: [MOCK_ISA],
    });
    vi.mocked(api.handoffAgentWorkback).mockResolvedValue(makeV3Workback());
  });

  it("renders schema v3 diagnostics and activity-window median label", async () => {
    render(
      <MemoryRouter>
        <HandoffWorkbackPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Workback diagnostics/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Median 1st outbound \(14d window\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Funnel stage 2 \(received\)/i).length).toBeGreaterThanOrEqual(1);
  });

  it("renders agent routing insights charts when schema v2+", async () => {
    render(
      <MemoryRouter>
        <HandoffWorkbackPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Agent routing insights/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Volume vs quality/i)).toBeInTheDocument();
    expect(screen.getByText(/Outcome mix \(100%\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/this transfer\/handoff cohort only/i),
    ).toBeInTheDocument();
  });

  it("surfaces ISA roster load errors without blocking workback", async () => {
    vi.mocked(api.isas).mockRejectedValue(new Error("network down"));
    render(
      <MemoryRouter>
        <HandoffWorkbackPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText(/ISA roster:/i)).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Workback diagnostics/i }),
      ).toBeInTheDocument();
    });
  });
});
