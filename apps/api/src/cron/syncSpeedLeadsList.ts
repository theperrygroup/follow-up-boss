/**
 * @file apps/api/src/cron/syncSpeedLeadsList.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";

/**
 * Gate speed-leads list pagination on the minute cron. Default interval **1**
 * runs every tick; set `SPEED_LEADS_SYNC_INTERVAL_MINUTES` to **N** > 1 to
 * sync only when `floor(scheduledTimeMs / 60_000) % N === 0` (UTC minute buckets).
 */
export function shouldRunSpeedLeadsSync(env: Env, scheduledTimeMs: number): boolean {
  const raw = env.SPEED_LEADS_SYNC_INTERVAL_MINUTES?.trim();
  const parsed = raw ? parseInt(raw, 10) : 1;
  const interval = Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
  if (interval <= 1) return true;
  const minuteBucket = Math.floor(scheduledTimeMs / 60_000);
  return minuteBucket % interval === 0;
}

/**
 * Full snapshot of FUB smart-list membership into `speed_leads_list_members`.
 * Runs on the Worker minute cron (see `index.ts`) alongside `sweepMonitoring`.
 */
export async function syncSpeedLeadsList(env: Env): Promise<{
  ran: boolean;
  listId?: number;
  memberCount?: number;
  /** FUB `/people?listId=` pages fetched (100 rows/page cap). */
  fub_pages?: number;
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
  return { ran: true, listId, memberCount: ids.length, fub_pages: pages };
}
