import { describe, expect, it } from "vitest";
import { reconcileTransfers } from "../src/services/reconcile-transfers.js";
import type { Env } from "../src/env.js";

interface TagEvent {
  tag: string;
  fub_person_id: number;
  occurred_at: string;
}
interface TransferEvent {
  fub_person_id: number;
  transferred_at: string;
  status: "monitoring" | "resolved" | "stale";
  transferred_to_agent_id: number | null;
}

interface State {
  tagEvents: TagEvent[];
  transferEvents: TransferEvent[];
}

function inWindow(iso: string, fromIso: string, toIso: string): boolean {
  return iso >= fromIso && iso < toIso;
}

function makeEnv(state: State): Env {
  /**
   * Simulate the `WITH first_occurrence AS (...)` CTE: collapse the
   * synthetic `tag_event_log` rows in `state.tagEvents` to one row per
   * (tag, fub_person_id) pair using MIN(occurred_at).
   */
  function firstOccurrenceForSuccessful(): TagEvent[] {
    const grouped = new Map<number, TagEvent>();
    for (const e of state.tagEvents) {
      if (e.tag !== "ISA_TRANSFER_SUCCESSFUL") continue;
      const cur = grouped.get(e.fub_person_id);
      if (!cur || e.occurred_at < cur.occurred_at) {
        grouped.set(e.fub_person_id, e);
      }
    }
    return [...grouped.values()];
  }

  function runScalar(sql: string, params: unknown[]): Record<string, unknown> {
    if (
      /SELECT COUNT\(\*\) AS n\s+FROM first_occurrence fo\s+WHERE fo\.first_at >= \?/i.test(
        sql,
      )
    ) {
      const [from, to] = params as [string, string];
      const n = firstOccurrenceForSuccessful().filter((e) =>
        inWindow(e.occurred_at, from, to),
      ).length;
      return { n };
    }
    if (/SUM\(CASE WHEN te\.status = 'resolved'/i.test(sql)) {
      const [from, to] = params as [string, string];
      const inWin = state.transferEvents.filter((te) =>
        inWindow(te.transferred_at, from, to),
      );
      return {
        received: inWin.filter(
          (te) => te.status === "resolved" && te.transferred_to_agent_id != null,
        ).length,
        in_flight: inWin.filter((te) => te.status === "monitoring").length,
        stale_unreceived: inWin.filter((te) => te.status === "stale").length,
      };
    }
    if (/FROM first_occurrence fo\s+LEFT JOIN transfer_events te/i.test(sql)) {
      const [teFrom, teTo, tgFrom, tgTo] = params as [string, string, string, string];
      const tags = firstOccurrenceForSuccessful().filter((e) =>
        inWindow(e.occurred_at, tgFrom, tgTo),
      );
      const n = tags.filter(
        (tg) =>
          !state.transferEvents.some(
            (te) =>
              te.fub_person_id === tg.fub_person_id &&
              inWindow(te.transferred_at, teFrom, teTo),
          ),
      ).length;
      return { n };
    }
    if (/FROM transfer_events te\s+LEFT JOIN first_occurrence fo/i.test(sql)) {
      const [tgFrom, tgTo, teFrom, teTo] = params as [string, string, string, string];
      const transfers = state.transferEvents.filter(
        (te) =>
          te.status === "resolved" &&
          te.transferred_to_agent_id != null &&
          inWindow(te.transferred_at, teFrom, teTo),
      );
      const n = transfers.filter(
        (te) =>
          !firstOccurrenceForSuccessful().some(
            (tg) =>
              tg.fub_person_id === te.fub_person_id &&
              inWindow(tg.occurred_at, tgFrom, tgTo),
          ),
      ).length;
      return { n };
    }
    throw new Error(`unhandled sql: ${sql}`);
  }

  function makeStmt(sql: string): unknown {
    let bound: unknown[] = [];
    const stmt = {
      bind(...params: unknown[]) {
        bound = params;
        return stmt;
      },
      all() {
        return Promise.resolve({ results: [runScalar(sql, bound)] });
      },
    };
    return stmt;
  }

  return {
    DB: {
      prepare(sql: string) {
        return makeStmt(sql);
      },
      batch(stmts: Array<{ all: () => Promise<unknown> }>) {
        return Promise.all(stmts.map((s) => s.all()));
      },
    },
    APP_TZ: "UTC",
  } as unknown as Env;
}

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
    });
  });

  it("matches generated and received when every tag has a resolved transfer", async () => {
    const env = makeEnv({
      tagEvents: [
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 1, occurred_at: "2026-04-10T00:00:00Z" },
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 2, occurred_at: "2026-04-11T00:00:00Z" },
      ],
      transferEvents: [
        { fub_person_id: 1, transferred_at: "2026-04-10T00:00:00Z", status: "resolved", transferred_to_agent_id: 100 },
        { fub_person_id: 2, transferred_at: "2026-04-11T00:00:00Z", status: "resolved", transferred_to_agent_id: 100 },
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
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 1, occurred_at: "2026-04-10T00:00:00Z" },
      ],
      transferEvents: [
        { fub_person_id: 1, transferred_at: "2026-04-10T00:00:00Z", status: "monitoring", transferred_to_agent_id: null },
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
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 1, occurred_at: "2026-04-10T00:00:00Z" },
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
        { fub_person_id: 1, transferred_at: "2026-04-10T00:00:00Z", status: "resolved", transferred_to_agent_id: 100 },
      ],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.receivedWithoutTag).toBe(1);
    expect(result.netMismatch).toBe(-1);
  });

  it("ignores rows outside the window", async () => {
    const env = makeEnv({
      tagEvents: [
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 1, occurred_at: "2026-03-31T00:00:00Z" },
        { tag: "ISA_TRANSFER_SUCCESSFUL", fub_person_id: 2, occurred_at: "2026-05-01T00:00:00Z" },
      ],
      transferEvents: [],
    });
    const result = await reconcileTransfers(env, FROM, TO);
    expect(result.isaGeneratedTotal).toBe(0);
  });
});
