import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const recentEvents = vi.fn();
const callAuditsBatch = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    recentEvents: (...args: unknown[]) => recentEvents(...args),
    callAuditsBatch: (...args: unknown[]) => callAuditsBatch(...args),
    putCallAudit: vi.fn(),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("./PlainInfoTooltip.js", () => ({
  PlainInfoTooltip: ({ label }: { label: string }) => <span data-testid="plain-info-tooltip">{label}</span>,
}));

vi.mock("./CallAuditSummaryHeader.js", () => ({
  CallAuditSummaryHeader: () => <div data-testid="audit-summary-header" />,
}));

vi.mock("./CallAuditDrawer.js", () => ({
  CallAuditDrawer: () => <div data-testid="call-audit-drawer" />,
}));

import { LiveFeed } from "./LiveFeed.js";

describe("LiveFeed", () => {
  beforeEach(() => {
    recentEvents.mockReset();
    recentEvents.mockResolvedValue({ rows: [], hasMore: false });
    callAuditsBatch.mockReset();
    callAuditsBatch.mockResolvedValue({ audits: {} });
  });

  it("live tab: first fetch omits historical range params", async () => {
    render(<LiveFeed />);
    await waitFor(() => expect(recentEvents).toHaveBeenCalled());
    const first = recentEvents.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(first).toMatchObject({ limit: 30 });
    expect(first.fromOccurredAt).toBeUndefined();
    expect(first.toOccurredAt).toBeUndefined();
  });

  it("historical preset sends occurred_at range to the API", async () => {
    const user = userEvent.setup();
    render(<LiveFeed />);
    await waitFor(() => expect(recentEvents).toHaveBeenCalled());

    await user.click(screen.getByRole("tab", { name: "Historical" }));
    await user.click(screen.getByRole("button", { name: "7 days" }));

    await waitFor(() => {
      const hit = recentEvents.mock.calls.some((c) => {
        const p = c[0];
        return (
          typeof p === "object" &&
          p != null &&
          "fromOccurredAt" in p &&
          "toOccurredAt" in p &&
          typeof (p as { fromOccurredAt: unknown }).fromOccurredAt === "string" &&
          typeof (p as { toOccurredAt: unknown }).toOccurredAt === "string"
        );
      });
      expect(hit).toBe(true);
    });
  });

  it("opens audit drawer when Audit is clicked for a row with a call id", async () => {
    const user = userEvent.setup();
    recentEvents.mockResolvedValue({
      rows: [
        {
          id: 1,
          tag: "ISA-VIEWED",
          fub_person_id: 100,
          isa_user_id: 1,
          occurred_at: "2026-05-10T12:00:00.000Z",
          isa_name: "Alex",
          lead_phone: "555",
          lead_email: null,
          lead_source: null,
          lead_url: null,
          last_outbound_fub_call_id: 42,
          last_outbound_called_at: "2026-05-10T11:00:00.000Z",
          last_outbound_duration_seconds: 120,
          last_outbound_recording_url: null,
          last_outbound_transcript: null,
        },
      ],
      hasMore: false,
    });
    render(<LiveFeed />);
    await waitFor(() => expect(recentEvents).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Audit" }));
    expect(screen.getByTestId("call-audit-drawer")).toBeInTheDocument();
  });
});
