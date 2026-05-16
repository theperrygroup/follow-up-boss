/**
 * @file apps/api/src/services/reconcile-transfers.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import type { TransferReconciliation } from "@fub-isa/shared/types";
import { countHandoffWithTransferEventConflicts } from "./isa-outcomes.js";
import { buildCteFragment } from "./tag-events-log.js";

/**
 * Compute the ISA-generated vs Agent-received reconciliation for the given
 * window. ISA-generated count comes from the append-only `tag_event_log`
 * (migration 0008) under first-occurrence semantics on the canonical
 * `ISA_TRANSFER_SUCCESSFUL` tag; Agent-received count comes from
 * `transfer_events` resolved with an `agent_id`. They will never match
 * exactly because:
 *
 *  - in-flight monitoring rows have not been resolved yet
 *  - some transfers age past `monitor_until` without an agent (`status='stale'`)
 *  - some tag events pre-date the webhook (no `transfer_events` row)
 *  - some `transfer_events` rows lack a corresponding tag in the window
 *
 * This service surfaces each bucket so the Agent leaderboard footer can
 * show the breakdown and the validation panel can flag the root cause.
 *
 * Implementation notes:
 *  - We pin transfer_events to `transferred_at` (matches the
 *    `/api/stats/leaderboard` agent query) and the tag log to its
 *    first-occurrence-in-range definition so the validation panel
 *    speaks the same language as the user-facing KPIs (including
 *    `buildCteFragment` re-attribution for `ISA_TRANSFER_SUCCESSFUL`).
 *  - The `taggedWithoutTransferEvent` and `receivedWithoutTag` counts
 *    are computed in SQL using LEFT JOINs against the same CTE so a
 *    single batched round-trip suffices.
 */

interface ReconcileTransferOptions {
  isaIds?: number[];
  /**
   * When true: tag/transfer joins also require `isas.active = 1` (matches ISA KPIs).
   * Default true; pass false only for legacy audit comparisons.
   */
  restrictToActiveIsaRoster?: boolean;
}

export async function reconcileTransfers(
  env: Env,
  fromIso: string,
  toIso: string,
  options: ReconcileTransferOptions = {},
): Promise<TransferReconciliation> {
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const restrictToActiveIsaRoster = options.restrictToActiveIsaRoster ?? true;
  const tagInPlaceholders = filterIsaIds.map(() => "?").join(",");
  const tagIsaClause = tagInPlaceholders
    ? ` AND fo.isa_user_id IN (${tagInPlaceholders})`
    : "";
  const transferInPlaceholders = filterIsaIds.map(() => "?").join(",");
  const transferIsaClause = transferInPlaceholders
    ? ` AND te.isa_user_id IN (${transferInPlaceholders})`
    : "";
  const transferRosterJoin = restrictToActiveIsaRoster
    ? "INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1"
    : "";
  const { sql: successfulTransferFoCte, binds: successfulTransferFoCteBinds } =
    buildCteFragment({
      fromIso: "",
      toIso: "",
      tag: "ISA_TRANSFER_SUCCESSFUL",
    });
  const filteredFirstCte = `
    ${successfulTransferFoCte},
    filtered_first AS (
      SELECT fo.tag,
             fo.fub_person_id,
             fo.isa_user_id,
             fo.first_at
      FROM first_occurrence fo
      ${restrictToActiveIsaRoster ? "INNER JOIN isas i ON i.fub_user_id = fo.isa_user_id AND i.active = 1" : ""}
      WHERE fo.isa_user_id IS NOT NULL
      ${tagIsaClause}
    )
  `;

  const tagSql = `
    ${filteredFirstCte}
    SELECT COUNT(*) AS n
    FROM filtered_first ff
    WHERE ff.first_at >= ?
      AND ff.first_at < ?
  `;
  const agentSql = `
    SELECT
      SUM(CASE WHEN te.status = 'resolved' AND te.transferred_to_agent_id IS NOT NULL THEN 1 ELSE 0 END) AS received,
      SUM(CASE WHEN te.status = 'monitoring' THEN 1 ELSE 0 END) AS in_flight,
      SUM(CASE WHEN te.status = 'stale' THEN 1 ELSE 0 END) AS stale_unreceived
    FROM transfer_events te
    ${transferRosterJoin}
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      ${transferIsaClause}
  `;
  // Tagged in window without any transfer_event for the same person inside
  // the same window. The transfer_event lives in a slightly different
  // bucket if monitoring is in flight; matching by person_id within the
  // window avoids both false-positives and missing pre-webhook history.
  const taggedWithoutTransferSql = `
    ${filteredFirstCte}
    SELECT COUNT(*) AS n
    FROM filtered_first ff
    LEFT JOIN transfer_events te
      ON te.fub_person_id = ff.fub_person_id
     AND te.transferred_at >= ?
     AND te.transferred_at < ?
      ${transferIsaClause}
      ${restrictToActiveIsaRoster ? "AND EXISTS (SELECT 1 FROM isas src WHERE src.fub_user_id = te.isa_user_id AND src.active = 1)" : ""}
    WHERE ff.first_at >= ?
      AND ff.first_at < ?
      AND te.id IS NULL
  `;
  const receivedWithoutTagSql = `
    ${filteredFirstCte}
    SELECT COUNT(*) AS n
    FROM transfer_events te
    ${transferRosterJoin}
    LEFT JOIN filtered_first ff
      ON ff.fub_person_id = te.fub_person_id
     AND ff.first_at >= ?
     AND ff.first_at < ?
    WHERE te.status = 'resolved'
      AND te.transferred_to_agent_id IS NOT NULL
      AND te.transferred_at >= ?
      AND te.transferred_at < ?
      ${transferIsaClause}
      AND ff.fub_person_id IS NULL
  `;

  // Single round-trip via D1 batch. The router only awaits one network
  // hop and we keep request count low for the validation panel which
  // re-fetches frequently.
  // Bind order: each query's `?` follow left-to-right in the full SQL; successful-tag
  // CTE binds precede `fo.isa_user_id IN (?,...)` then range params.
  const tagBind = [...successfulTransferFoCteBinds, ...filterIsaIds, fromIso, toIso];
  const agentBind = [fromIso, toIso, ...filterIsaIds];
  const twteBind = [
    ...successfulTransferFoCteBinds,
    ...filterIsaIds,
    fromIso,
    toIso,
    ...filterIsaIds,
    fromIso,
    toIso,
  ];
  const rwtBind = [
    ...successfulTransferFoCteBinds,
    ...filterIsaIds,
    fromIso,
    toIso,
    fromIso,
    toIso,
    ...filterIsaIds,
  ];
  const [batched, handoffWithTransferEventConflicts] = await Promise.all([
    env.DB.batch([
      env.DB.prepare(tagSql).bind(...tagBind),
      env.DB.prepare(agentSql).bind(...agentBind),
      env.DB.prepare(taggedWithoutTransferSql).bind(...twteBind),
      env.DB.prepare(receivedWithoutTagSql).bind(...rwtBind),
    ]),
    countHandoffWithTransferEventConflicts(env, fromIso, toIso, filterIsaIds),
  ]);
  const tagRow = batched[0];
  const agentRow = batched[1];
  const twteRow = batched[2];
  const rwtRow = batched[3];

  const isaGeneratedTotal = readScalar(tagRow, "n");
  const agentResults = ((agentRow?.results ?? []) as unknown) as Array<{
    received: number | null;
    in_flight: number | null;
    stale_unreceived: number | null;
  }>;
  const agentReceivedTotal = agentResults[0]?.received ?? 0;
  const inFlightMonitoring = agentResults[0]?.in_flight ?? 0;
  const staleUnreceived = agentResults[0]?.stale_unreceived ?? 0;
  const taggedWithoutTransferEvent = readScalar(twteRow, "n");
  const receivedWithoutTag = readScalar(rwtRow, "n");

  return {
    from: fromIso,
    to: toIso,
    isaGeneratedTotal,
    agentReceivedTotal,
    inFlightMonitoring,
    staleUnreceived,
    taggedWithoutTransferEvent,
    receivedWithoutTag,
    netMismatch: isaGeneratedTotal - agentReceivedTotal,
    handoffWithTransferEventConflicts,
  };
}

function readScalar(
  result: { results?: unknown[] } | undefined,
  key: string,
): number {
  const row = (result?.results ?? [])[0] as Record<string, unknown> | undefined;
  if (!row) return 0;
  const v = row[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = Number.parseInt(v, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}
