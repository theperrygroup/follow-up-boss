/**
 * @file apps/api/test/backfill-tag-event-log.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (backfill-tag-event-log.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

/**
 * Pure-function unit tests for the backfill script
 * `apps/api/scripts/backfill-tag-event-log.mjs`. The script's I/O
 * (wrangler, FUB API) is not exercised here; we cover the SQL
 * builders that decide what gets written, since those are where the
 * idempotency and "first-occurrence wins" guarantees actually live.
 *
 * Three scenarios:
 *
 *   1. webhook_log -> tag_event_log: a `peopleTagsCreated` webhook
 *      causes one INSERT per ISA tag the lead currently carries; the
 *      partial UNIQUE on (tag, fub_person_id, event_id) makes a
 *      re-run a no-op.
 *   2. tag_events fallback: any (tag, lead) pair the webhook step
 *      could not cover -- e.g. the original webhook expired out of
 *      the 30-day retention window -- falls back to one row using
 *      `tag_events.occurred_at`. Pairs already covered by step 1 are
 *      skipped.
 *   3. Combined idempotency: feeding the script's own "after" state
 *      back through the builders produces zero new statements.
 */

import { describe, expect, it } from "vitest";
import {
  buildTagEventsFallback,
  buildWebhookBackfillStatements,
  indexExistingLog,
  indexTagEventsByPerson,
} from "../scripts/backfill-tag-event-log.mjs";

interface WebhookRow {
  id: number;
  event_id: string | null;
  received_at: string;
  body_json: string;
}

interface TagEventRow {
  tag: string;
  fub_person_id: number;
  isa_user_id: number | null;
  occurred_at: string;
}

interface ExistingLogRow {
  tag: string;
  fub_person_id: number;
  event_id: string | null;
}

function webhookRow(
  id: number,
  receivedAt: string,
  body: {
    eventCreated?: string;
    eventId?: string | null;
    resourceIds?: number[];
  },
): WebhookRow {
  return {
    id,
    event_id: body.eventId ?? null,
    received_at: receivedAt,
    body_json: JSON.stringify(body),
  };
}

describe("indexTagEventsByPerson", () => {
  it("groups ISA-tagged rows by fub_person_id and skips non-ISA tags", () => {
    const rows: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-20T08:00:00Z",
      },
      {
        tag: "ISA-Viewed",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-21T08:00:00Z",
      },
      {
        tag: "Hot Lead",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-22T08:00:00Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 200,
        isa_user_id: 11,
        occurred_at: "2026-04-23T08:00:00Z",
      },
    ];
    const byPerson = indexTagEventsByPerson(rows);
    expect(byPerson.size).toBe(2);
    expect(byPerson.get(100)).toHaveLength(2);
    expect(byPerson.get(100)!.map((r: TagEventRow) => r.tag).sort()).toEqual([
      "ISA-Viewed",
      "ISA-Working",
    ]);
    expect(byPerson.get(200)).toHaveLength(1);
  });
});

describe("indexExistingLog", () => {
  it("builds the (tag|personId) -> Set(event_id) and presentPairs lookups", () => {
    const rows: ExistingLogRow[] = [
      { tag: "ISA-Working", fub_person_id: 100, event_id: "evt-A" },
      { tag: "ISA-Working", fub_person_id: 100, event_id: "evt-B" },
      { tag: "ISA-Viewed", fub_person_id: 200, event_id: null },
    ];
    const { byPair, presentPairs } = indexExistingLog(rows);
    expect(presentPairs.has("ISA-Working|100")).toBe(true);
    expect(presentPairs.has("ISA-Viewed|200")).toBe(true);
    expect(presentPairs.has("ISA-Recycle|999")).toBe(false);

    const eventIds = byPair.get("ISA-Working|100");
    expect(eventIds).toBeDefined();
    expect(eventIds!.has("evt-A")).toBe(true);
    expect(eventIds!.has("evt-B")).toBe(true);
    expect(byPair.get("ISA-Viewed|200")!.has("<null>")).toBe(true);
  });
});

describe("buildWebhookBackfillStatements", () => {
  it("emits one INSERT per (current ISA tag, lead) pair the webhook touched", () => {
    const webhookRows = [
      webhookRow(1, "2026-04-20T08:00:00.000Z", {
        eventId: "evt-1",
        eventCreated: "2026-04-20T08:00:00Z",
        resourceIds: [100],
      }),
    ];
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-25T00:00:00Z",
      },
      {
        tag: "ISA-Viewed",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-25T00:00:00Z",
      },
    ];
    const byPerson = indexTagEventsByPerson(tagEvents);
    const { byPair, presentPairs } = indexExistingLog([]);

    const result = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    expect(result.pairsToInsert).toBe(2);
    expect(result.lines).toHaveLength(2);
    for (const line of result.lines) {
      expect(line).toMatch(/INSERT INTO tag_event_log/);
      expect(line).toMatch(/'2026-04-20T08:00:00Z'/);
      expect(line).toMatch(/'evt-1'/);
      expect(line).toMatch(/'backfill_webhook_log'/);
      expect(line).toMatch(/\);$/);
    }
  });

  it("skips webhook rows whose persons have no current ISA tags", () => {
    const webhookRows = [
      webhookRow(1, "2026-04-20T08:00:00.000Z", {
        eventId: "evt-1",
        eventCreated: "2026-04-20T08:00:00Z",
        resourceIds: [777],
      }),
    ];
    const byPerson = indexTagEventsByPerson([]);
    const { byPair, presentPairs } = indexExistingLog([]);

    const result = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    expect(result.pairsToInsert).toBe(0);
    expect(result.rowsSkippedNoIsaTags).toBeGreaterThan(0);
    expect(result.lines).toHaveLength(0);
  });

  it("is idempotent vs a previous run: same-eventId pairs do not emit a new INSERT", () => {
    const webhookRows = [
      webhookRow(1, "2026-04-20T08:00:00.000Z", {
        eventId: "evt-1",
        eventCreated: "2026-04-20T08:00:00Z",
        resourceIds: [100],
      }),
    ];
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-25T00:00:00Z",
      },
    ];
    const byPerson = indexTagEventsByPerson(tagEvents);
    const { byPair, presentPairs } = indexExistingLog([
      { tag: "ISA-Working", fub_person_id: 100, event_id: "evt-1" },
    ]);

    const result = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    expect(result.pairsAlreadyImported).toBe(1);
    expect(result.pairsToInsert).toBe(0);
    expect(result.lines).toHaveLength(0);
  });

  it("records bad-json webhook bodies but does not crash", () => {
    const webhookRows = [
      {
        id: 1,
        event_id: null,
        received_at: "2026-04-20T08:00:00.000Z",
        body_json: "not-json{",
      },
    ];
    const byPerson = indexTagEventsByPerson([]);
    const { byPair, presentPairs } = indexExistingLog([]);
    const result = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    expect(result.webhooksWithBadJson).toBe(1);
    expect(result.pairsToInsert).toBe(0);
  });

  it("when eventId is null only one row per (tag, lead) is emitted across multiple webhooks", () => {
    const webhookRows = [
      webhookRow(1, "2026-04-20T08:00:00.000Z", {
        eventCreated: "2026-04-20T08:00:00Z",
        resourceIds: [100],
      }),
      webhookRow(2, "2026-04-21T08:00:00.000Z", {
        eventCreated: "2026-04-21T08:00:00Z",
        resourceIds: [100],
      }),
      webhookRow(3, "2026-04-22T08:00:00.000Z", {
        eventCreated: "2026-04-22T08:00:00Z",
        resourceIds: [100],
      }),
    ];
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-25T00:00:00Z",
      },
    ];
    const byPerson = indexTagEventsByPerson(tagEvents);
    const { byPair, presentPairs } = indexExistingLog([]);
    const result = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    // Rolling de-dup: first webhook lands; the next two are skipped
    // because byPair was updated in-place.
    expect(result.pairsToInsert).toBe(1);
    expect(result.lines).toHaveLength(1);
  });
});

describe("buildTagEventsFallback", () => {
  it("inserts one fallback row per (tag, lead) pair NOT covered by step 1", () => {
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-15T00:00:00Z",
      },
      {
        tag: "ISA-Viewed",
        fub_person_id: 200,
        isa_user_id: 11,
        occurred_at: "2026-04-16T00:00:00Z",
      },
    ];
    const presentPairs = new Set<string>(["ISA-Working|100"]);
    const result = buildTagEventsFallback(tagEvents, presentPairs);
    expect(result.alreadyHavePair).toBe(1);
    expect(result.inserted).toBe(1);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatch(/'ISA-Viewed'/);
    expect(result.lines[0]).toMatch(/200/);
    expect(result.lines[0]).toMatch(/'2026-04-16T00:00:00Z'/);
    expect(result.lines[0]).toMatch(/'backfill_tag_events'/);
  });

  it("ignores non-ISA tag_events rows", () => {
    const tagEvents: TagEventRow[] = [
      {
        tag: "Hot Lead",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-15T00:00:00Z",
      },
    ];
    const result = buildTagEventsFallback(tagEvents, new Set<string>());
    expect(result.inserted).toBe(0);
    expect(result.lines).toHaveLength(0);
  });

  it("is idempotent on a re-run (its own inserts populate presentPairs)", () => {
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-15T00:00:00Z",
      },
    ];
    const presentPairs = new Set<string>();
    const first = buildTagEventsFallback(tagEvents, presentPairs);
    expect(first.inserted).toBe(1);
    const second = buildTagEventsFallback(tagEvents, presentPairs);
    expect(second.inserted).toBe(0);
    expect(second.alreadyHavePair).toBe(1);
  });
});

describe("end-to-end pipeline idempotency", () => {
  it("a second run of webhook + fallback against the resulting state produces zero new INSERTs", () => {
    const webhookRows = [
      webhookRow(1, "2026-04-20T08:00:00.000Z", {
        eventId: "evt-1",
        eventCreated: "2026-04-20T08:00:00Z",
        resourceIds: [100],
      }),
    ];
    const tagEvents: TagEventRow[] = [
      {
        tag: "ISA-Working",
        fub_person_id: 100,
        isa_user_id: 10,
        occurred_at: "2026-04-25T00:00:00Z",
      },
      {
        tag: "ISA-Viewed",
        fub_person_id: 200,
        isa_user_id: 11,
        occurred_at: "2026-04-16T00:00:00Z",
      },
    ];
    const byPerson = indexTagEventsByPerson(tagEvents);
    const { byPair, presentPairs } = indexExistingLog([]);

    // First pass: writes the webhook-derived row for (ISA-Working, 100)
    // and the tag_events fallback row for (ISA-Viewed, 200) only --
    // (ISA-Working, 100) is already covered by the webhook step so the
    // fallback step skips it (presentPairs was mutated by step 1).
    const w1 = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      byPair,
      presentPairs,
    );
    expect(w1.pairsToInsert).toBe(1);
    const f1 = buildTagEventsFallback(tagEvents, presentPairs);
    expect(f1.inserted).toBe(1);
    expect(f1.alreadyHavePair).toBe(1);

    // Second pass: simulate the post-apply log state and re-run the
    // builders. They should be no-ops.
    const postLog: ExistingLogRow[] = [
      { tag: "ISA-Working", fub_person_id: 100, event_id: "evt-1" },
      { tag: "ISA-Viewed", fub_person_id: 200, event_id: null },
    ];
    const next = indexExistingLog(postLog);

    const w2 = buildWebhookBackfillStatements(
      webhookRows,
      byPerson,
      next.byPair,
      next.presentPairs,
    );
    expect(w2.pairsToInsert).toBe(0);
    expect(w2.lines).toHaveLength(0);

    const f2 = buildTagEventsFallback(tagEvents, next.presentPairs);
    expect(f2.inserted).toBe(0);
    expect(f2.lines).toHaveLength(0);
  });
});
