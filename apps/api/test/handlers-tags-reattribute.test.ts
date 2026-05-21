/**
 * @file apps/api/test/handlers-tags-reattribute.test.ts
 * @purpose Vitest coverage for the 2026-05-19 tag_events re-attribution behavior in `processPersonTagsChange` (covers the Roland Mapalad Live activity regression).
 * @connections apps/api/src/webhooks/handlers.ts, apps/api/src/services/d1.ts (insertTagEvent ON CONFLICT guard), apps/api/scripts/backfill-tag-events-reattribute.mjs
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-19
 */

import { describe, expect, it } from "vitest";
import { processPersonTagsChange } from "../src/webhooks/handlers.js";
import type { Db } from "../src/services/d1.js";
import type { Env } from "../src/env.js";
import type { FubClient, FubPerson } from "../src/services/fub.js";

interface CapturedInsert {
  tag: string;
  fubPersonId: number;
  isaUserId: number | null;
  occurredAt: string;
}

interface CapturedTransfer {
  fubPersonId: number;
  isaUserId: number | null;
  transferredAt: string;
}

function makeStubs(opts: {
  previousTags: string[];
  previousAssignedUserId: number | null;
  currentTags: string[];
  currentAssignedUserId: number | null;
  fubPersonId: number;
}): {
  env: Env;
  db: Db;
  fub: FubClient;
  inserts: CapturedInsert[];
  logs: CapturedInsert[];
  transfers: CapturedTransfer[];
} {
  const inserts: CapturedInsert[] = [];
  const logs: CapturedInsert[] = [];
  const transfers: CapturedTransfer[] = [];

  const db = {
    upsertLeadFromPerson: async () => ({
      previousTags: [...opts.previousTags],
      previousAssignedUserId: opts.previousAssignedUserId,
    }),
    upsertIsaFromPerson: async () => undefined,
    appendTagEventLog: async (args: {
      tag: string;
      fubPersonId: number;
      isaUserId: number | null;
      occurredAt: string;
    }) => {
      logs.push({
        tag: args.tag,
        fubPersonId: args.fubPersonId,
        isaUserId: args.isaUserId,
        occurredAt: args.occurredAt,
      });
    },
    insertTagEvent: async (args: {
      tag: string;
      fubPersonId: number;
      isaUserId: number | null;
      occurredAt: string;
    }) => {
      inserts.push({
        tag: args.tag,
        fubPersonId: args.fubPersonId,
        isaUserId: args.isaUserId,
        occurredAt: args.occurredAt,
      });
    },
    openTransferEvent: async (args: {
      fubPersonId: number;
      isaUserId: number | null;
      transferredAt: string;
    }) => {
      transfers.push({
        fubPersonId: args.fubPersonId,
        isaUserId: args.isaUserId,
        transferredAt: args.transferredAt,
      });
      return 1;
    },
  } as unknown as Db;

  const fub = {
    getPerson: async () =>
      ({
        id: opts.fubPersonId,
        name: "Test Lead",
        tags: opts.currentTags,
        assignedUserId: opts.currentAssignedUserId,
      }) as FubPerson,
  } as FubClient;

  const env = { MONITOR_WINDOW_MINUTES: "15" } as Env;

  return { env, db, fub, inserts, logs, transfers };
}

describe("processPersonTagsChange — tag_events re-attribution on snapshot", () => {
  it("upserts tag_events for ISA tags that were ALREADY on the lead (snapshot re-attribution)", async () => {
    // Roland scenario: lead 288657 already carried ISA-VIEWED from a previous ISA;
    // Roland (428) re-views it. previousTags includes ISA-VIEWED so it is NOT in
    // addedIsaTags, but the new fix still upserts tag_events under the current
    // assignee so the Live activity feed shows the lead under Roland's name.
    const { env, db, fub, inserts } = makeStubs({
      previousTags: ["ISA-VIEWED"],
      previousAssignedUserId: 1,
      currentTags: ["ISA-VIEWED"],
      currentAssignedUserId: 428,
      fubPersonId: 288657,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      288657,
      "2026-05-20T01:13:06Z",
      "evt-snapshot",
    );

    const viewed = inserts.find((r) => r.tag === "ISA-VIEWED");
    expect(viewed).toBeDefined();
    expect(viewed?.isaUserId).toBe(428);
    expect(viewed?.fubPersonId).toBe(288657);
    expect(viewed?.occurredAt).toBe("2026-05-20T01:13:06Z");
  });

  it("does NOT open a duplicate transfer event when ISA_TRANSFER_SUCCESSFUL is snapshot-only", async () => {
    // Re-applies of an already-present ISA_TRANSFER_SUCCESSFUL must not open
    // a second monitor; openTransferEvent stays gated on `addedIsaTags`.
    const { env, db, fub, inserts, transfers } = makeStubs({
      previousTags: ["ISA_TRANSFER_SUCCESSFUL"],
      previousAssignedUserId: 10,
      currentTags: ["ISA_TRANSFER_SUCCESSFUL"],
      currentAssignedUserId: 10,
      fubPersonId: 100,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      100,
      "2026-05-20T02:00:00Z",
      "evt-snapshot-transfer",
    );

    // State-table row still gets refreshed under the current assignee.
    expect(inserts.find((r) => r.tag === "ISA_TRANSFER_SUCCESSFUL")).toBeDefined();
    // But no new monitor is opened.
    expect(transfers).toHaveLength(0);
  });

  it("opens exactly one transfer event when ISA_TRANSFER_SUCCESSFUL is newly added", async () => {
    const { env, db, fub, transfers } = makeStubs({
      previousTags: [],
      previousAssignedUserId: 10,
      currentTags: ["ISA_TRANSFER_SUCCESSFUL"],
      currentAssignedUserId: 10,
      fubPersonId: 200,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      200,
      "2026-05-20T03:00:00Z",
      "evt-fresh-transfer",
    );

    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.isaUserId).toBe(10);
    expect(transfers[0]?.fubPersonId).toBe(200);
  });

  it("dedupes the same ISA tag observed twice in the FUB tag list", async () => {
    const { env, db, fub, inserts, logs } = makeStubs({
      previousTags: ["ISA-WORKING"],
      previousAssignedUserId: 5,
      currentTags: ["ISA-WORKING", "ISA-Working"], // same tag, different casing
      currentAssignedUserId: 5,
      fubPersonId: 777,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      777,
      "2026-05-20T04:00:00Z",
      "evt-dup",
    );

    expect(inserts.filter((r) => r.tag === "ISA-WORKING")).toHaveLength(1);
    expect(logs.filter((r) => r.tag === "ISA-WORKING")).toHaveLength(1);
  });

  it("skips non-ISA tags (never writes them to tag_events)", async () => {
    const { env, db, fub, inserts, logs } = makeStubs({
      previousTags: [],
      previousAssignedUserId: 5,
      currentTags: ["Hot Lead", "Zillow Connected"],
      currentAssignedUserId: 5,
      fubPersonId: 888,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      888,
      "2026-05-20T05:00:00Z",
      "evt-no-isa",
    );

    expect(inserts).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it("preserves credit-vs-reassignment semantics: newly added ISA_TRANSFER_SUCCESSFUL credits the previous assignee", async () => {
    // Regression for the existing 2026-04-26 attribution invariant.
    const priorIsa = 500;
    const receivingAgent = 600;
    const { env, db, fub, inserts, logs, transfers } = makeStubs({
      previousTags: ["ISA-WORKING"],
      previousAssignedUserId: priorIsa,
      currentTags: ["ISA-WORKING", "ISA_TRANSFER_SUCCESSFUL"],
      currentAssignedUserId: receivingAgent,
      fubPersonId: 4242,
    });

    await processPersonTagsChange(
      env,
      db,
      fub,
      4242,
      "2026-05-20T06:00:00Z",
      "evt-transfer",
    );

    const insSucc = inserts.find((r) => r.tag === "ISA_TRANSFER_SUCCESSFUL");
    expect(insSucc?.isaUserId).toBe(priorIsa);

    const logSucc = logs.find((r) => r.tag === "ISA_TRANSFER_SUCCESSFUL");
    expect(logSucc?.isaUserId).toBe(priorIsa);

    // Snapshot-only ISA-WORKING gets credited to the CURRENT assignee.
    const insWork = inserts.find((r) => r.tag === "ISA-WORKING");
    expect(insWork?.isaUserId).toBe(receivingAgent);

    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.isaUserId).toBe(priorIsa);
  });
});
