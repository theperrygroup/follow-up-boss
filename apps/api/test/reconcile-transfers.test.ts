/**
 * @file apps/api/test/reconcile-transfers.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (reconcile-transfers.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { reconcileTransfers } from "../src/services/reconcile-transfers.js";
import { makeEnv } from "./support/reconcile-transfers-mock-env.js";

const FROM = "2026-04-01T00:00:00Z";
const TO = "2026-04-30T00:00:00Z";

describe("reconcileTransfers", () => {
  it("returns zeroes for an empty database", async () => {
    const env = makeEnv({ tagEvents: [], transferEvents: [] });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result).toMatchObject({
      isaGeneratedTotal: 0,
      agentReceivedTotal: 0,
      inFlightMonitoring: 0,
      staleUnreceived: 0,
      taggedWithoutTransferEvent: 0,
      receivedWithoutTag: 0,
      netMismatch: 0,
      handoffWithTransferEventConflicts: 0,
    });
  });

  it("matches generated and received when every tag has a resolved transfer", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 10,
          occurred_at: "2026-04-11T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 10,
          transferred_at: "2026-04-11T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.isaGeneratedTotal).toBe(2);
    expect(result.agentReceivedTotal).toBe(2);
    expect(result.netMismatch).toBe(0);
    expect(result.taggedWithoutTransferEvent).toBe(0);
    expect(result.receivedWithoutTag).toBe(0);
  });

  it("counts in-flight monitoring rows separately", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "monitoring",
          transferred_to_agent_id: null,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.isaGeneratedTotal).toBe(1);
    expect(result.agentReceivedTotal).toBe(0);
    expect(result.inFlightMonitoring).toBe(1);
    expect(result.netMismatch).toBe(1);
    expect(result.taggedWithoutTransferEvent).toBe(0);
  });

  it("flags taggedWithoutTransferEvent when a tag has no transfer in the window", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
      ],
      transferEvents: [],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.taggedWithoutTransferEvent).toBe(1);
  });

  it("flags receivedWithoutTag when a resolved transfer has no matching tag", async () => {
    const env = makeEnv({
      tagEvents: [],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.receivedWithoutTag).toBe(1);
    expect(result.netMismatch).toBe(-1);
  });

  it("ignores rows outside the window", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-03-31T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 10,
          occurred_at: "2026-05-01T00:00:00Z",
        },
      ],
      transferEvents: [],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.isaGeneratedTotal).toBe(0);
  });

  it("respects isaIds filter for both generated and received totals", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 11,
          occurred_at: "2026-04-11T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 11,
          transferred_at: "2026-04-11T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 101,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO, { isaIds: [10] });
    expect(result.isaGeneratedTotal).toBe(1);
    expect(result.agentReceivedTotal).toBe(1);
    expect(result.netMismatch).toBe(0);
  });

  /**
   * Default: inactive roster rows (`isas.active = 0`) excluded from tag and transfer cohorts.
   */
  it("excludes inactive ISAs by default (restrictToActiveIsaRoster true)", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, active: 1 },
        { fub_user_id: 11, active: 0 },
      ],
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 11,
          occurred_at: "2026-04-11T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 11,
          transferred_at: "2026-04-11T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 101,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.isaGeneratedTotal).toBe(1);
    expect(result.agentReceivedTotal).toBe(1);
    expect(result.netMismatch).toBe(0);
  });

  it("includes inactive ISAs when restrictToActiveIsaRoster is false", async () => {
    const env = makeEnv({
      isas: [
        { fub_user_id: 10, active: 1 },
        { fub_user_id: 11, active: 0 },
      ],
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 11,
          occurred_at: "2026-04-11T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
        {
          fub_person_id: 2,
          isa_user_id: 11,
          transferred_at: "2026-04-11T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 101,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO, {
      restrictToActiveIsaRoster: false,
    });
    expect(result.isaGeneratedTotal).toBe(2);
    expect(result.agentReceivedTotal).toBe(2);
    expect(result.netMismatch).toBe(0);
  });

  it("taggedWithoutTransferEvent counts KPI successes lacking transfer_events in window", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          isa_user_id: 10,
          occurred_at: "2026-04-10T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 10,
          occurred_at: "2026-04-11T00:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 3,
          isa_user_id: 10,
          occurred_at: "2026-04-12T00:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
          transferred_at: "2026-04-10T00:00:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO, {
      restrictToActiveIsaRoster: true,
    });
    expect(result.isaGeneratedTotal).toBe(3);
    expect(result.taggedWithoutTransferEvent).toBe(2);
  });
});
