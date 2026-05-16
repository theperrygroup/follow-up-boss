/**
 * @file apps/api/src/cron/sweepFunnelOutcomes.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Hourly delta backfill for the Transfer & handoff performance funnel.
 *
 * The Worker primarily learns about appointments / deals / lead-stage
 * changes via webhooks. This sweep is a safety net: every hour we ask
 * FUB for everything that has been `updated` since `now() - lookbackMs`
 * (default: 90 minutes, slightly more than the cadence so we never
 * miss a row across the seam) and upsert each into D1. Idempotent
 * because the upsert keys are FUB primary keys.
 */

import type { Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient, type FubAppointment, type FubDeal } from "../services/fub.js";
import { ingestAppointment, ingestDeal } from "../webhooks/handlers-outcomes.js";

const DEFAULT_LOOKBACK_MS = 90 * 60_000;

export interface FunnelOutcomesSweepResult {
  appointments_pulled: number;
  appointments_upserted: number;
  appointments_failed: number;
  /** Rows ingested without `GET /appointments/:id` (list/delta snapshot). */
  appointments_preload_ingests: number;
  /** FUB list pages fetched for the appointments delta (for quota observability). */
  appointments_delta_pages: number;
  deals_pulled: number;
  deals_upserted: number;
  deals_failed: number;
  deals_preload_ingests: number;
  deals_delta_pages: number;
  since_iso: string;
}

export async function sweepFunnelOutcomes(
  env: Env,
  lookbackMs: number = DEFAULT_LOOKBACK_MS,
): Promise<FunnelOutcomesSweepResult> {
  const db = new Db(env);
  const fub = new FubClient(env);
  const sinceIso = new Date(Date.now() - lookbackMs).toISOString();

  let apptUpserted = 0;
  let apptFailed = 0;
  let apptPreload = 0;
  let dealUpserted = 0;
  let dealFailed = 0;
  let dealPreload = 0;

  let apptPages = 0;
  const appts = await fub
    .listResourceDelta<FubAppointment>("appointments", sinceIso, 500)
    .then((r) => {
      apptPages = r.pages;
      return r.records;
    })
    .catch((err) => {
      console.error("sweepFunnelOutcomes: appointments delta failed", err);
      return [] as FubAppointment[];
    });
  for (const a of appts) {
    try {
      const r = await ingestAppointment(env, db, fub, a.id, a);
      apptUpserted++;
      if (r.usedPreload) apptPreload++;
    } catch (err) {
      apptFailed++;
      console.error(`sweepFunnelOutcomes: appointment ${a.id} failed`, err);
    }
  }

  let dealPages = 0;
  const deals = await fub
    .listResourceDelta<FubDeal>("deals", sinceIso, 500)
    .then((r) => {
      dealPages = r.pages;
      return r.records;
    })
    .catch((err) => {
      console.error("sweepFunnelOutcomes: deals delta failed", err);
      return [] as FubDeal[];
    });
  for (const d of deals) {
    try {
      const r = await ingestDeal(env, db, fub, d.id, d);
      dealUpserted++;
      if (r.usedPreload) dealPreload++;
    } catch (err) {
      dealFailed++;
      console.error(`sweepFunnelOutcomes: deal ${d.id} failed`, err);
    }
  }

  return {
    appointments_pulled: appts.length,
    appointments_upserted: apptUpserted,
    appointments_failed: apptFailed,
    appointments_preload_ingests: apptPreload,
    appointments_delta_pages: apptPages,
    deals_pulled: deals.length,
    deals_upserted: dealUpserted,
    deals_failed: dealFailed,
    deals_preload_ingests: dealPreload,
    deals_delta_pages: dealPages,
    since_iso: sinceIso,
  };
}
