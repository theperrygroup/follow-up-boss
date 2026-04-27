import type { Env } from "../env.js";
import type { TransferReconciliation } from "@fub-isa/shared/types";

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
 *    speaks the same language as the user-facing KPIs.
 *  - The `taggedWithoutTransferEvent` and `receivedWithoutTag` counts
 *    are computed in SQL using LEFT JOINs against the same CTE so a
 *    single batched round-trip suffices.
 */
const FIRST_OCCURRENCE_CTE = `
    WITH first_occurrence AS (
      SELECT tag,
             fub_person_id,
             isa_user_id,
             MIN(occurred_at) AS first_at
      FROM tag_event_log
      WHERE tag = 'ISA_TRANSFER_SUCCESSFUL'
      GROUP BY tag, fub_person_id
    )
  `;

export async function reconcileTransfers(
  env: Env,
  fromIso: string,
  toIso: string,
): Promise<TransferReconciliation> {
  const tagSql = `
    ${FIRST_OCCURRENCE_CTE}
    SELECT COUNT(*) AS n
    FROM first_occurrence fo
    WHERE fo.first_at >= ?
      AND fo.first_at < ?
  `;
  const agentSql = `
    SELECT
      SUM(CASE WHEN te.status = 'resolved' AND te.transferred_to_agent_id IS NOT NULL THEN 1 ELSE 0 END) AS received,
      SUM(CASE WHEN te.status = 'monitoring' THEN 1 ELSE 0 END) AS in_flight,
      SUM(CASE WHEN te.status = 'stale' THEN 1 ELSE 0 END) AS stale_unreceived
    FROM transfer_events te
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
  `;
  // Tagged in window without any transfer_event for the same person inside
  // the same window. The transfer_event lives in a slightly different
  // bucket if monitoring is in flight; matching by person_id within the
  // window avoids both false-positives and missing pre-webhook history.
  const taggedWithoutTransferSql = `
    ${FIRST_OCCURRENCE_CTE}
    SELECT COUNT(*) AS n
    FROM first_occurrence fo
    LEFT JOIN transfer_events te
      ON te.fub_person_id = fo.fub_person_id
     AND te.transferred_at >= ?
     AND te.transferred_at < ?
    WHERE fo.first_at >= ?
      AND fo.first_at < ?
      AND te.id IS NULL
  `;
  const receivedWithoutTagSql = `
    ${FIRST_OCCURRENCE_CTE}
    SELECT COUNT(*) AS n
    FROM transfer_events te
    LEFT JOIN first_occurrence fo
      ON fo.fub_person_id = te.fub_person_id
     AND fo.first_at >= ?
     AND fo.first_at < ?
    WHERE te.status = 'resolved'
      AND te.transferred_to_agent_id IS NOT NULL
      AND te.transferred_at >= ?
      AND te.transferred_at < ?
      AND fo.fub_person_id IS NULL
  `;

  // Single round-trip via D1 batch. The router only awaits one network
  // hop and we keep request count low for the validation panel which
  // re-fetches frequently.
  const batched = await env.DB.batch([
    env.DB.prepare(tagSql).bind(fromIso, toIso),
    env.DB.prepare(agentSql).bind(fromIso, toIso),
    env.DB.prepare(taggedWithoutTransferSql).bind(
      fromIso,
      toIso,
      fromIso,
      toIso,
    ),
    env.DB.prepare(receivedWithoutTagSql).bind(fromIso, toIso, fromIso, toIso),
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
