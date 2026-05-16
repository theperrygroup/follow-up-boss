/**
 * @file apps/web/src/components/IsaPipelineSnapshot.test.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { IsaPipelineSnapshotResponse } from "@fub-isa/shared/types";
import { ISA_TAGS } from "@fub-isa/shared/tags";

const isaPipelineSnapshot = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    isaPipelineSnapshot: (...args: unknown[]) => isaPipelineSnapshot(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { IsaPipelineSnapshot } from "./IsaPipelineSnapshot.js";

const TEAM_KEY = "hephaestus_isa_pipeline_team_collapsed";
const ASSIGNEE_KEY = "hephaestus_isa_pipeline_assignee_collapsed";

function emptyCounts(): IsaPipelineSnapshotResponse["totals"]["counts_by_tag"] {
  const o = {} as IsaPipelineSnapshotResponse["totals"]["counts_by_tag"];
  for (const t of ISA_TAGS) o[t] = 0;
  return o;
}

function makeSnapshot(
  overrides?: Partial<IsaPipelineSnapshotResponse>,
): IsaPipelineSnapshotResponse {
  const counts = emptyCounts();
  counts["ISA-WORKING"] = 2;
  counts["ISA-VIEWED"] = 1;
  return {
    source: "d1_leads",
    generated_at: "2026-05-04T12:00:00.000Z",
    tag_order: [...ISA_TAGS],
    totals: {
      counts_by_tag: { ...counts },
      total_distinct_isa_leads: 2,
    },
    rows: [
      {
        assigned_user_id: 99,
        assignee_name: "Agent Test",
        counts_by_tag: { ...counts },
        total_distinct_isa_leads: 2,
      },
    ],
    ...overrides,
  };
}

describe("IsaPipelineSnapshot", () => {
  beforeEach(() => {
    isaPipelineSnapshot.mockReset();
    sessionStorage.removeItem(TEAM_KEY);
    sessionStorage.removeItem(ASSIGNEE_KEY);
  });

  afterEach(() => {
    sessionStorage.removeItem(TEAM_KEY);
    sessionStorage.removeItem(ASSIGNEE_KEY);
  });

  it("expanded: renders team totals and assignee table after load", async () => {
    isaPipelineSnapshot.mockResolvedValue(makeSnapshot());

    render(<IsaPipelineSnapshot isaIds={[]} />);

    await waitFor(() => {
      expect(isaPipelineSnapshot).toHaveBeenCalledWith({ isaIds: undefined });
    });

    await waitFor(() => {
      expect(screen.getByText("ISA pipeline — team tag totals")).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText("Distinct leads")).toBeInTheDocument();
      expect(screen.getByText("Agent Test")).toBeInTheDocument();
      expect(screen.getByText("TOTAL (sum across assignees)")).toBeInTheDocument();
    });
  });

  it("collapsed team section shows distinct hint when session starts collapsed", async () => {
    sessionStorage.setItem(TEAM_KEY, "1");
    isaPipelineSnapshot.mockResolvedValue(makeSnapshot());

    render(<IsaPipelineSnapshot isaIds={[]} />);

    await waitFor(() => {
      expect(screen.getByText(/2 distinct leads with any ISA tag/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Click header to expand tag grid/)).toBeInTheDocument();
  });

  it("passes isaIds to the API when dashboard chips are selected", async () => {
    isaPipelineSnapshot.mockResolvedValue(makeSnapshot());

    render(<IsaPipelineSnapshot isaIds={[7, 12]} />);

    await waitFor(() => {
      expect(isaPipelineSnapshot).toHaveBeenCalledWith({ isaIds: [7, 12] });
    });
  });
});
