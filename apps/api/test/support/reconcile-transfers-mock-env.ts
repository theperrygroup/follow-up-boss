/**
 * @file apps/api/test/support/reconcile-transfers-mock-env.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (reconcile-transfers-mock-env.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../../src/env.js";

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
  lead_snapshot_json?: string;
  monitor_until?: string;
}
interface IsaRow {
  fub_user_id: number;
  active: 0 | 1;
}

export interface ReconcileTransfersMockState {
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

export function makeEnv(state: ReconcileTransfersMockState): Env {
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
    if (
      /FROM filtered_first ff\s+LEFT JOIN transfer_events te/i.test(sql) &&
      /SELECT COUNT/i.test(sql)
    ) {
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
    st: ReconcileTransfersMockState,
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

  function gapSelectRows(
    foSql: string,
    params: unknown[],
  ): Array<{
    fub_person_id: number;
    isa_user_id: number;
    first_at: string;
  }> {
    const p = stripSuccessfulTransferCteBinds(params);
    const pLen = p.length;
    const k = (pLen - 4) / 2;
    if (!Number.isInteger(k) || k < 0) {
      throw new Error(`unexpected gap select param layout: len=${pLen}`);
    }
    const foIds = p.slice(0, k) as number[];
    const teFrom = String(p[k]!);
    const teTo = String(p[k + 1]!);
    const teIds = p.slice(k + 2, k + 2 + k) as number[];
    const ffFrom = String(p[k + 2 + k]!);
    const ffTo = String(p[k + 2 + k + 1]!);
    const tags = filteredFirstOccurrence(foSql, foIds).filter((e) =>
      inWindow(e.occurred_at, ffFrom, ffTo),
    );
    const transfers = filteredTransfers(foSql, teFrom, teTo, teIds);
    return tags
      .filter((tg) => !transfers.some((te) => te.fub_person_id === tg.fub_person_id))
      .map((tg) => ({
        fub_person_id: tg.fub_person_id,
        isa_user_id: tg.isa_user_id,
        first_at: tg.occurred_at,
      }))
      .sort((a, b) => a.first_at.localeCompare(b.first_at));
  }

  function applyTransferEventInsert(params: unknown[]): void {
    const [
      fubPersonId,
      isaUserId,
      transferredAt,
      leadSnapshotJson,
      monitorUntil,
    ] = params as [number, number, string, string, string];
    state.transferEvents.push({
      fub_person_id: fubPersonId,
      isa_user_id: isaUserId,
      transferred_at: transferredAt,
      status: "stale",
      transferred_to_agent_id: null,
      lead_snapshot_json: leadSnapshotJson,
      monitor_until: monitorUntil,
    });
  }

  function makeStmt(sql: string): unknown {
    let bound: unknown[] = [];
    const stmt = {
      bind(...params: unknown[]) {
        bound = params;
        return stmt;
      },
      all() {
        if (/INSERT INTO transfer_events\s*\(/i.test(sql)) {
          applyTransferEventInsert(bound);
          return Promise.resolve({ results: [] });
        }
        if (/SELECT ff\.fub_person_id AS fub_person_id/i.test(sql)) {
          return Promise.resolve({ results: gapSelectRows(sql, bound) });
        }
        return Promise.resolve({ results: [runScalar(sql, bound)] });
      },
      first() {
        return Promise.resolve(runScalar(sql, bound));
      },
      run() {
        if (/INSERT INTO transfer_events\s*\(/i.test(sql)) {
          applyTransferEventInsert(bound);
          return Promise.resolve({ meta: { changes: 1 } });
        }
        return Promise.resolve({ meta: { changes: 0 } });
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
        // Match D1: batched statements are executed like `.all()` for reads;
        // using `.run()` here dropped `results` and broke reconcileTransfers tests.
        return Promise.all(stmts.map((s) => s.all()));
      },
    },
    APP_TZ: "UTC",
  } as unknown as Env;
}
