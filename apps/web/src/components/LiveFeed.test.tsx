import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const recentEvents = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    recentEvents: (...args: unknown[]) => recentEvents(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("./PlainInfoTooltip.js", () => ({
  PlainInfoTooltip: ({ label }: { label: string }) => <span data-testid="plain-info-tooltip">{label}</span>,
}));

import { LiveFeed } from "./LiveFeed.js";

describe("LiveFeed", () => {
  beforeEach(() => {
    recentEvents.mockReset();
    recentEvents.mockResolvedValue({ rows: [], hasMore: false });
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
});
