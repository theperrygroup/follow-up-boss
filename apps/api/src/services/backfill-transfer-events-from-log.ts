/**
 * @file apps/api/src/services/backfill-transfer-events-from-log.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import type { TransferEventsBackfillResult } from "@fub-isa/shared/types";
import { buildCteFragment } from "./tag-events-log.js";

/**
 * Lists first-in-range `ISA_TRANSFER_SUCCESSFUL` rows (same cohort as
 * `reconcileTransfers` → `taggedWithoutTransferEvent`) that have no
 * `transfer_events` row for the same lead with `transferred_at` in the same
 * window. SQL structure and bind order must stay aligned with
 * `taggedWithoutTransferSql` in `reconcile-transfers.ts`.
 */
function buildGapSelectSql(filterIsaIds: number[], restrictToActiveIsaRoster: boolean) {
  const tagInPlaceholders = filterIsaIds.map(() => "?").join(",");
  const tagIsaClause = tagInPlaceholders
    ? ` AND fo.isa_user_id IN (${tagInPlaceholders})`
    : "";
  const transferInPlaceholders = filterIsaIds.map(() => "?").join(",");
  const transferIsaClause = transferInPlaceholders
    ? ` AND te.isa_user_id IN (${transferInPlaceholders})`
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
      ${
        restrictToActiveIsaRoster
          ? "INNER JOIN isas i ON i.fub_user_id = fo.isa_user_id AND i.active = 1"
          : ""
      }
      WHERE fo.isa_user_id IS NOT NULL
      ${tagIsaClause}
    )
  `;

  const sql = `
    ${filteredFirstCte}
    SELECT ff.fub_person_id AS fub_person_id,
           ff.isa_user_id AS isa_user_id,
           ff.first_at AS first_at
    FROM filtered_first ff
    LEFT JOIN transfer_events te
      ON te.fub_person_id = ff.fub_person_id
     AND te.transferred_at >= ?
     AND te.transferred_at < ?
      ${transferIsaClause}
      ${
        restrictToActiveIsaRoster
          ? "AND EXISTS (SELECT 1 FROM isas src WHERE src.fub_user_id = te.isa_user_id AND src.active = 1)"
          : ""
      }
    WHERE ff.first_at >= ?
      AND ff.first_at < ?
      AND te.id IS NULL
    ORDER BY ff.first_at ASC
  `;

  return { sql, successfulTransferFoCteBinds };
}

function gapQueryBinds(
  successfulTransferFoCteBinds: readonly unknown[],
  filterIsaIds: number[],
  fromIso: string,
  toIso: string,
): unknown[] {
  return [
    ...successfulTransferFoCteBinds,
    ...filterIsaIds,
    fromIso,
    toIso,
    ...filterIsaIds,
    fromIso,
    toIso,
  ];
}

const INSERT_SQL = `
INSERT INTO transfer_events (
  fub_person_id, isa_user_id, transferred_at,
  lead_snapshot_json, monitor_until, status,
  next_check_at, monitor_phase
) VALUES (?, ?, ?, ?, ?, 'stale', NULL, 'primary')
`;

/**
 * Materialize `transfer_events` rows for successful-tag first-occurrences in
 * the range that never opened a monitoring row (historical log / backfill /
 * missed webhook). Rows are inserted as `status = stale` with
 * `monitor_until = transferred_at` so the cron sweep ignores them; QA defaults
 * apply (`qa_status = pending`).
 */
export async function backfillTransferEventsFromTagLog(
  env: Env,
  options: {
    fromIso: string;
    toIso: string;
    isaIds?: number[];
    dryRun?: boolean;
    restrictToActiveIsaRoster?: boolean;
    /** Cap inserts per run (scheduled jobs); does not change dry-run candidate count. */
    maxInserts?: number;
  },
): Promise<TransferEventsBackfillResult> {
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const restrictToActiveIsaRoster = options.restrictToActiveIsaRoster ?? true;
  const dryRun = options.dryRun ?? false;
  const { fromIso, toIso } = options;
  const maxInserts =
    options.maxInserts !== undefined && Number.isFinite(options.maxInserts) && options.maxInserts > 0
      ? Math.floor(options.maxInserts)
      : undefined;

  const { sql, successfulTransferFoCteBinds } = buildGapSelectSql(
    filterIsaIds,
    restrictToActiveIsaRoster,
  );
  const binds = gapQueryBinds(successfulTransferFoCteBinds, filterIsaIds, fromIso, toIso);

  const res = await env.DB.prepare(sql)
    .bind(...binds)
    .all<{ fub_person_id: number; isa_user_id: number; first_at: string }>();
  const candidates = res.results ?? [];
  const candidatesTotal = candidates.length;

  if (dryRun || candidatesTotal === 0) {
    return {
      from: fromIso,
      to: toIso,
      dryRun,
      restrictToActiveIsaRoster,
      candidates: candidatesTotal,
      inserted: 0,
    };
  }

  const toInsert =
    maxInserts !== undefined ? candidates.slice(0, maxInserts) : candidates;
  const truncated = toInsert.length < candidatesTotal;

  const statements = toInsert.map((row) => {
    const snapshot = JSON.stringify({
      source: "backfill_tag_event_log",
      fub_person_id: row.fub_person_id,
    });
    return env.DB.prepare(INSERT_SQL).bind(
      row.fub_person_id,
      row.isa_user_id,
      row.first_at,
      snapshot,
      row.first_at,
    );
  });

  const chunkSize = 45;
  let inserted = 0;
  for (let i = 0; i < statements.length; i += chunkSize) {
    const chunk = statements.slice(i, i + chunkSize);
    await env.DB.batch(chunk);
    inserted += chunk.length;
  }

  return {
    from: fromIso,
    to: toIso,
    dryRun: false,
    restrictToActiveIsaRoster,
    candidates: candidatesTotal,
    inserted,
    ...(truncated ? { truncated: true } : {}),
  };
}
