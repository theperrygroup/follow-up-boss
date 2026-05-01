import { describe, expect, it } from "vitest";
import { reconcileTransfers } from "../src/services/reconcile-transfers.js";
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

/** `buildCteFragment({ tag: ISA_TRANSFER_SUCCESSFUL })` prefixes one bind before fo ISA ids. */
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
    if (/^\?|,\?/.test(m[1].replace(/\s/g, "")) || m[1].includes("?")) {
      return null; // production uses bound IN (?,?) — use bind params in the mock
    }
    const ids = m[1]
      .split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((n) => Number.isFinite(n));
    return ids.length > 0 ? new Set(ids) : null;
  }

  function filteredFirstOccurrence(
    sql: string,
    foIsaBind: number[] = [],
  ): TagEvent[] {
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
    const isaFilter =
      foIsaBind.length > 0
        ? new Set(foIsaBind)
        : parseInlineIsaFilter(sql, "fo");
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
    teIsaBind: number[] = [],
  ): TransferEvent[] {
    const hasInnerJoinSrc =
      /INNER JOIN isas src ON src\.fub_user_id = te\.isa_user_id/i.test(sql);
    const hasExistsSrc =
      /EXISTS \(SELECT 1 FROM isas src WHERE src\.fub_user_id = te\.isa_user_id/i.test(sql);
    const requiresRosterJoinTe = hasInnerJoinSrc || hasExistsSrc;
    const requiresActiveTe =
      requiresRosterJoinTe && /src\.active = 1/i.test(sql);
    const allowedTeIds = requiresActiveTe ? activeIsaIds : rosterIsaIds;
    const isaFilter =
      teIsaBind.length > 0
        ? new Set(teIsaBind)
        : parseInlineIsaFilter(sql, "te");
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
      // Binds: [ISA_TRANSFER_SUCCESSFUL?, ...fo.isa IN (?,...), fromIso, toIso]
      const p = stripSuccessfulTransferCteBinds(params);
      const from = String(p[p.length - 2] ?? "");
      const to = String(p[p.length - 1] ?? "");
      const extraIsaParams = p.slice(0, -2) as number[];
      const n = filteredFirstOccurrence(
        sql,
        extraIsaParams,
      ).filter((e) => inWindow(e.occurred_at, from, to)).length;
      return { n };
    }
    if (/SUM\(CASE WHEN te\.status = 'resolved'/i.test(sql)) {
      // Binds: [fromIso, toIso, ...te.isa IN (?,...)]
      const from = String(params[0] ?? "");
      const to = String(params[1] ?? "");
      const inWin = filteredTransfers(
        sql,
        from,
        to,
        (params as number[]).slice(2) as number[],
      );
      return {
        received: inWin.filter(
          (te) => te.status === "resolved" && te.transferred_to_agent_id != null,
        ).length,
        in_flight: inWin.filter((te) => te.status === "monitoring").length,
        stale_unreceived: inWin.filter((te) => te.status === "stale").length,
      };
    }
    if (/FROM filtered_first ff\s+LEFT JOIN transfer_events te/i.test(sql)) {
      // Binds: [ ISA_TRANSFER_SUCCESSFUL?, ...foIds (k), teFrom, teTo, ...teIds (k), ffFrom, ffTo ] — length 2k+4 or 2k+5
      const p = stripSuccessfulTransferCteBinds(params as unknown[]);
      const pLen = p.length;
      const k = (pLen - 4) / 2;
      if (!Number.isInteger(k) || k < 0) {
        throw new Error(`unexpected taggedWithout param layout: len=${pLen}`);
      }
      const foIds = p.slice(0, k) as number[];
      const teFrom = String(p[k]!);
      const teTo = String(p[k + 1]!);
      const teIds = p.slice(k + 2, k + 2 + k) as number[];
      const ffFrom = String(p[k + 2 + k]!);
      const ffTo = String(p[k + 2 + k + 1]!);
      const tags = filteredFirstOccurrence(sql, foIds).filter((e) =>
        inWindow(e.occurred_at, ffFrom, ffTo),
      );
      const transfers = filteredTransfers(sql, teFrom, teTo, teIds);
      const n = tags.filter(
        (tg) =>
          !transfers.some((te) => te.fub_person_id === tg.fub_person_id),
      ).length;
      return { n };
    }
    if (/FROM transfer_events te[\s\S]*LEFT JOIN filtered_first ff/i.test(sql)) {
      // Binds: [ ISA_TRANSFER_SUCCESSFUL?, ...foIds (k), ffFrom, ffTo, teFrom, teTo, ...teIds (k) ]
      const p = stripSuccessfulTransferCteBinds(params as unknown[]);
      const pLen = p.length;
      const k = (pLen - 4) / 2;
      if (!Number.isInteger(k) || k < 0) {
        throw new Error(`unexpected receivedWithout param layout: len=${pLen}`);
      }
      const foIds = p.slice(0, k) as number[];
      const ffFrom = String(p[k]!);
      const ffTo = String(p[k + 1]!);
      const teFrom = String(p[k + 2]!);
      const teTo = String(p[k + 3]!);
      const teIds = p.slice(k + 4) as number[];
      const transfers = filteredTransfers(sql, teFrom, teTo, teIds).filter(
        (te) =>
          te.status === "resolved" && te.transferred_to_agent_id != null,
      );
      const tags = filteredFirstOccurrence(sql, foIds).filter((tg) =>
        inWindow(tg.occurred_at, ffFrom, ffTo),
      );
      const n = transfers.filter(
        (te) => !tags.some((tg) => tg.fub_person_id === te.fub_person_id),
      ).length;
      return { n };
    }
    if (
      sql.includes("COUNT(DISTINCT fo.fub_person_id)") &&
      sql.includes("INNER JOIN transfer_events te")
    ) {
      return mockHandoffTransferConflictCount(
        state,
        sql,
        params as unknown[],
      );
    }
    throw new Error(`unhandled sql: ${sql}`);
  }

  function mockHandoffTransferConflictCount(
    st: State,
    sql: string,
    params: unknown[],
  ): { n: number } {
    const rosterIsaIds = new Set((st.isas ?? []).filter((i) => i.active === 1).map((i) => i.fub_user_id));
    const rosterAnyIds = new Set((st.isas ?? []).map((i) => i.fub_user_id));
    const usesActiveIsa =
      /INNER JOIN isas i ON i\.fub_user_id = fo\.isa_user_id[\s\S]*i\.active = 1/i.test(
        sql,
      );
    const rosterIds = usesActiveIsa ? rosterIsaIds : rosterAnyIds;

    const teFrom = String(params[1] ?? "");
    const teTo = String(params[2] ?? "");
    const foFrom = String(params[3] ?? "");
    const foTo = String(params[4] ?? "");
    const extraIsa = params.slice(5) as number[];
    const isaFilter =
      extraIsa.length > 0 ? new Set(extraIsa.map((x) => Number(x))) : null;

    const handoffMin = new Map<number, TagEvent>();
    for (const e of st.tagEvents) {
      if (e.tag !== "ISA-HANDOFF") continue;
      const cur = handoffMin.get(e.fub_person_id);
      if (!cur || e.occurred_at < cur.occurred_at) {
        handoffMin.set(e.fub_person_id, e);
      }
    }

    let n = 0;
    for (const [, ev] of handoffMin) {
      if (!inWindow(ev.occurred_at, foFrom, foTo)) continue;
      if (!rosterIds.has(ev.isa_user_id)) continue;
      if (isaFilter && !isaFilter.has(ev.isa_user_id)) continue;
      const hasTe = st.transferEvents.some(
        (te) =>
          te.fub_person_id === ev.fub_person_id &&
          inWindow(te.transferred_at, teFrom, teTo) &&
          rosterIds.has(te.isa_user_id) &&
          (!isaFilter || isaFilter.has(te.isa_user_id)),
      );
      if (hasTe) n += 1;
    }
    return { n };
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
      first() {
        return Promise.resolve(runScalar(sql, bound));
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
});
