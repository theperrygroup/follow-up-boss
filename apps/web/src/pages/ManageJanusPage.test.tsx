/**
 * @file apps/web/src/pages/ManageJanusPage.test.tsx
 * @purpose Vitest coverage for Manage Janus admin page.
 * @connections apps/web/src/pages/ManageJanusPage.tsx
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JanusAgentPublic } from "@fub-isa/shared/janus";
import { janusSyncUrlForOrigin } from "../lib/janusSetup.js";

const listAgents = vi.fn();
const live = vi.fn();
const createAgent = vi.fn();
const rotateAgent = vi.fn();
const revokeAgent = vi.fn();
const agentDetail = vi.fn();

vi.mock("../lib/api.js", () => ({
  api: {
    janus: {
      listAgents: (...args: unknown[]) => listAgents(...args),
      live: (...args: unknown[]) => live(...args),
      createAgent: (...args: unknown[]) => createAgent(...args),
      rotateAgent: (...args: unknown[]) => rotateAgent(...args),
      revokeAgent: (...args: unknown[]) => revokeAgent(...args),
      agentDetail: (...args: unknown[]) => agentDetail(...args),
    },
  },
}));

vi.mock("../lib/errors.js", () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { ManageJanusPage } from "./ManageJanusPage.js";

const activeAgent: JanusAgentPublic = {
  id: "agent_test_1",
  name: "Jane Doe",
  subdomain: "theperry2",
  status: "active",
  tokenPrefix: "janus_AbCdEfGh",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-05-20T12:00:00.000Z",
  latestSyncTimestamp: 1747776123456,
  dialsToday: 38,
};

const revokedAgent: JanusAgentPublic = {
  id: "agent_revoked",
  name: "Old User",
  subdomain: null,
  status: "revoked",
  tokenPrefix: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: null,
  latestSyncTimestamp: null,
  dialsToday: null,
};

describe("ManageJanusPage", () => {
  beforeEach(() => {
    listAgents.mockReset();
    live.mockReset();
    createAgent.mockReset();
    rotateAgent.mockReset();
    revokeAgent.mockReset();
    agentDetail.mockReset();

    listAgents.mockResolvedValue({ ok: true, agents: [activeAgent, revokedAgent] });
    live.mockResolvedValue({
      ok: true,
      asOf: "2026-05-20T18:00:00.000Z",
      agents: [
        {
          agentId: activeAgent.id,
          name: activeAgent.name,
          subdomain: "theperry2",
          status: "active",
          syncTimestamp: 1,
          receivedAt: "2026-05-20T18:00:00.000Z",
          lastSeenAt: activeAgent.lastSeenAt,
          elapsedMs: 0,
          totalTouched: 0,
          dials: 38,
          transfers: 0,
          recycled: 0,
          agentBusy: 0,
          transferFailed: 0,
          connectRate: 0,
          transferRate: 0,
          dialsPerHour: 0,
          leads: {
            viewed: 0,
            working: 0,
            recycled: 0,
            transferOk: 0,
            agentBusy: 0,
            transferFailed: 0,
            handoff: 0,
          },
          log: [],
        },
      ],
    });
    createAgent.mockResolvedValue({
      ok: true,
      agent: { ...activeAgent, id: "agent_new", name: "New ISA" },
      plaintextToken: "janus_secret_token_once",
      instructions: "Paste into extension.",
    });
    rotateAgent.mockResolvedValue({
      ok: true,
      agent: activeAgent,
      plaintextToken: "janus_rotated_token",
      instructions: "Paste into extension.",
    });
    revokeAgent.mockResolvedValue({
      ok: true,
      agent: { ...activeAgent, status: "revoked" },
    });
    agentDetail.mockResolvedValue({
      ok: true,
      agent: {
        id: activeAgent.id,
        name: activeAgent.name,
        subdomain: activeAgent.subdomain,
        status: "active",
        createdAt: activeAgent.createdAt,
        lastSeenAt: activeAgent.lastSeenAt,
      },
      latest: null,
      history: [],
    });
  });

  async function waitForRosterTable() {
    await waitFor(() => {
      const table = screen.getByRole("table");
      expect(within(table).getByText("Jane Doe")).toBeInTheDocument();
    });
    return screen.getByRole("table");
  }

  it("renders setup card with same-origin webhook URL", async () => {
    render(<ManageJanusPage />);
    await waitFor(() =>
      expect(screen.getByText("Extension setup (all ISAs)")).toBeInTheDocument(),
    );
    const expected = janusSyncUrlForOrigin(window.location.origin);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("lists active agents by default and shows revoked on Revoked tab", async () => {
    const user = userEvent.setup();
    render(<ManageJanusPage />);
    const table = await waitForRosterTable();
    expect(within(table).queryByText("Old User")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Revoked" }));
    await waitFor(() =>
      expect(within(screen.getByRole("table")).getByText("Old User")).toBeInTheDocument(),
    );
    expect(within(screen.getByRole("table")).queryByText("Jane Doe")).not.toBeInTheDocument();
  });

  it("create flow opens token dialog with plaintext token", async () => {
    const user = userEvent.setup();
    render(<ManageJanusPage />);
    await waitForRosterTable();

    const nameInput = screen.getByRole("textbox", { name: /^Name$/i });
    await user.type(nameInput, "New ISA");
    await user.click(screen.getByRole("button", { name: "Create & issue key" }));

    await waitFor(() =>
      expect(createAgent).toHaveBeenCalledWith({ name: "New ISA" }),
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue("janus_secret_token_once")).toBeInTheDocument(),
    );
    expect(screen.getByText(/will not be shown again/i)).toBeInTheDocument();
  });

  it("rotate calls api.janus.rotateAgent after confirm", async () => {
    const user = userEvent.setup();
    render(<ManageJanusPage />);
    const table = await waitForRosterTable();
    const row = within(table).getByText("Jane Doe").closest("tr");
    expect(row).not.toBeNull();
    await user.click(within(row!).getByRole("button", { name: "Rotate key" }));

    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Rotate key" }));

    await waitFor(() =>
      expect(rotateAgent).toHaveBeenCalledWith("agent_test_1"),
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue("janus_rotated_token")).toBeInTheDocument(),
    );
  });

  it("revoke calls api.janus.revokeAgent after confirm", async () => {
    const user = userEvent.setup();
    render(<ManageJanusPage />);
    const table = await waitForRosterTable();
    const row = within(table).getByText("Jane Doe").closest("tr");
    await user.click(within(row!).getByRole("button", { name: "Revoke" }));

    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() =>
      expect(revokeAgent).toHaveBeenCalledWith("agent_test_1"),
    );
  });
});
