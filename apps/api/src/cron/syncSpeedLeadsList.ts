import type { Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";

/**
 * Full snapshot of FUB smart-list membership into `speed_leads_list_members`.
 * Runs on the Worker minute cron (see `index.ts`) alongside `sweepMonitoring`.
 */
export async function syncSpeedLeadsList(env: Env): Promise<{
  ran: boolean;
  listId?: number;
  memberCount?: number;
  pages?: number;
  reason?: string;
}> {
  const raw = env.SPEED_LEADS_SMART_LIST_ID?.trim();
  if (!raw) return { ran: false, reason: "no_list_id" };
  const listId = Number.parseInt(raw, 10);
  if (!Number.isFinite(listId) || listId <= 0) {
    return { ran: false, reason: "bad_list_id" };
  }

  const fub = new FubClient(env);
  const { records, pages } = await fub.paginatePeopleByListId(listId, "id,created");
  const ids = [
    ...new Set(
      records
        .map((p) => p.id)
        .filter((id): id is number => typeof id === "number" && Number.isFinite(id)),
    ),
  ];
  const db = new Db(env);
  await db.replaceSpeedLeadsListMembers(listId, ids);
  await db.mergeSpeedLeadsFromSmartList(records);
  return { ran: true, listId, memberCount: ids.length, pages };
}
