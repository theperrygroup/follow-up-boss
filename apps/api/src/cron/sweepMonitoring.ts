import type { Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";
import { nowIso } from "../lib/time.js";

const MAX_PER_RUN = 50;

export async function sweepMonitoring(env: Env): Promise<{
  scanned: number;
  resolved: number;
  stale: number;
}> {
  const db = new Db(env);
  const fub = new FubClient(env);

  const expired = await db.listExpiredMonitoring(MAX_PER_RUN);
  let resolved = 0;
  let stale = 0;

  for (const row of expired) {
    try {
      const person = await fub.getPerson(row.fub_person_id);
      await db.upsertLeadFromPerson(person);

      const newAssignee =
        typeof person.assignedUserId === "number" ? person.assignedUserId : null;

      if (newAssignee != null && newAssignee !== row.isa_user_id) {
        await db.resolveTransfer({
          transferId: row.id,
          agentId: newAssignee,
          assignedAt: nowIso(),
        });
        resolved++;
      } else {
        await db.markStale(row.id);
        stale++;
      }
    } catch (err) {
      console.error("sweepMonitoring error", row.id, err);
      await db.markStale(row.id);
      stale++;
    }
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

  return { scanned: expired.length, resolved, stale };
}
