import { describe, expect, it } from "vitest";
import { buildValidationReport } from "../src/services/validation.js";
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
      const [teFrom, teTo, tgFrom, tgTo] = params as [
        string,
        string,
        string,
        string,
      ];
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
      const [tgFrom, tgTo, teFrom, teTo] = params as [
        string,
        string,
        string,
        string,
      ];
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
    if (/FROM settings/i.test(sql)) {
      return {};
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
        if (/FROM settings/i.test(sql)) {
          return Promise.resolve({ results: [] });
        }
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

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-23T00:00:00Z";

describe("buildValidationReport", () => {
  it("returns a populated report on an empty database", async () => {
    const env = makeEnv({ tagEvents: [], transferEvents: [] });
    const report = await buildValidationReport(env, FROM, TO);

    expect(report.findings.length).toBeGreaterThanOrEqual(5);
    expect(report.findings.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "pace_chart",
        "isa_leaderboard",
        "agent_leaderboard",
        "hourly_heatmap",
        "quality_funnel",
        "settings_layer",
      ]),
    );
    expect(report.conflict_log.length).toBeGreaterThan(0);
    expect(report.confirmation).toMatch(/single shared transfer definition/i);
  });

  it("echos the active settings snapshot from the defaults", async () => {
    const env = makeEnv({ tagEvents: [], transferEvents: [] });
    const report = await buildValidationReport(env, FROM, TO);
    expect(report.settings.minDailyTransfers).toBe(3);
    expect(report.settings.targetDailyTransfers).toBe(5);
    expect(report.settings.minCallDurationSeconds).toBe(60);
  });

  it("includes the live reconciliation snapshot for the supplied window", async () => {
    const env = makeEnv({
      tagEvents: [
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 1,
          occurred_at: "2026-04-21T10:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          occurred_at: "2026-04-21T11:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          transferred_at: "2026-04-21T10:01:00Z",
          status: "resolved",
          transferred_to_agent_id: 100,
        },
      ],
    });
    const report = await buildValidationReport(env, FROM, TO);
    expect(report.reconciliation.isaGeneratedTotal).toBe(2);
    expect(report.reconciliation.agentReceivedTotal).toBe(1);
    expect(report.reconciliation.netMismatch).toBe(1);
    expect(report.reconciliation.from).toBe(FROM);
    expect(report.reconciliation.to).toBe(TO);
  });

  it("surfaces every finding with status, intent, formula", async () => {
    const env = makeEnv({ tagEvents: [], transferEvents: [] });
    const report = await buildValidationReport(env, FROM, TO);
    for (const f of report.findings) {
      expect(f.id).toMatch(/^[a-z_]+$/);
      expect(["ok", "watch", "todo"]).toContain(f.status);
      expect(f.intent).not.toBe("");
      expect(f.shows).not.toBe("");
      expect(f.formula).not.toBe("");
      expect(Array.isArray(f.caveats)).toBe(true);
    }
  });
});
