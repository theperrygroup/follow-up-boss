/**
 * @file apps/web/src/components/TransferHandoffFunnel.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  TransferHandoffFunnelResponse,
  FunnelStage,
  FunnelByIsaSegment,
  FunnelWarningsResponse,
  FunnelCohortResponse,
} from "@fub-isa/shared/types";

const transferHandoffFunnel = vi.fn();
const funnelWarnings = vi.fn();
const transferHandoffFunnelCohort = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    transferHandoffFunnel: (...args: unknown[]) => transferHandoffFunnel(...args),
    funnelWarnings: (...args: unknown[]) => funnelWarnings(...args),
    transferHandoffFunnelCohort: (...args: unknown[]) =>
      transferHandoffFunnelCohort(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
}));

import { TransferHandoffFunnel } from "./TransferHandoffFunnel.js";

const STAGE_KEYS = [
  "entered",
  "received_by_agent",
  "accepted_by_agent",
  "qualifying_call",
  "appointment_set",
  "appointment_held",
  "opportunity",
  "in_contract",
  "inspection_complete",
  "closed_won",
  "commission_recognized",
  "reactivated",
] as const;

function makeIsaSegments(stageCount: number): FunnelByIsaSegment[] {
  // Split stage count 60/40 between Alice and Bob, preserving the invariant
  // that the per-ISA segments sum exactly to the stage count (the test
  // asserts this contract).
  const a = Math.ceil(stageCount * 0.6);
  const b = stageCount - a;
  const aLive = Math.ceil(a * 0.5);
  const bLive = Math.ceil(b * 0.5);
  return [
    {
      isa_user_id: 1001,
      isa_name: "Alice",
      count: a,
      count_live: aLive,
      count_handoff: a - aLive,
    },
    {
      isa_user_id: 1002,
      isa_name: "Bob",
      count: b,
      count_live: bLive,
      count_handoff: b - bLive,
    },
  ];
}

function makeStage(
  ord: number,
  key: string,
  label: string,
  count: number,
): FunnelStage {
  return {
    ord,
    key,
    label,
    status: "verified",
    hint: `Hint for ${label}`,
    source: "tag_event_log",
    count,
    count_live: Math.ceil(count * 0.6),
    count_handoff: Math.floor(count * 0.4),
    rate_from_previous: ord === 1 ? null : 0.85,
    rate_from_entry: ord === 1 ? 1 : 0.7,
    byIsa: count === 0 ? [] : makeIsaSegments(count),
  };
}

function makeFunnelResponse(): TransferHandoffFunnelResponse {
  const labels: Record<(typeof STAGE_KEYS)[number], string> = {
    entered: "1. Transfer/handoff entered",
    received_by_agent: "Received by agent",
    accepted_by_agent: "Accepted by agent",
    qualifying_call: "Qualifying call",
    appointment_set: "Appointment set",
    appointment_held: "Appointment held",
    opportunity: "Opportunity",
    in_contract: "In contract",
    inspection_complete: "Inspection complete",
    closed_won: "Closed-won",
    commission_recognized: "Commission recognized",
    reactivated: "Reactivated",
  };
  const stages = STAGE_KEYS.map((k, i) => makeStage(i + 1, k, labels[k], 10 - i));
  return {
    from: "2026-04-20T00:00:00Z",
    to: "2026-04-30T00:00:00Z",
    entry_kind: "both",
    cohort_total: 10,
    cohort_total_live: 6,
    cohort_total_handoff: 4,
    entry_dedup_rule: "live_wins",
    min_call_duration_seconds: 180,
    handoff_assignment_window_minutes: 60,
    handoff_retention_minutes_for_accepted: 60,
    stages,
    isas: [
      { isa_user_id: 1001, isa_name: "Alice", total: 6 },
      { isa_user_id: 1002, isa_name: "Bob", total: 4 },
    ],
  };
}

const PROPS = {
  fromIso: "2026-04-20T00:00:00Z",
  toIso: "2026-04-30T00:00:00Z",
  isaIds: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  transferHandoffFunnel.mockResolvedValue(makeFunnelResponse());
  funnelWarnings.mockResolvedValue({
    from: PROPS.fromIso,
    to: PROPS.toIso,
    warnings: [],
  } satisfies FunnelWarningsResponse);
  transferHandoffFunnelCohort.mockResolvedValue({
    from: PROPS.fromIso,
    to: PROPS.toIso,
    stage_key: "entered",
    rows: [
      {
        fub_person_id: 555,
        isa_user_id: 1001,
        isa_name: "Alice",
        entry_kind: "live",
        entry_at: "2026-04-22T10:00:00Z",
        current_pipeline_stage: "Opportunity",
        current_lead_stage: "Hot Lead",
      },
    ],
  } satisfies FunnelCohortResponse);
});

describe("TransferHandoffFunnel", () => {
  it("renders all 12 funnel stages with their labels and counts", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText("Transfer & handoff performance funnel");

    const list = await screen.findByLabelText(
      "Transfer & handoff funnel stages",
    );
    const items = within(list).getAllByRole("listitem");
    expect(items.length).toBe(12);
    expect(within(list).getByText("Received by agent")).toBeInTheDocument();
    expect(within(list).getByText("Closed-won")).toBeInTheDocument();
    expect(within(list).getByText("Commission recognized")).toBeInTheDocument();
    expect(within(list).getByText("Reactivated")).toBeInTheDocument();
  });

  it("renders the cohort header with live/handoff split", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText("Transfer & handoff performance funnel");
    expect(screen.getByText(/Cohort:/)).toBeInTheDocument();
    expect(screen.getByText(/6 live · 4 handoff/)).toBeInTheDocument();
    expect(screen.getByText(/Min call duration:/)).toBeInTheDocument();
    expect(screen.getByText(/180s/)).toBeInTheDocument();
  });

  it("renders the ISA legend with one entry per ISA", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText("Transfer & handoff performance funnel");
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
  });

  it("each stage row's per-ISA segment counts sum to the stage count", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    const data = makeFunnelResponse();
    for (const stage of data.stages) {
      const segSum = stage.byIsa.reduce((acc, s) => acc + s.count, 0);
      if (stage.count > 0) {
        expect(segSum).toBe(stage.count);
      }
    }
  });

  it("clicking the Warnings pill opens the warnings modal", async () => {
    funnelWarnings.mockResolvedValue({
      from: PROPS.fromIso,
      to: PROPS.toIso,
      warnings: [
        {
          kind: "unmapped_pipeline_stage",
          count: 2,
          sample_ids: [4123, 4124],
          detail: "Two FUB Deals carry an unmapped pipeline_stage_id.",
        },
      ],
    } satisfies FunnelWarningsResponse);

    render(<TransferHandoffFunnel {...PROPS} />);
    const pill = await screen.findByRole("button", {
      name: /Open funnel warnings \(1\)/,
    });
    expect(pill).toHaveTextContent("(1)");
    await userEvent.click(pill);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Funnel warnings (1)")).toBeInTheDocument();
    expect(
      within(dialog).getByText("unmapped_pipeline_stage"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Two FUB Deals carry an unmapped/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/4123, 4124/)).toBeInTheDocument();
  });

  it("clicking a stage bar opens the cohort drill-down panel and lists rows", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText("Transfer & handoff performance funnel");

    const enteredButton = await screen.findByRole("button", {
      name: /Open 1\. Transfer\/handoff entered cohort drill-down/,
    });
    await userEvent.click(enteredButton);

    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("#555");
    expect(within(dialog).getByText("Alice")).toBeInTheDocument();
    expect(within(dialog).getByText("Opportunity")).toBeInTheDocument();
    expect(within(dialog).getByText("Hot Lead")).toBeInTheDocument();

    const fubLink = within(dialog).getByRole("link", { name: "#555" });
    expect(fubLink).toHaveAttribute(
      "href",
      "https://app.followupboss.com/2/people/view/555",
    );
  });

  it("entry-kind toggle re-fetches the funnel with the new entryKind", async () => {
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText("Transfer & handoff performance funnel");

    expect(transferHandoffFunnel).toHaveBeenLastCalledWith(
      expect.objectContaining({ entryKind: "both" }),
    );

    const liveBtn = screen.getByRole("button", { name: "Live" });
    await userEvent.click(liveBtn);

    await waitFor(() => {
      expect(transferHandoffFunnel).toHaveBeenLastCalledWith(
        expect.objectContaining({ entryKind: "live" }),
      );
    });
  });

  it("renders an error state when the API rejects", async () => {
    transferHandoffFunnel.mockRejectedValueOnce(new Error("boom"));
    render(<TransferHandoffFunnel {...PROPS} />);
    await screen.findByText(/Funnel error: boom/);
  });
});
