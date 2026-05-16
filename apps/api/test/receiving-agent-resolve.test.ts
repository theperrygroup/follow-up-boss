/**
 * @file apps/api/test/receiving-agent-resolve.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (receiving-agent-resolve.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  parseSnapshotAssignee,
  parseSnapshotAssignedToDisplay,
  resolveHandoffReceivingAgent,
  resolveLiveReceivingAgent,
  resolveReceivingAgentForWorkback,
} from "../src/services/receiving-agent-resolve.js";

describe("parseSnapshotAssignee", () => {
  it("reads assignedUserId", () => {
    expect(parseSnapshotAssignee(JSON.stringify({ assignedUserId: 42 }))).toBe(42);
  });

  it("returns null on bad JSON", () => {
    expect(parseSnapshotAssignee("{")).toBeNull();
  });
});

describe("parseSnapshotAssignedToDisplay", () => {
  it("reads assignedTo string", () => {
    expect(parseSnapshotAssignedToDisplay(JSON.stringify({ assignedTo: "  Jane  " }))).toBe(
      "Jane",
    );
  });
});

describe("resolveLiveReceivingAgent", () => {
  it("tier confirmed from transferred_to_agent_id", () => {
    expect(
      resolveLiveReceivingAgent(100, { transferred_to_agent_id: 200, lead_snapshot_json: "{}" }, null),
    ).toEqual({ agentId: 200, tier: "confirmed" });
  });

  it("tier snapshot when TE has snapshot assignee not ISA", () => {
    const json = JSON.stringify({ assignedUserId: 200 });
    expect(
      resolveLiveReceivingAgent(100, { transferred_to_agent_id: null, lead_snapshot_json: json }, null),
    ).toEqual({ agentId: 200, tier: "snapshot" });
  });

  it("ignores snapshot when assignee is ISA", () => {
    const json = JSON.stringify({ assignedUserId: 100 });
    expect(
      resolveLiveReceivingAgent(
        100,
        { transferred_to_agent_id: null, lead_snapshot_json: json },
        200,
      ),
    ).toEqual({ agentId: 200, tier: "inferred" });
  });

  it("tier inferred from lead assignee", () => {
    expect(
      resolveLiveReceivingAgent(100, null, 200),
    ).toEqual({ agentId: 200, tier: "inferred" });
  });

  it("unresolved when no signal", () => {
    expect(resolveLiveReceivingAgent(100, null, null)).toEqual({
      agentId: null,
      tier: "unresolved",
    });
  });
});

describe("resolveHandoffReceivingAgent", () => {
  const entryAt = "2026-04-21T10:00:00Z";
  const win = 60 * 60_000;

  it("uses first assignment in window", () => {
    expect(
      resolveHandoffReceivingAgent(
        100,
        entryAt,
        [
          {
            assigned_user_id: 200,
            changed_at: "2026-04-21T10:30:00Z",
          },
        ],
        null,
        win,
      ),
    ).toEqual({ agentId: 200, tier: "confirmed" });
  });

  it("falls back to lead assignee when outside LA window", () => {
    expect(
      resolveHandoffReceivingAgent(
        100,
        entryAt,
        [
          {
            assigned_user_id: 200,
            changed_at: "2026-04-21T12:30:00Z",
          },
        ],
        300,
        60 * 60_000,
      ),
    ).toEqual({ agentId: 300, tier: "inferred" });
  });
});

describe("resolveReceivingAgentForWorkback", () => {
  it("dispatches live vs handoff", () => {
    const te = { transferred_to_agent_id: 55 as number | null, lead_snapshot_json: "{}" };
    expect(
      resolveReceivingAgentForWorkback("live", 1, "2026-01-01T00:00:00Z", te, [], null, 1),
    ).toEqual({ agentId: 55, tier: "confirmed" });
    expect(
      resolveReceivingAgentForWorkback(
        "handoff",
        1,
        "2026-01-01T00:00:00Z",
        te,
        [{ assigned_user_id: 77, changed_at: "2026-01-01T00:05:00Z" }],
        null,
        86_400_000,
      ),
    ).toEqual({ agentId: 77, tier: "confirmed" });
  });
});
