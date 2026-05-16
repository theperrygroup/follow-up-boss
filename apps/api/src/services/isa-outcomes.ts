/**
 * @file apps/api/src/services/isa-outcomes.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * "Live transfer activity" (three ISA_TRANSFER_* tags) vs
 * `ISA-HANDOFF` (non–live-transfer completion), for ISA performance review.
 */

import type {
  IsaOutcomesByAssignedUserProxy,
  IsaOutcomesByIsa,
  IsaOutcomesBySource,
  IsaOutcomesResponse,
} from "@fub-isa/shared/types";
import type { Env } from "../env.js";
import { ISA_TAGS } from "@fub-isa/shared/tags";
import {
  type FirstOccurrenceFilter,
  buildCteFragment,
  buildFromClause,
} from "./tag-events-log.js";

const LIVE_SQL = `(
  fo.tag = 'ISA_TRANSFER_SUCCESSFUL' OR
  fo.tag = 'ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE' OR
  fo.tag = 'ISA_TRANSFER_UNSUCCESSFUL'
)`;

function safeRatio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return numerator / denominator;
}

/**
 * `ISA-HANDOFF` first-occurrence in the range where a `transfer_events` row
 * also exists in the same window (likely tagging error vs live transfer).
 */
export async function countHandoffWithTransferEventConflicts(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<number> {
  const cte = buildCteFragment({
    fromIso,
    toIso,
    tag: "ISA-HANDOFF",
  } satisfies FirstOccurrenceFilter);
  const fromClause = buildFromClause(
    { fromIso, toIso },
    { isaIds, joinIsaRoster: true, requireActiveIsa: false },
  );
  // `fromClause.fromSql` already begins with `FROM first_occurrence fo` (+ roster joins).
  // Append the transfer_events join after that fragment — never emit a second `FROM fo`.
  const sql = `
    ${cte.sql}
    SELECT COUNT(DISTINCT fo.fub_person_id) AS n
    ${fromClause.fromSql}
    INNER JOIN transfer_events te
      ON te.fub_person_id = fo.fub_person_id
     AND te.transferred_at >= ?
     AND te.transferred_at < ?
    ${fromClause.whereSql}
  `;
  const params: (string | number)[] = [
    ...cte.binds,
    fromIso,
    toIso,
    ...fromClause.binds,
  ];
  const row = await env.DB.prepare(sql)
    .bind(...params)
    .first<{ n: number | null }>();
  return row?.n ?? 0;
}

export async function computeIsaOutcomes(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<IsaOutcomesResponse> {
  const filter: FirstOccurrenceFilter = { fromIso, toIso, tags: [...ISA_TAGS] };
  const cte = buildCteFragment(filter);
  const fromClause = buildFromClause(
    { fromIso, toIso },
    { isaIds, joinIsaRoster: true, requireActiveIsa: false },
  );
  const baseBinds: (string | number)[] = [...cte.binds, ...fromClause.binds];
  const { fromSql, whereSql } = fromClause;
  const fromWithLead = `${fromSql} LEFT JOIN leads l ON l.fub_person_id = fo.fub_person_id`;

  const totalSql = `
    ${cte.sql}
    SELECT
      SUM(CASE WHEN ${LIVE_SQL} THEN 1 ELSE 0 END) AS live_transfer_firsts,
      SUM(CASE WHEN fo.tag = 'ISA-HANDOFF' THEN 1 ELSE 0 END) AS handoff_firsts
    ${fromSql}
    ${whereSql}
  `;
  const totalRow = await env.DB
    .prepare(totalSql)
    .bind(...baseBinds)
    .first<{
      live_transfer_firsts: number | null;
      handoff_firsts: number | null;
    }>();
  const liveF = totalRow?.live_transfer_firsts ?? 0;
  const handF = totalRow?.handoff_firsts ?? 0;

  const byIsaSql = `
    ${cte.sql}
    SELECT
      fo.isa_user_id AS isa_user_id,
      i.name AS isa_name,
      SUM(CASE WHEN ${LIVE_SQL} THEN 1 ELSE 0 END) AS live_transfer_firsts,
      SUM(CASE WHEN fo.tag = 'ISA-HANDOFF' THEN 1 ELSE 0 END) AS handoff_firsts
    ${fromSql}
    ${whereSql}
    GROUP BY fo.isa_user_id, i.name
    ORDER BY live_transfer_firsts DESC, handoff_firsts DESC
  `;
  const byIsaR = await env.DB
    .prepare(byIsaSql)
    .bind(...baseBinds)
    .all<{
      isa_user_id: number;
      isa_name: string | null;
      live_transfer_firsts: number | null;
      handoff_firsts: number | null;
    }>();
  const by_isa: IsaOutcomesByIsa[] = (byIsaR.results ?? []).map((r) => {
    const live = r.live_transfer_firsts ?? 0;
    const h = r.handoff_firsts ?? 0;
    return {
      isa_user_id: r.isa_user_id,
      isa_name: r.isa_name,
      live_transfer_firsts: live,
      handoff_firsts: h,
      live_to_handoff_ratio: safeRatio(live, h),
    };
  });

  const bySourceSql = `
    ${cte.sql}
    SELECT
      l.source AS source,
      SUM(CASE WHEN ${LIVE_SQL} THEN 1 ELSE 0 END) AS live_transfer_firsts,
      SUM(CASE WHEN fo.tag = 'ISA-HANDOFF' THEN 1 ELSE 0 END) AS handoff_firsts
    ${fromWithLead}
    ${whereSql}
    GROUP BY l.source
    ORDER BY live_transfer_firsts DESC
  `;
  const bySourceR = await env.DB
    .prepare(bySourceSql)
    .bind(...baseBinds)
    .all<{
      source: string | null;
      live_transfer_firsts: number | null;
      handoff_firsts: number | null;
    }>();
  const by_source: IsaOutcomesBySource[] = (bySourceR.results ?? []).map(
    (r) => {
      const live = r.live_transfer_firsts ?? 0;
      const h = r.handoff_firsts ?? 0;
      return {
        source: r.source,
        live_transfer_firsts: live,
        handoff_firsts: h,
        live_to_handoff_ratio: safeRatio(live, h),
      };
    },
  );

  const proxySql = `
    ${cte.sql}
    SELECT
      l.last_seen_assigned_user_id AS last_seen_assigned_user_id,
      a.name AS name,
      COUNT(*) AS handoff_firsts
    ${fromWithLead}
    LEFT JOIN isas a ON a.fub_user_id = l.last_seen_assigned_user_id
    ${whereSql}
     AND fo.tag = 'ISA-HANDOFF'
    GROUP BY l.last_seen_assigned_user_id, a.name
    ORDER BY handoff_firsts DESC
  `;
  const proxyR = await env.DB
    .prepare(proxySql)
    .bind(...baseBinds)
    .all<{
      last_seen_assigned_user_id: number | null;
      name: string | null;
      handoff_firsts: number | null;
    }>();
  const by_assigned_user_proxy: IsaOutcomesByAssignedUserProxy[] = (
    proxyR.results ?? []
  ).map((r) => ({
    last_seen_assigned_user_id: r.last_seen_assigned_user_id,
    name: r.name,
    handoff_firsts: r.handoff_firsts ?? 0,
    is_proxy: true as const,
  }));

  return {
    from: fromIso,
    to: toIso,
    live_transfer_firsts: liveF,
    handoff_firsts: handF,
    live_to_handoff_ratio: safeRatio(liveF, handF),
    by_isa,
    by_source,
    by_assigned_user_proxy,
  };
}
