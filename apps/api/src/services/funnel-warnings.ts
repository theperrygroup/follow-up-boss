/**
 * @file apps/api/src/services/funnel-warnings.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Anomaly detection for the Transfer & handoff performance funnel.
 *
 * Each rule produces a `FunnelWarning` whose `count` is the number of
 * offending rows / cohort persons in the supplied `[from, to)` window. The
 * `sample_ids` array carries up to 25 primary keys so the dashboard modal
 * can deep-link directly into FUB without a follow-up fetch.
 *
 * Rules are designed to be cheap (single SQL each) and **silent when
 * everything is healthy** — i.e. no row is emitted for a rule whose count
 * is zero. The dashboard surfaces total `warnings.length` as a pill; click
 * opens a modal listing each rule's `detail` + `sample_ids`.
 */

import type { Env } from "../env.js";
import type {
  FunnelWarning,
  FunnelWarningKind,
  FunnelWarningsResponse,
} from "@fub-isa/shared/types";
import { computeTransferHandoffFunnel } from "./transfer-handoff-funnel.js";

const SAMPLE_LIMIT = 25;

interface WarningCandidate {
  kind: FunnelWarningKind;
  count: number;
  sample_ids: Array<string | number>;
  detail: string;
}

export async function computeFunnelWarnings(
  env: Env,
  fromIso: string,
  toIso: string,
  options: { isaIds?: number[] } = {},
): Promise<FunnelWarningsResponse> {
  const candidates: WarningCandidate[] = [];

  // unmapped_pipeline_stage: deals in range with NULL stage class.
  {
    const r = await env.DB.prepare(
      `SELECT fub_deal_id FROM fub_deals
       WHERE pipeline_stage_class IS NULL
         AND pipeline_stage_id IS NOT NULL
         AND created_at >= ? AND created_at < ?
       ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(fromIso, toIso, SAMPLE_LIMIT)
      .all<{ fub_deal_id: number }>();
    const cnt = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM fub_deals
       WHERE pipeline_stage_class IS NULL
         AND pipeline_stage_id IS NOT NULL
         AND created_at >= ? AND created_at < ?`,
    )
      .bind(fromIso, toIso)
      .first<{ n: number }>();
    if ((cnt?.n ?? 0) > 0) {
      candidates.push({
        kind: "unmapped_pipeline_stage",
        count: cnt!.n,
        sample_ids: (r.results ?? []).map((x) => x.fub_deal_id),
        detail:
          "FUB Deals carry a pipeline_stage_id that is not yet classified. Open Settings → Funnel maps to assign each stage to one of: opportunity / in_contract / inspection_complete / closed_won / closed_lost / reactivated.",
      });
    }
  }

  // unmapped_lead_stage: lead stage events in range with NULL class.
  {
    const cnt = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM lead_stage_events
       WHERE to_stage_class IS NULL
         AND occurred_at >= ? AND occurred_at < ?`,
    )
      .bind(fromIso, toIso)
      .first<{ n: number }>();
    const r = await env.DB.prepare(
      `SELECT id FROM lead_stage_events
       WHERE to_stage_class IS NULL
         AND occurred_at >= ? AND occurred_at < ?
       ORDER BY occurred_at DESC LIMIT ?`,
    )
      .bind(fromIso, toIso, SAMPLE_LIMIT)
      .all<{ id: number }>();
    if ((cnt?.n ?? 0) > 0) {
      candidates.push({
        kind: "unmapped_lead_stage",
        count: cnt!.n,
        sample_ids: (r.results ?? []).map((x) => x.id),
        detail:
          "Lead stage names exist in FUB that have not been mapped to a funnel class. Add a row to lead_stage_map (Settings → Funnel maps).",
      });
    }
  }

  // unmapped_appointment_outcome
  {
    const cnt = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM fub_appointments
       WHERE outcome_class IS NULL
         AND outcome_id IS NOT NULL
         AND created_at >= ? AND created_at < ?`,
    )
      .bind(fromIso, toIso)
      .first<{ n: number }>();
    const r = await env.DB.prepare(
      `SELECT fub_appointment_id FROM fub_appointments
       WHERE outcome_class IS NULL
         AND outcome_id IS NOT NULL
         AND created_at >= ? AND created_at < ?
       ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(fromIso, toIso, SAMPLE_LIMIT)
      .all<{ fub_appointment_id: number }>();
    if ((cnt?.n ?? 0) > 0) {
      candidates.push({
        kind: "unmapped_appointment_outcome",
        count: cnt!.n,
        sample_ids: (r.results ?? []).map((x) => x.fub_appointment_id),
        detail:
          "FUB appointment outcomes exist that aren't classified. Map each outcome_id to one of: set / held / no_show / cancelled.",
      });
    }
  }

  // cohort_without_assignment + negative_funnel_step + commission_without_close
  // require the funnel result for the same window/filter.
  const funnel = await computeTransferHandoffFunnel(env, fromIso, toIso, {
    isaIds: options.isaIds,
    entryKind: "both",
  });

  // cohort_without_assignment
  {
    const entry = funnel.stages.find((s) => s.key === "entered");
    const received = funnel.stages.find((s) => s.key === "received_by_agent");
    if (entry && received) {
      const missing = entry.count - received.count;
      if (missing > 0) {
        candidates.push({
          kind: "cohort_without_assignment",
          count: missing,
          sample_ids: [],
          detail:
            "Cohort persons reached the entry tag but never had a receiving agent assigned within 7d. Verify the FUB transfer/handoff is actually reassigning the lead.",
        });
      }
    }
  }

  // negative_funnel_step
  {
    for (let i = 1; i < funnel.stages.length - 1; i++) {
      const prev = funnel.stages[i - 1]!;
      const cur = funnel.stages[i]!;
      if (cur.count > prev.count) {
        candidates.push({
          kind: "negative_funnel_step",
          count: cur.count - prev.count,
          sample_ids: [cur.key, prev.key],
          detail: `Stage "${cur.label}" has more cohort persons (${cur.count}) than the prior stage "${prev.label}" (${prev.count}). Either ingestion is double-counting a stage or pipeline-class mapping is incorrect.`,
        });
      }
    }
  }

  // stale_webhook_pipeline
  {
    const events = ["appointmentsCreated", "dealsCreated"] as const;
    for (const ev of events) {
      const r = await env.DB.prepare(
        `SELECT MAX(received_at) AS last_at FROM webhook_log WHERE event = ?`,
      )
        .bind(ev)
        .first<{ last_at: string | null }>();
      const lastAt = r?.last_at ? Date.parse(r.last_at) : null;
      const oneDayAgo = Date.now() - 24 * 60 * 60_000;
      if (lastAt == null || lastAt < oneDayAgo) {
        candidates.push({
          kind: "stale_webhook_pipeline",
          count: 1,
          sample_ids: [ev],
          detail: `No ${ev} webhook delivery received in the last 24h. Run register-webhooks.mjs and check FUB integration health.`,
        });
      }
    }
  }

  // commission_without_close
  {
    const cnt = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM fub_deals
       WHERE commission_value > 0
         AND (pipeline_stage_class IS NULL OR pipeline_stage_class != 'closed_won')
         AND updated_at >= ? AND updated_at < ?`,
    )
      .bind(fromIso, toIso)
      .first<{ n: number }>();
    const r = await env.DB.prepare(
      `SELECT fub_deal_id FROM fub_deals
       WHERE commission_value > 0
         AND (pipeline_stage_class IS NULL OR pipeline_stage_class != 'closed_won')
         AND updated_at >= ? AND updated_at < ?
       ORDER BY updated_at DESC LIMIT ?`,
    )
      .bind(fromIso, toIso, SAMPLE_LIMIT)
      .all<{ fub_deal_id: number }>();
    if ((cnt?.n ?? 0) > 0) {
      candidates.push({
        kind: "commission_without_close",
        count: cnt!.n,
        sample_ids: (r.results ?? []).map((x) => x.fub_deal_id),
        detail:
          "Deals with a commission value but no closed_won stage. Either the deal stage map is wrong or someone entered commission early.",
      });
    }
  }

  // close_without_in_contract: cohort persons whose most recent deal is
  // closed_won but never had `in_contract` first. Approximation: count
  // persons in fub_deals with at least one row where pipeline_stage_class
  // = closed_won but no row where pipeline_stage_class = in_contract for
  // the same person, in range.
  {
    const cnt = await env.DB.prepare(
      `SELECT COUNT(DISTINCT fub_person_id) AS n
       FROM fub_deals d
       WHERE d.pipeline_stage_class = 'closed_won'
         AND d.created_at >= ? AND d.created_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM fub_deals d2
           WHERE d2.fub_person_id = d.fub_person_id
             AND d2.pipeline_stage_class = 'in_contract'
         )`,
    )
      .bind(fromIso, toIso)
      .first<{ n: number }>();
    const r = await env.DB.prepare(
      `SELECT DISTINCT fub_person_id FROM fub_deals d
       WHERE d.pipeline_stage_class = 'closed_won'
         AND d.created_at >= ? AND d.created_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM fub_deals d2
           WHERE d2.fub_person_id = d.fub_person_id
             AND d2.pipeline_stage_class = 'in_contract'
         )
       ORDER BY d.created_at DESC LIMIT ?`,
    )
      .bind(fromIso, toIso, SAMPLE_LIMIT)
      .all<{ fub_person_id: number }>();
    if ((cnt?.n ?? 0) > 0) {
      candidates.push({
        kind: "close_without_in_contract",
        count: cnt!.n,
        sample_ids: (r.results ?? []).map((x) => x.fub_person_id),
        detail:
          "Persons reached closed_won without ever passing through in_contract. Pipeline stage map may be missing an in_contract stage, or a deal jumped straight to closed.",
      });
    }
  }

  const warnings: FunnelWarning[] = candidates.map((c) => ({
    kind: c.kind,
    count: c.count,
    sample_ids: c.sample_ids,
    detail: c.detail,
  }));

  return { from: fromIso, to: toIso, warnings };
}
