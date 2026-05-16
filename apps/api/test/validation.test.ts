/**
 * @file apps/api/test/validation.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (validation.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { buildValidationReport } from "../src/services/validation.js";
import type { Env } from "../src/env.js";

interface TagEvent {
  tag: string;
  fub_person_id: number;
  isa_user_id: number;
  occurred_at: string;
}
interface TransferEvent {
  fub_person_id: number;
  isa_user_id: number;
  transferred_at: string;
  status: "monitoring" | "resolved" | "stale";
  transferred_to_agent_id: number | null;
}
interface IsaRow {
  fub_user_id: number;
  active: 0 | 1;
}

interface State {
  tagEvents: TagEvent[];
  transferEvents: TransferEvent[];
  isas?: IsaRow[];
}

function inWindow(iso: string, fromIso: string, toIso: string): boolean {
  return iso >= fromIso && iso < toIso;
}

function stripSuccessfulTransferCteBinds(params: unknown[]): unknown[] {
  if (params[0] === "ISA_TRANSFER_SUCCESSFUL") return params.slice(1);
  return params;
}

function makeEnv(state: State): Env {
  const inferredIds = new Set<number>();
  for (const e of state.tagEvents) inferredIds.add(e.isa_user_id);
  for (const e of state.transferEvents) inferredIds.add(e.isa_user_id);
  const isas =
    state.isas ??
    [...inferredIds].map((id) => ({
      fub_user_id: id,
      active: 1 as const,
    }));
  const rosterIsaIds = new Set(isas.map((i) => i.fub_user_id));
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );

  function parseInlineIsaFilter(sql: string, alias: "fo" | "te"): Set<number> | null {
    const m = sql.match(new RegExp(`${alias}\\.isa_user_id IN \\(([^)]+)\\)`));
    if (!m?.[1]) return null;
    const ids = m[1]
      .split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((n) => Number.isFinite(n));
    return ids.length > 0 ? new Set(ids) : null;
  }

  function filteredFirstOccurrence(sql: string): TagEvent[] {
    const grouped = new Map<number, TagEvent>();
    for (const e of state.tagEvents) {
      if (e.tag !== "ISA_TRANSFER_SUCCESSFUL") continue;
      const cur = grouped.get(e.fub_person_id);
      if (!cur || e.occurred_at < cur.occurred_at) {
        grouped.set(e.fub_person_id, e);
      }
    }
    const requiresRosterJoinFo =
      /INNER JOIN isas i ON i\.fub_user_id = fo\.isa_user_id/i.test(sql);
    const requiresActiveJoinFo =
      requiresRosterJoinFo && /i\.active = 1/i.test(sql);
    const allowedFoIds = requiresActiveJoinFo ? activeIsaIds : rosterIsaIds;
    const isaFilter = parseInlineIsaFilter(sql, "fo");
    return [...grouped.values()].filter((e) => {
      if (requiresRosterJoinFo && !allowedFoIds.has(e.isa_user_id)) return false;
      if (isaFilter && !isaFilter.has(e.isa_user_id)) return false;
      return true;
    });
  }

  function filteredTransfers(
    sql: string,
    fromIso: string,
    toIso: string,
  ): TransferEvent[] {
    const hasInnerJoinSrc =
      /INNER JOIN isas src ON src\.fub_user_id = te\.isa_user_id/i.test(sql);
    const hasExistsSrc =
      /EXISTS \(SELECT 1 FROM isas src WHERE src\.fub_user_id = te\.isa_user_id/i.test(sql);
    const requiresRosterJoinTe = hasInnerJoinSrc || hasExistsSrc;
    const requiresActiveTe =
      requiresRosterJoinTe && /src\.active = 1/i.test(sql);
    const allowedTeIds = requiresActiveTe ? activeIsaIds : rosterIsaIds;
    const isaFilter = parseInlineIsaFilter(sql, "te");
    return state.transferEvents.filter((te) => {
      if (!inWindow(te.transferred_at, fromIso, toIso)) return false;
      if (requiresRosterJoinTe && !allowedTeIds.has(te.isa_user_id)) return false;
      if (isaFilter && !isaFilter.has(te.isa_user_id)) return false;
      return true;
    });
  }

  function runScalar(sql: string, params: unknown[]): Record<string, unknown> {
    if (
      /SELECT COUNT\(\*\) AS n\s+FROM filtered_first ff\s+WHERE ff\.first_at >= \?/i.test(
        sql,
      )
    ) {
      const p = stripSuccessfulTransferCteBinds(params);
      const from = String(p[p.length - 2] ?? "");
      const to = String(p[p.length - 1] ?? "");
      const n = filteredFirstOccurrence(sql).filter((e) => inWindow(e.occurred_at, from, to))
        .length;
      return { n };
    }
    if (/SUM\(CASE WHEN te\.status = 'resolved'/i.test(sql)) {
      const [from, to] = params as [string, string];
      const inWin = filteredTransfers(sql, from, to);
      return {
        received: inWin.filter(
          (te) => te.status === "resolved" && te.transferred_to_agent_id != null,
        ).length,
        in_flight: inWin.filter((te) => te.status === "monitoring").length,
        stale_unreceived: inWin.filter((te) => te.status === "stale").length,
      };
    }
    if (/FROM filtered_first ff\s+LEFT JOIN transfer_events te/i.test(sql)) {
      const p = stripSuccessfulTransferCteBinds(params);
      const pLen = p.length;
      const k = (pLen - 4) / 2;
      if (!Number.isInteger(k) || k < 0) {
        throw new Error(`unexpected taggedWithout param layout: len=${pLen}`);
      }
      const teFrom = String(p[k]!);
      const teTo = String(p[k + 1]!);
      const ffFrom = String(p[k + 2 + k]!);
      const ffTo = String(p[k + 2 + k + 1]!);
      const tags = filteredFirstOccurrence(sql).filter((e) =>
        inWindow(e.occurred_at, ffFrom, ffTo),
      );
      const transfers = filteredTransfers(sql, teFrom, teTo);
      const n = tags.filter(
        (tg) => !transfers.some((te) => te.fub_person_id === tg.fub_person_id),
      ).length;
      return { n };
    }
    if (/FROM transfer_events te[\s\S]*LEFT JOIN filtered_first ff/i.test(sql)) {
      const p = stripSuccessfulTransferCteBinds(params);
      const pLen = p.length;
      const k = (pLen - 4) / 2;
      if (!Number.isInteger(k) || k < 0) {
        throw new Error(`unexpected receivedWithout param layout: len=${pLen}`);
      }
      const ffFrom = String(p[k]!);
      const ffTo = String(p[k + 1]!);
      const teFrom = String(p[k + 2]!);
      const teTo = String(p[k + 3]!);
      const transfers = filteredTransfers(sql, teFrom, teTo).filter(
        (te) =>
          te.status === "resolved" &&
          te.transferred_to_agent_id != null,
      );
      const tags = filteredFirstOccurrence(sql).filter((tg) =>
        inWindow(tg.occurred_at, ffFrom, ffTo),
      );
      const n = transfers.filter(
        (te) => !tags.some((tg) => tg.fub_person_id === te.fub_person_id),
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
      first() {
        if (
          /AS live_transfer_firsts/.test(sql) &&
          /AS handoff_firsts/.test(sql)
        ) {
          return Promise.resolve({
            live_transfer_firsts: 0,
            handoff_firsts: 0,
          });
        }
        if (
          /COUNT\(DISTINCT fo\.fub_person_id\) AS n/m.test(sql) &&
          /INNER JOIN transfer_events te/m.test(sql)
        ) {
          return Promise.resolve({ n: 0 });
        }
        if (/FROM settings/i.test(sql)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(runScalar(sql, bound));
      },
      all() {
        if (/FROM settings/i.test(sql)) {
          return Promise.resolve({ results: [] });
        }
        if (
          /GROUP BY fo\.isa_user_id/m.test(sql) ||
          /GROUP BY l\.source/m.test(sql) ||
          /GROUP BY l\.last_seen_assigned_user_id/m.test(sql)
        ) {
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
        "transfer_handoff_funnel",
        "transfer_qa_queue_vs_kpi",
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
          isa_user_id: 10,
          occurred_at: "2026-04-21T10:00:00Z",
        },
        {
          tag: "ISA_TRANSFER_SUCCESSFUL",
          fub_person_id: 2,
          isa_user_id: 10,
          occurred_at: "2026-04-21T11:00:00Z",
        },
      ],
      transferEvents: [
        {
          fub_person_id: 1,
          isa_user_id: 10,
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
