/**
 * @file apps/web/src/components/ManageIsasModal.test.tsx
 * @purpose Vitest coverage for Manage ISAs modal (departed state + activation hints).
 * @connections apps/web/src/components/ManageIsasModal.tsx, apps/web/src/lib/api.ts
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-19
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { IsaRow } from "@fub-isa/shared/types";

const isasAll = vi.fn();
const isaActivationHints = vi.fn();
const syncIsas = vi.fn();
const updateIsa = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    isasAll: (...args: unknown[]) => isasAll(...args),
    isaActivationHints: (...args: unknown[]) => isaActivationHints(...args),
    syncIsas: (...args: unknown[]) => syncIsas(...args),
    updateIsa: (...args: unknown[]) => updateIsa(...args),
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { ManageIsasModal } from "./ManageIsasModal.js";

const activeRow: IsaRow = {
  fub_user_id: 100,
  name: "Alex ISA",
  email: "alex@example.com",
  active: 1,
  departed_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

const inactiveRow: IsaRow = {
  fub_user_id: 200,
  name: "New User",
  email: null,
  active: 0,
  departed_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

describe("ManageIsasModal", () => {
  beforeEach(() => {
    isasAll.mockReset();
    isaActivationHints.mockReset();
    syncIsas.mockReset();
    updateIsa.mockReset();
    isasAll.mockResolvedValue({ rows: [activeRow, inactiveRow] });
    isaActivationHints.mockResolvedValue({
      rows: [
        {
          fub_user_id: 200,
          name: "New User",
          has_recent_calls_7d: true,
          has_recent_tag_events_7d: false,
          last_activity_at: "2026-05-19T00:00:00Z",
        },
      ],
    });
    updateIsa.mockResolvedValue({ ok: true });
    syncIsas.mockResolvedValue({ ok: true, imported: 2 });
  });

  it("shows activation hint badge on inactive user with recent activity", async () => {
    const user = userEvent.setup();
    render(<ManageIsasModal open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Alex ISA")).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "All" }));
    await waitFor(() => expect(screen.getByText("New User")).toBeInTheDocument());
    expect(
      screen.getByText(/Recent activity — activate to show on Live activity/i),
    ).toBeInTheDocument();
  });

  it("marks an active ISA as departed", async () => {
    const user = userEvent.setup();
    render(<ManageIsasModal open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Alex ISA")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Mark departed" }));

    await waitFor(() =>
      expect(updateIsa).toHaveBeenCalledWith(
        100,
        expect.objectContaining({
          active: true,
          departed_at: expect.any(String),
        }),
      ),
    );
  });

  it("restores a departed ISA", async () => {
    const departed: IsaRow = {
      ...activeRow,
      departed_at: "2026-05-01T00:00:00Z",
    };
    isasAll.mockResolvedValue({ rows: [departed] });
    isaActivationHints.mockResolvedValue({ rows: [] });

    const user = userEvent.setup();
    render(<ManageIsasModal open onClose={() => undefined} />);
    await user.click(screen.getByRole("tab", { name: "Departed" }));
    await waitFor(() => expect(screen.getByText("Alex ISA")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() =>
      expect(updateIsa).toHaveBeenCalledWith(100, { departed_at: null }),
    );
  });
});
