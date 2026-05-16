/**
 * @file apps/api/src/cron/sweepMonitoring.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";
import { isoPlusMinutes, nextCheckDelayMinutes, nowIso } from "../lib/time.js";

const MAX_PER_RUN = 50;
const RECHECK_DELAY_MINUTES = 360;
const PRIMARY_WINDOW_MINUTES = 60;

export async function sweepMonitoring(env: Env): Promise<{
  scanned: number;
  /** One `GET /people/:id` attempt per scanned monitoring row (transfer resolution). */
  fub_get_person_attempts: number;
  resolved: number;
  rescheduled: number;
  recheckScheduled: number;
  stale: number;
  errors: number;
}> {
  const db = new Db(env);
  const fub = new FubClient(env);

  const due = await db.listDueMonitoring(MAX_PER_RUN);
  let resolved = 0;
  let rescheduled = 0;
  let recheckScheduled = 0;
  let stale = 0;
  let errors = 0;

  for (const row of due) {
    const ageMinutes =
      (Date.now() - new Date(row.transferred_at).getTime()) / 60_000;

    let person = null;
    try {
      person = await fub.getPerson(row.fub_person_id);
      await db.upsertLeadProfile(person);
    } catch (err) {
      console.error("sweepMonitoring fetch error", row.id, err);
      errors++;
      const retryDelay = nextCheckDelayMinutes(Math.max(0, ageMinutes));
      await db
        .advanceNextCheck(row.id, isoPlusMinutes(retryDelay))
        .catch((updateErr) =>
          console.error("sweepMonitoring retry-schedule failed", row.id, updateErr),
        );
      continue;
    }

    const newAssignee =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;

    if (newAssignee != null && newAssignee !== row.isa_user_id) {
      await db.resolveTransfer({
        transferId: row.id,
        agentId: newAssignee,
        assignedAt: nowIso(),
      });
      resolved++;
      continue;
    }

    if (row.monitor_phase === "recheck") {
      await db.markStale(row.id);
      stale++;
      continue;
    }

    if (ageMinutes >= PRIMARY_WINDOW_MINUTES) {
      await db.enterRecheckPhase(row.id, isoPlusMinutes(RECHECK_DELAY_MINUTES));
      recheckScheduled++;
      continue;
    }

    const delay = nextCheckDelayMinutes(ageMinutes);
    await db.advanceNextCheck(row.id, isoPlusMinutes(delay));
    rescheduled++;
  }

  if (Math.random() < 1 / 60) {
    const retention = parseInt(env.WEBHOOK_LOG_RETENTION_DAYS ?? "30", 10);
    try {
      const deleted = await db.pruneWebhookLog(retention);
      console.log("pruneWebhookLog", { retention, deleted });
    } catch (err) {
      console.error("pruneWebhookLog error", err);
    }
  }

  return {
    scanned: due.length,
    fub_get_person_attempts: due.length,
    resolved,
    rescheduled,
    recheckScheduled,
    stale,
    errors,
  };
}
