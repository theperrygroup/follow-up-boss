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
  deals_pulled: number;
  deals_upserted: number;
  deals_failed: number;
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
  let dealUpserted = 0;
  let dealFailed = 0;

  const appts = await fub
    .listResourceDelta<FubAppointment>("appointments", sinceIso, 500)
    .catch((err) => {
      console.error("sweepFunnelOutcomes: appointments delta failed", err);
      return [] as FubAppointment[];
    });
  for (const a of appts) {
    try {
      await ingestAppointment(env, db, fub, a.id);
      apptUpserted++;
    } catch (err) {
      apptFailed++;
      console.error(`sweepFunnelOutcomes: appointment ${a.id} failed`, err);
    }
  }

  const deals = await fub
    .listResourceDelta<FubDeal>("deals", sinceIso, 500)
    .catch((err) => {
      console.error("sweepFunnelOutcomes: deals delta failed", err);
      return [] as FubDeal[];
    });
  for (const d of deals) {
    try {
      await ingestDeal(env, db, fub, d.id);
      dealUpserted++;
    } catch (err) {
      dealFailed++;
      console.error(`sweepFunnelOutcomes: deal ${d.id} failed`, err);
    }
  }

  return {
    appointments_pulled: appts.length,
    appointments_upserted: apptUpserted,
    appointments_failed: apptFailed,
    deals_pulled: deals.length,
    deals_upserted: dealUpserted,
    deals_failed: dealFailed,
    since_iso: sinceIso,
  };
}
