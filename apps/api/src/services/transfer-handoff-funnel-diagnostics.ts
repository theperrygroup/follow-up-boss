/**
 * @file apps/api/src/services/transfer-handoff-funnel-diagnostics.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Diagnostics for the Transfer & handoff performance funnel — counts the
 * source-table rows in range, the map coverage (mapped vs unmapped), and
 * the most-recent webhook timestamps for each contributing event. The
 * `cohort_total*` numbers should match the funnel response for the same
 * range/filter so an operator can verify the pipeline end-to-end.
 */

import type { Env } from "../env.js";
import type { TransferHandoffFunnelDiagnostics } from "@fub-isa/shared/types";
import {
  computeTransferHandoffFunnel,
  TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
} from "./transfer-handoff-funnel.js";

export async function computeTransferHandoffFunnelDiagnostics(
  env: Env,
  fromIso: string,
  toIso: string,
  options: { isaIds?: number[] } = {},
): Promise<TransferHandoffFunnelDiagnostics> {
  const funnel = await computeTransferHandoffFunnel(env, fromIso, toIso, {
    isaIds: options.isaIds,
    entryKind: "both",
  });

  async function countRows(
    sql: string,
    binds: (string | number)[] = [],
  ): Promise<number> {
    const r = await env.DB.prepare(sql)
      .bind(...binds)
      .first<{ n: number | null }>();
    return r?.n ?? 0;
  }

  const [
    apptCnt,
    dealCnt,
    leadStageCnt,
    leadAssignCnt,
    teCnt,
    callCnt,
    pipelineMapTotal,
    pipelineMapUnmapped,
    leadStageMapTotal,
    leadStageMapUnmapped,
    apptOutcomeMapTotal,
    apptOutcomeMapUnmapped,
  ] = await Promise.all([
    countRows(
      `SELECT COUNT(*) AS n FROM fub_appointments WHERE created_at >= ? AND created_at < ?`,
      [fromIso, toIso],
    ),
    countRows(
      `SELECT COUNT(*) AS n FROM fub_deals WHERE created_at >= ? AND created_at < ?`,
      [fromIso, toIso],
    ),
    countRows(
      `SELECT COUNT(*) AS n FROM lead_stage_events WHERE occurred_at >= ? AND occurred_at < ?`,
      [fromIso, toIso],
    ),
    countRows(
      `SELECT COUNT(*) AS n FROM lead_assignments WHERE changed_at >= ? AND changed_at < ?`,
      [fromIso, toIso],
    ),
    countRows(
      `SELECT COUNT(*) AS n FROM transfer_events WHERE transferred_at >= ? AND transferred_at < ?`,
      [fromIso, toIso],
    ),
    countRows(
      `SELECT COUNT(*) AS n FROM calls WHERE called_at >= ? AND called_at < ?`,
      [fromIso, toIso],
    ),
    countRows(`SELECT COUNT(*) AS n FROM pipeline_stage_map`),
    countRows(`SELECT COUNT(*) AS n FROM pipeline_stage_map WHERE stage_class = 'unmapped'`),
    countRows(`SELECT COUNT(*) AS n FROM lead_stage_map`),
    countRows(`SELECT COUNT(*) AS n FROM lead_stage_map WHERE stage_class = 'unmapped'`),
    countRows(`SELECT COUNT(*) AS n FROM appointment_outcome_map`),
    countRows(`SELECT COUNT(*) AS n FROM appointment_outcome_map WHERE outcome_class = 'unmapped'`),
  ]);

  async function newest(event: string): Promise<string | null> {
    const r = await env.DB.prepare(
      `SELECT MAX(received_at) AS last_at FROM webhook_log WHERE event = ?`,
    )
      .bind(event)
      .first<{ last_at: string | null }>();
    return r?.last_at ?? null;
  }
  const [appC, appU, dealC, dealU, stageU] = await Promise.all([
    newest("appointmentsCreated"),
    newest("appointmentsUpdated"),
    newest("dealsCreated"),
    newest("dealsUpdated"),
    newest("peopleStageUpdated"),
  ]);

  return {
    from: fromIso,
    to: toIso,
    cohort_rule: TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
    cohort_total: funnel.cohort_total,
    cohort_total_live: funnel.cohort_total_live,
    cohort_total_handoff: funnel.cohort_total_handoff,
    source_table_rows: {
      fub_appointments: apptCnt,
      fub_deals: dealCnt,
      lead_stage_events: leadStageCnt,
      lead_assignments: leadAssignCnt,
      transfer_events: teCnt,
      calls: callCnt,
    },
    map_coverage: {
      pipeline_stage_map_total: pipelineMapTotal,
      pipeline_stage_map_unmapped: pipelineMapUnmapped,
      lead_stage_map_total: leadStageMapTotal,
      lead_stage_map_unmapped: leadStageMapUnmapped,
      appointment_outcome_map_total: apptOutcomeMapTotal,
      appointment_outcome_map_unmapped: apptOutcomeMapUnmapped,
    },
    webhook_freshness: {
      appointmentsCreated: appC,
      appointmentsUpdated: appU,
      dealsCreated: dealC,
      dealsUpdated: dealU,
      peopleStageUpdated: stageU,
    },
  };
}
