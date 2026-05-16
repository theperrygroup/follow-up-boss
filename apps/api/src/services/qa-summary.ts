/**
 * @file apps/api/src/services/qa-summary.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { AppContext } from "../env.js";
import type { QaSummaryResponse, QaSummaryIsaRow, TransferQaStatus } from "@fub-isa/shared/types";

const STATUSES: TransferQaStatus[] = ["pending", "approved", "rejected"];

/**
 * Quality-review counts for `transfer_events` in a date range, restricted to
 * active roster ISAs (`isas.active = 1`, same contract as KPI / receiving-agent views).
 */
export async function computeQaSummary(
  env: AppContext["Bindings"],
  from: string,
  to: string,
  filterIsaIds: number[],
): Promise<QaSummaryResponse> {
  const baseParams: (string | number)[] = [from, to];
  let isaClause = "";
  if (filterIsaIds.length > 0) {
    const ph = filterIsaIds.map(() => "?").join(",");
    isaClause = ` AND te.isa_user_id IN (${ph})`;
    baseParams.push(...filterIsaIds);
  }

  const totalSql = `
    SELECT te.qa_status AS qa_status, COUNT(*) AS cnt
    FROM transfer_events te
    INNER JOIN isas src
      ON src.fub_user_id = te.isa_user_id AND src.active = 1
    WHERE te.transferred_at >= ? AND te.transferred_at < ?
    ${isaClause}
    GROUP BY te.qa_status
  `;
  const totalRows = await env.DB.prepare(totalSql)
    .bind(...baseParams)
    .all<{ qa_status: string; cnt: number }>();

  const byStatus = new Map<string, number>();
  for (const s of STATUSES) byStatus.set(s, 0);
  for (const r of totalRows.results ?? []) {
    byStatus.set(r.qa_status, r.cnt);
  }
  const pending = byStatus.get("pending") ?? 0;
  const approved = byStatus.get("approved") ?? 0;
  const rejected = byStatus.get("rejected") ?? 0;
  const total = pending + approved + rejected;

  const byIsaSql = `
    SELECT te.isa_user_id AS isa_user_id,
           i.name AS isa_name,
           te.qa_status AS qa_status,
           COUNT(*) AS cnt
    FROM transfer_events te
    INNER JOIN isas i
      ON i.fub_user_id = te.isa_user_id AND i.active = 1
    WHERE te.transferred_at >= ? AND te.transferred_at < ?
    ${isaClause}
    GROUP BY te.isa_user_id, i.name, te.qa_status
  `;
  const byIsaRows = await env.DB.prepare(byIsaSql)
    .bind(...baseParams)
    .all<{ isa_user_id: number; isa_name: string | null; qa_status: string; cnt: number }>();

  const isaMap = new Map<
    number,
    { isa_name: string | null; pending: number; approved: number; rejected: number }
  >();
  for (const r of byIsaRows.results ?? []) {
    let row = isaMap.get(r.isa_user_id);
    if (!row) {
      row = { isa_name: r.isa_name, pending: 0, approved: 0, rejected: 0 };
      isaMap.set(r.isa_user_id, row);
    }
    if (r.qa_status === "pending") row.pending = r.cnt;
    if (r.qa_status === "approved") row.approved = r.cnt;
    if (r.qa_status === "rejected") row.rejected = r.cnt;
  }

  const by_isa: QaSummaryIsaRow[] = [...isaMap.entries()]
    .map(([isa_user_id, v]) => ({
      isa_user_id,
      isa_name: v.isa_name,
      pending: v.pending,
      approved: v.approved,
      rejected: v.rejected,
      total: v.pending + v.approved + v.rejected,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    from,
    to,
    pending,
    approved,
    rejected,
    total,
    by_isa,
  };
}
