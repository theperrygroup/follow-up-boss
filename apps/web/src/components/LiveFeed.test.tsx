/**
 * @file apps/web/src/components/LiveFeed.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const recentEvents = vi.fn();
const callAuditsBatch = vi.fn();
const isas = vi.fn();
const isaCoachingSummaries = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    recentEvents: (...args: unknown[]) => recentEvents(...args),
    callAuditsBatch: (...args: unknown[]) => callAuditsBatch(...args),
    isas: (...args: unknown[]) => isas(...args),
    isaCoachingSummaries: (...args: unknown[]) => isaCoachingSummaries(...args),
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

function mkRecentRow(id: number, occurredAt: string) {
  return {
    id,
    tag: "ISA-VIEWED",
    fub_person_id: 10_000 + id,
    isa_user_id: 1,
    occurred_at: occurredAt,
    isa_name: "Alex",
    lead_phone: "555",
    lead_email: null,
    lead_source: null,
    lead_url: null,
    last_outbound_fub_call_id: null,
    last_outbound_called_at: null,
    last_outbound_duration_seconds: null,
    last_outbound_recording_url: null,
    last_outbound_transcript: null,
  };
}

describe("LiveFeed", () => {
  beforeEach(() => {
    recentEvents.mockReset();
    recentEvents.mockResolvedValue({ rows: [], hasMore: false });
    callAuditsBatch.mockReset();
    callAuditsBatch.mockResolvedValue({ audits: {}, isaSuspiciousRollups: {} });
    isas.mockReset();
    isas.mockResolvedValue({ rows: [] });
    isaCoachingSummaries.mockReset();
    isaCoachingSummaries.mockResolvedValue({ rows: [] });
  });

  it(
    "fetches ISA coaching summaries for default QA lookback",
    async () => {
      render(<LiveFeed />);
      await waitFor(() => expect(isaCoachingSummaries).toHaveBeenCalledWith({ lookbackDays: 30 }), {
        timeout: 15_000,
      });
    },
    15_000,
  );

  it(
    "live tab: first fetch omits historical range params",
    async () => {
      render(<LiveFeed />);
      await waitFor(() => expect(recentEvents).toHaveBeenCalled());
      const recentArgs = recentEvents.mock.calls.map((c) => c[0] as Record<string, unknown>);
      const firstLive = recentArgs.find(
        (p) => typeof p.limit === "number" && p.fromOccurredAt === undefined && p.toOccurredAt === undefined,
      );
      expect(firstLive).toBeDefined();
      expect(firstLive).toMatchObject({ limit: 30 });
    },
    15_000,
  );

  it(
    "historical preset sends occurred_at range to the API",
    async () => {
      const user = userEvent.setup();
      render(<LiveFeed />);
      await waitFor(() => expect(recentEvents).toHaveBeenCalled());

      await user.click(screen.getByRole("tab", { name: "Historical" }));
      const sevenDays = await screen.findByRole("button", { name: "7 days" });
      await user.click(sevenDays);

      await waitFor(
        () => {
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
        },
        { timeout: 15_000 },
      );
    },
    20_000,
  );

  it(
    "opens audit drawer when Audit is clicked for a row with a call id",
    async () => {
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
      await waitFor(() => expect(recentEvents).toHaveBeenCalled(), { timeout: 15_000 });
      const auditBtn = await screen.findByRole("button", { name: "Audit" }, { timeout: 15_000 });
      await user.click(auditBtn);
      expect(screen.getByTestId("call-audit-drawer")).toBeInTheDocument();
    },
    20_000,
  );

  it(
    "live tab: chains pagination when sentinel stays intersecting (IO re-observe)",
    async () => {
      const OriginalIO = globalThis.IntersectionObserver;
      globalThis.IntersectionObserver = class MockIO {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        readonly root = null;
        readonly rootMargin = "";
        readonly thresholds = [0];
        readonly scrollMargin = "";
        disconnect(): void {}
        observe(target: Element): void {
          queueMicrotask(() => {
            this.cb(
              [
                {
                  target,
                  isIntersecting: true,
                  intersectionRatio: 1,
                  boundingClientRect: new DOMRect(),
                  intersectionRect: new DOMRect(),
                  rootBounds: null,
                  time: performance.now(),
                },
              ],
              this as unknown as IntersectionObserver,
            );
          });
        }
        unobserve(): void {}
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      } as unknown as typeof IntersectionObserver;

      let n = 0;
      recentEvents.mockImplementation(async () => {
        n += 1;
        if (n === 1) {
          return {
            rows: [
              mkRecentRow(10, "2026-05-10T14:00:00.000Z"),
              mkRecentRow(9, "2026-05-10T13:00:00.000Z"),
            ],
            hasMore: true,
          };
        }
        if (n === 2) {
          return {
            rows: [mkRecentRow(8, "2026-05-10T12:00:00.000Z")],
            hasMore: true,
          };
        }
        if (n === 3) {
          return {
            rows: [mkRecentRow(7, "2026-05-10T11:00:00.000Z")],
            hasMore: false,
          };
        }
        return { rows: [], hasMore: false };
      });

      try {
        render(<LiveFeed />);
        await waitFor(() => expect(recentEvents).toHaveBeenCalledTimes(3), { timeout: 15_000 });

        const second = recentEvents.mock.calls[1]?.[0] as Record<string, unknown>;
        const third = recentEvents.mock.calls[2]?.[0] as Record<string, unknown>;
        expect(second).toMatchObject({ beforeId: 9, beforeOccurredAt: "2026-05-10T13:00:00.000Z" });
        expect(third).toMatchObject({ beforeId: 8, beforeOccurredAt: "2026-05-10T12:00:00.000Z" });
      } finally {
        globalThis.IntersectionObserver = OriginalIO;
      }
    },
    20_000,
  );

  it(
    "ISA chip filter refetches with isaUserIds and updates URL",
    async () => {
      const user = userEvent.setup();
      isas.mockResolvedValue({
        rows: [
          {
            fub_user_id: 428,
            name: "Roland Mapalad",
            email: null,
            active: 1,
            departed_at: null,
            created_at: "2026-01-01T00:00:00Z",
          },
          {
            fub_user_id: 335,
            name: "Other ISA",
            email: null,
            active: 1,
            departed_at: null,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
      });

      render(<LiveFeed />);
      await waitFor(() => expect(isas).toHaveBeenCalled(), { timeout: 15_000 });

      const rolandChip = await screen.findByRole(
        "button",
        { name: "Roland Mapalad" },
        { timeout: 15_000 },
      );
      await user.click(rolandChip);

      await waitFor(
        () => {
          const hit = recentEvents.mock.calls.some((c) => {
            const p = c[0] as { isaUserIds?: number[] };
            return Array.isArray(p.isaUserIds) && p.isaUserIds.includes(428);
          });
          expect(hit).toBe(true);
          expect(window.location.search).toContain("isa=428");
        },
        { timeout: 15_000 },
      );
    },
    20_000,
  );
});
