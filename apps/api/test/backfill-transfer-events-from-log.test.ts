/**
 * @file apps/api/test/backfill-transfer-events-from-log.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (backfill-transfer-events-from-log.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { backfillTransferEventsFromTagLog } from "../src/services/backfill-transfer-events-from-log.js";
import { reconcileTransfers } from "../src/services/reconcile-transfers.js";
import { makeEnv } from "./support/reconcile-transfers-mock-env.js";

const FROM = "2026-04-01T00:00:00Z";
const TO = "2026-04-30T00:00:00Z";

describe("backfillTransferEventsFromTagLog", () => {
  it("dryRun candidates matches reconcile taggedWithoutTransferEvent", async () => {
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
      ],
    });
    const recon = await reconcileTransfers(env, FROM, TO, {
      restrictToActiveIsaRoster: true,
    });
    const bf = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: true,
      restrictToActiveIsaRoster: true,
    });
    expect(bf.candidates).toBe(recon.taggedWithoutTransferEvent);
    expect(bf.candidates).toBe(1);
  });

  it("inserts stale transfer_events for gaps and is idempotent", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 101,
          isa_user_id: 10,
          occurred_at: "2026-04-10T12:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 102,
          isa_user_id: 10,
          occurred_at: "2026-04-11T12:00:00Z",
        },
      ],
      transferEvents: [],
    });
    const first = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: false,
      restrictToActiveIsaRoster: true,
    });
    expect(first.inserted).toBe(2);
    expect(first.candidates).toBe(2);

    const reconAfter = await reconcileTransfers(env, FROM, TO, {
      restrictToActiveIsaRoster: true,
    });
    expect(reconAfter.taggedWithoutTransferEvent).toBe(0);

    const second = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: false,
      restrictToActiveIsaRoster: true,
    });
    expect(second.candidates).toBe(0);
    expect(second.inserted).toBe(0);
  });

  it("respects maxInserts then completes on a second run", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 201,
          isa_user_id: 10,
          occurred_at: "2026-04-10T12:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 202,
          isa_user_id: 10,
          occurred_at: "2026-04-11T12:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 203,
          isa_user_id: 10,
          occurred_at: "2026-04-12T12:00:00Z",
        },
      ],
      transferEvents: [],
    });
    const first = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: false,
      restrictToActiveIsaRoster: true,
      maxInserts: 2,
    });
    expect(first.candidates).toBe(3);
    expect(first.inserted).toBe(2);
    expect(first.truncated).toBe(true);

    const second = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: false,
      restrictToActiveIsaRoster: true,
      maxInserts: 2,
    });
    expect(second.candidates).toBe(1);
    expect(second.inserted).toBe(1);
    expect(second.truncated).toBeUndefined();

    const recon = await reconcileTransfers(env, FROM, TO, {
      restrictToActiveIsaRoster: true,
    });
    expect(recon.taggedWithoutTransferEvent).toBe(0);
  });

  it("dryRun ignores maxInserts for candidate count", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 301,
          isa_user_id: 10,
          occurred_at: "2026-04-10T12:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 302,
          isa_user_id: 10,
          occurred_at: "2026-04-11T12:00:00Z",
        },
      ],
      transferEvents: [],
    });
    const bf = await backfillTransferEventsFromTagLog(env, {
      fromIso: FROM,
      toIso: TO,
      dryRun: true,
      restrictToActiveIsaRoster: true,
      maxInserts: 1,
    });
    expect(bf.candidates).toBe(2);
    expect(bf.inserted).toBe(0);
  });
});
