/**
 * @file apps/web/src/components/AgentReceiveLeaderboard.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { AgentReceiveLeaderboardRow, TransferReconciliation } from "@fub-isa/shared/types";

vi.mock("../lib/api.js", () => ({
  api: {
    reconciliation: vi.fn(),
  },
}));

import { AgentReceiveLeaderboard } from "./AgentReceiveLeaderboard.js";

function makeRecon(): TransferReconciliation {
  return {
    from: "2026-05-01T00:00:00.000Z",
    to: "2026-05-08T00:00:00.000Z",
    isaGeneratedTotal: 10,
    agentReceivedTotal: 10,
    inFlightMonitoring: 0,
    staleUnreceived: 0,
    taggedWithoutTransferEvent: 0,
    receivedWithoutTag: 0,
    netMismatch: 0,
    handoffWithTransferEventConflicts: 0,
  };
}

function makeRow(overrides?: Partial<AgentReceiveLeaderboardRow>): AgentReceiveLeaderboardRow {
  return {
    agent_user_id: 99,
    agent_name: "Test Agent",
    transfers_received: 5,
    transfers_received_confirmed: 5,
    transfers_received_inferred: 0,
    pct_share_of_attributed: 0.996,
    primary_attribution_tier: "confirmed",
    transfers_per_day: 1,
    acceptance_rate: 0.996,
    trend_slope: null,
    trend_direction: null,
    sparkline: [1, 1, 1],
    ...overrides,
  };
}

describe("AgentReceiveLeaderboard", () => {
  it("shows Share and Acceptance with one decimal and exact hover title", () => {
    render(
      <AgentReceiveLeaderboard
        rows={[makeRow()]}
        sharedReconciliation={makeRecon()}
      />,
    );

    const pctCells = screen.getAllByTitle("99.60% (exact)");
    expect(pctCells.length).toBe(2);

    expect(screen.getAllByText("99.6%").length).toBe(2);

    const row = screen.getByRole("row", { name: /Test Agent/ });
    expect(within(row).getAllByText("99.6%").length).toBe(2);
  });

  it("shows em dash for null acceptance_rate", () => {
    render(
      <AgentReceiveLeaderboard
        rows={[makeRow({ acceptance_rate: null })]}
        sharedReconciliation={makeRecon()}
      />,
    );

    const rows = screen.getAllByRole("row");
    const dataRow = rows.find((r) => within(r).queryByText("Test Agent"));
    expect(dataRow).toBeDefined();
    expect(within(dataRow!).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });
});
