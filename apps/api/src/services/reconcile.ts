/**
 * @file apps/api/src/services/reconcile.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import { fubPersonCreatedUnix } from "../lib/fub-person-created.js";
import { FubClient, type FubPerson } from "./fub.js";
import {
  ISA_TAGS,
  normalizeIsaTag,
  TAG_QUERY_ALIASES,
  type IsaTag,
} from "@fub-isa/shared/tags";
import type { ReconcileResult } from "@fub-isa/shared/types";

/**
 * In-Worker port of `apps/api/scripts/backfill-tag-events.mjs`. Drives a full
 * bidirectional sync of `tag_events` and `tag_event_log` against FUB:
 *
 *   1. Snapshot D1 (`tag_events` index, `leads.tag_state_json`, `isas`,
 *      and existing `tag_event_log` pairs for ISA tags).
 *   2. Paginate `/people?tags=<tag>` for each ISA tag.
 *   3. Apply: ISA upserts, lead upserts (seeding `tag_state_json` only when
 *      the existing value is the default `'[]'` to preserve live webhook
 *      state), tag_events inserts (`ON CONFLICT DO NOTHING` so a real
 *      `eventCreated` is never overwritten by the `lastActivity` proxy),
 *      `tag_event_log` appends for new pairs (so 0008+ date-range KPIs can
 *      see backfilled work; dedupes by `(tag, fub_person_id)` like
 *      `backfill-tag-event-log.mjs` step 2), ghost-row deletes for
 *      `(tag, person)` pairs that D1 has but FUB no longer reports, and a
 *      `tag_state_json` repair for leads whose ghosted tags left stored state
 *      out of sync with FUB.
 *
 * Historical bootstrap of `tag_event_log` from `webhook_log` remains
 * `apps/api/scripts/backfill-tag-event-log.mjs`. This service appends log
 * rows for any `(tag, fub_person_id)` that FUB still shows but the log
 * lacks — including new `tag_events` inserts and legacy `tag_events` rows
 * that pre-date migration 0008.
 *
 * Idempotent and safe to re-run: the `idx_tag_events_tag_person` UNIQUE
 * INDEX (migration 0005) is the storage-layer safety net.
 *
 * Designed to fit inside a single Worker invocation (~30s CPU). Network IO
 * dominates; D1 work is chunked into ≤50-statement batches to stay well
 * under the per-batch limits and to give partial progress visibility in
 * the Cloudflare dashboard. Very large FUB tag populations may need a
 * future cron with `ctx.waitUntil` (see `routes/admin.ts`).
 */

const FUB_FIELDS =
  "id,name,emails,phones,source,sourceId,sourceUrl,assignedUserId,assignedTo,tags,created,updated,lastActivity";

const D1_BATCH_SIZE = 50;

type ProxySource = "lastActivity" | "updated" | "created" | "now";

interface PickedProxy {
  occurredAt: string;
  source: ProxySource;
}

function pickProxy(person: FubPerson): PickedProxy {
  if (typeof person.lastActivity === "string" && person.lastActivity) {
    return { occurredAt: person.lastActivity, source: "lastActivity" };
  }
  if (typeof person.updated === "string" && person.updated) {
    return { occurredAt: person.updated, source: "updated" };
  }
  if (typeof person.created === "string" && person.created) {
    return { occurredAt: person.created, source: "created" };
  }
  return { occurredAt: new Date().toISOString(), source: "now" };
}

function pickPhone(person: FubPerson): string | null {
  return person.phones?.find((p) => p?.value)?.value ?? null;
}

function pickEmail(person: FubPerson): string | null {
  return person.emails?.find((e) => e?.value)?.value ?? null;
}

function tagPersonKey(tag: string, fubPersonId: number): string {
  return `${tag}\t${fubPersonId}`;
}

async function snapshotD1State(env: Env): Promise<{
  existingByTag: Map<string, Set<number>>;
  existingLeadStates: Map<number, string>;
  existingIsaIds: Set<number>;
  existingLogPairs: Set<string>;
  tagEventOccurredAt: Map<string, string>;
}> {
  const inPh = ISA_TAGS.map(() => "?").join(",");
  const [tagEventsRes, leadsRes, isasRes, logRes] = await Promise.all([
    env.DB.prepare(
      `SELECT tag, fub_person_id, occurred_at FROM tag_events`,
    ).all<{
      tag: string;
      fub_person_id: number;
      occurred_at: string;
    }>(),
    env.DB.prepare(`SELECT fub_person_id, tag_state_json FROM leads`).all<{
      fub_person_id: number;
      tag_state_json: string | null;
    }>(),
    env.DB.prepare(`SELECT fub_user_id FROM isas`).all<{
      fub_user_id: number;
    }>(),
    env.DB.prepare(
      `SELECT tag, fub_person_id FROM tag_event_log WHERE tag IN (${inPh})`,
    )
      .bind(...ISA_TAGS)
      .all<{
        tag: string;
        fub_person_id: number;
      }>(),
  ]);

  const existingByTag = new Map<string, Set<number>>();
  const tagEventOccurredAt = new Map<string, string>();
  for (const r of tagEventsRes.results ?? []) {
    let set = existingByTag.get(r.tag);
    if (!set) {
      set = new Set();
      existingByTag.set(r.tag, set);
    }
    set.add(r.fub_person_id);
    tagEventOccurredAt.set(
      tagPersonKey(r.tag, r.fub_person_id),
      r.occurred_at,
    );
  }

  const existingLeadStates = new Map<number, string>();
  for (const r of leadsRes.results ?? []) {
    existingLeadStates.set(r.fub_person_id, r.tag_state_json ?? "[]");
  }

  const existingIsaIds = new Set<number>();
  for (const r of isasRes.results ?? []) {
    existingIsaIds.add(r.fub_user_id);
  }

  const existingLogPairs = new Set<string>();
  for (const r of logRes.results ?? []) {
    existingLogPairs.add(tagPersonKey(r.tag, r.fub_person_id));
  }

  return {
    existingByTag,
    existingLeadStates,
    existingIsaIds,
    existingLogPairs,
    tagEventOccurredAt,
  };
}

interface PersonEntry {
  person: FubPerson;
  isaTags: Set<IsaTag>;
}

async function paginateAllIsaTags(
  fub: FubClient,
): Promise<{ personMap: Map<number, PersonEntry>; fubApiCalls: number }> {
  const personMap = new Map<number, PersonEntry>();
  let fubApiCalls = 0;
  for (const tag of ISA_TAGS) {
    const aliases = TAG_QUERY_ALIASES[tag];
    for (const queryTag of aliases) {
      const { records, pages } = await fub.paginatePeopleByTag(
        queryTag,
        FUB_FIELDS,
      );
      fubApiCalls += pages;
      for (const p of records) {
        const personId = p.id;
        if (!Number.isFinite(personId)) continue;
        const existing = personMap.get(personId);
        if (existing) {
          existing.isaTags.add(tag);
          existing.person = p;
        } else {
          personMap.set(personId, { person: p, isaTags: new Set([tag]) });
        }
      }
    }
  }
  return { personMap, fubApiCalls };
}

async function applyIsaUpserts(
  env: Env,
  personMap: Map<number, PersonEntry>,
  existingIsaIds: Set<number>,
): Promise<number> {
  const seen = new Map<number, string | null>();
  for (const { person } of personMap.values()) {
    const id =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    if (id == null) continue;
    if (existingIsaIds.has(id) || seen.has(id)) continue;
    seen.set(id, person.assignedTo ?? null);
  }
  if (seen.size === 0) return 0;

  const stmts = [];
  for (const [id, name] of seen) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO isas (fub_user_id, name, active)
           VALUES (?, ?, 0)
           ON CONFLICT(fub_user_id) DO UPDATE SET
             name = COALESCE(excluded.name, isas.name)`,
      ).bind(id, name),
    );
  }
  await runBatched(env, stmts);
  return seen.size;
}

async function applyLeadUpserts(
  env: Env,
  personMap: Map<number, PersonEntry>,
  existingLeadStates: Map<number, string>,
): Promise<{ inserted: number; seeded: number; preserved: number }> {
  let inserted = 0;
  let seeded = 0;
  let preserved = 0;
  const stmts = [];
  for (const { person } of personMap.values()) {
    const personId = person.id;
    const phone = pickPhone(person);
    const email = pickEmail(person);
    const leadUrl = person.sourceUrl ?? null;
    const sourceId =
      typeof person.sourceId === "number" ? person.sourceId : null;
    const source = person.source ?? null;
    const assignedUserId =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    const tagsJson = JSON.stringify(
      Array.isArray(person.tags) ? person.tags : [],
    );

    const existing = existingLeadStates.get(personId);
    const existingIsEmpty =
      !existing || existing === "[]" || existing.trim() === "";

    if (existing === undefined) inserted++;
    else if (existingIsEmpty) seeded++;
    else preserved++;

    const fubCreatedUx = fubPersonCreatedUnix(person);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO leads (fub_person_id, phone, email, source, source_id, lead_url, last_seen_assigned_user_id, tag_state_json, updated_at, fub_created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)
           ON CONFLICT(fub_person_id) DO UPDATE SET
             phone = COALESCE(excluded.phone, leads.phone),
             email = COALESCE(excluded.email, leads.email),
             source = COALESCE(excluded.source, leads.source),
             source_id = COALESCE(excluded.source_id, leads.source_id),
             lead_url = COALESCE(excluded.lead_url, leads.lead_url),
             last_seen_assigned_user_id = COALESCE(excluded.last_seen_assigned_user_id, leads.last_seen_assigned_user_id),
             tag_state_json = CASE
               WHEN leads.tag_state_json IS NULL OR leads.tag_state_json = '[]' OR leads.tag_state_json = ''
               THEN excluded.tag_state_json
               ELSE leads.tag_state_json
             END,
             updated_at = excluded.updated_at,
             fub_created_at = COALESCE(leads.fub_created_at, excluded.fub_created_at)`,
      ).bind(
        personId,
        phone,
        email,
        source,
        sourceId,
        leadUrl,
        assignedUserId,
        tagsJson,
        fubCreatedUx,
      ),
    );
  }
  await runBatched(env, stmts);
  return { inserted, seeded, preserved };
}

async function applyGhostsLeadTagStateRepair(
  env: Env,
  ghostsByTag: Record<string, number[]>,
  personMap: Map<number, PersonEntry>,
  existingLeadStates: Map<number, string>,
): Promise<number> {
  const ghostTagsByPerson = new Map<number, Set<string>>();
  for (const [tag, ids] of Object.entries(ghostsByTag)) {
    for (const pid of ids) {
      let s = ghostTagsByPerson.get(pid);
      if (!s) {
        s = new Set();
        ghostTagsByPerson.set(pid, s);
      }
      s.add(tag);
    }
  }
  if (ghostTagsByPerson.size === 0) return 0;

  const stmts: D1PreparedStatement[] = [];
  for (const [pid, ghostTagSet] of ghostTagsByPerson) {
    const entry = personMap.get(pid);
    if (entry) {
      const tags = Array.isArray(entry.person.tags)
        ? entry.person.tags
        : [];
      stmts.push(
        env.DB.prepare(
          `UPDATE leads
             SET tag_state_json = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE fub_person_id = ?`,
        ).bind(JSON.stringify(tags), pid),
      );
    } else {
      const raw = existingLeadStates.get(pid);
      if (raw === undefined) continue;
      let list: string[] = [];
      try {
        const p = JSON.parse(raw);
        list = Array.isArray(p) ? p.map(String) : [];
      } catch {
        list = [];
      }
      const next = list.filter((t) => {
        const c = normalizeIsaTag(t);
        if (c) return !ghostTagSet.has(c);
        return !ghostTagSet.has(t);
      });
      if (next.length === list.length) continue;
      stmts.push(
        env.DB.prepare(
          `UPDATE leads
             SET tag_state_json = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE fub_person_id = ?`,
        ).bind(JSON.stringify(next), pid),
      );
    }
  }
  if (stmts.length === 0) return 0;
  await runBatched(env, stmts);
  return stmts.length;
}

async function applyTagEventReconcile(
  env: Env,
  personMap: Map<number, PersonEntry>,
  existingByTag: Map<string, Set<number>>,
  runStartedAt: string,
  existingLogPairs: Set<string>,
  tagEventOccurredAt: Map<string, string>,
): Promise<{
  candidates: number;
  alreadyPresent: number;
  inserted: number;
  tagEventLogAppended: number;
  ghostsDeleted: number;
  ghostsByTag: Record<string, number[]>;
  proxyHistogram: ReconcileResult["proxyHistogram"];
}> {
  let candidates = 0;
  let alreadyPresent = 0;
  let inserted = 0;
  const proxyHistogram = {
    lastActivity: 0,
    updated: 0,
    created: 0,
    now: 0,
  };

  const fubByTag = new Map<string, Set<number>>();
  for (const tag of ISA_TAGS) fubByTag.set(tag, new Set());

  const insertStmts: D1PreparedStatement[] = [];
  const logStmts: D1PreparedStatement[] = [];
  let tagEventLogAppended = 0;
  for (const { person, isaTags } of personMap.values()) {
    const proxy = pickProxy(person);
    const isaUserId =
      typeof person.assignedUserId === "number"
        ? person.assignedUserId
        : null;
    const personSummary = {
      id: person.id,
      assignedUserId: isaUserId,
      assignedTo: person.assignedTo ?? null,
      created: person.created ?? null,
      updated: person.updated ?? null,
      lastActivity: person.lastActivity ?? null,
      tags: Array.isArray(person.tags) ? person.tags : [],
    };
    for (const tag of isaTags) {
      candidates++;
      fubByTag.get(tag)?.add(person.id);
      const existing = existingByTag.get(tag);
      if (existing && existing.has(person.id)) {
        alreadyPresent++;
        const lp = tagPersonKey(tag, person.id);
        if (!existingLogPairs.has(lp)) {
          existingLogPairs.add(lp);
          tagEventLogAppended++;
          const oa =
            tagEventOccurredAt.get(lp) ?? pickProxy(person).occurredAt;
          const logRaw = JSON.stringify({
            backfill: true,
            backfill_source: "tag_events",
            backfill_run_at: runStartedAt,
            tag_events_occurred_at: oa,
            person_summary: personSummary,
            note: "tag_events row pre-dated tag_event_log; backfilled to align KPIs",
          });
          logStmts.push(
            env.DB.prepare(
              `INSERT INTO tag_event_log (tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json)
                 VALUES (?, ?, ?, ?, NULL, 'backfill_tag_events', ?)`,
            ).bind(tag, person.id, isaUserId, oa, logRaw),
          );
        }
        continue;
      }
      proxyHistogram[proxy.source]++;
      const raw = JSON.stringify({
        backfill: true,
        backfill_source: proxy.source,
        backfill_run_at: runStartedAt,
        person_summary: personSummary,
      });
      insertStmts.push(
        env.DB.prepare(
          `INSERT INTO tag_events (tag, fub_person_id, isa_user_id, occurred_at, raw_json)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(tag, fub_person_id) DO NOTHING`,
        ).bind(tag, person.id, isaUserId, proxy.occurredAt, raw),
      );
      inserted++;

      const lp = tagPersonKey(tag, person.id);
      if (!existingLogPairs.has(lp)) {
        existingLogPairs.add(lp);
        tagEventLogAppended++;
        const logRaw = JSON.stringify({
          backfill: true,
          backfill_source: "tag_events",
          backfill_run_at: runStartedAt,
          tag_events_occurred_at: proxy.occurredAt,
          person_summary: personSummary,
        });
        logStmts.push(
          env.DB.prepare(
            `INSERT INTO tag_event_log (tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json)
               VALUES (?, ?, ?, ?, NULL, 'backfill_tag_events', ?)`,
          ).bind(tag, person.id, isaUserId, proxy.occurredAt, logRaw),
        );
      }
    }
  }

  const ghostsByTag: Record<string, number[]> = {};
  let ghostsDeleted = 0;
  for (const tag of ISA_TAGS) {
    const existing = existingByTag.get(tag);
    if (!existing) continue;
    const fubSet = fubByTag.get(tag) ?? new Set<number>();
    const ghosts: number[] = [];
    for (const pid of existing) {
      if (!fubSet.has(pid)) ghosts.push(pid);
    }
    if (ghosts.length > 0) ghostsByTag[tag] = ghosts;
    ghostsDeleted += ghosts.length;
  }

  const deleteStmts = [];
  for (const [tag, ghosts] of Object.entries(ghostsByTag)) {
    for (const ghostBatch of chunk(ghosts, 50)) {
      const placeholders = ghostBatch.map(() => "?").join(",");
      deleteStmts.push(
        env.DB.prepare(
          `DELETE FROM tag_events WHERE tag = ? AND fub_person_id IN (${placeholders})`,
        ).bind(tag, ...ghostBatch),
      );
    }
  }

  await runBatched(env, insertStmts);
  await runBatched(env, logStmts);
  await runBatched(env, deleteStmts);

  return {
    candidates,
    alreadyPresent,
    inserted,
    tagEventLogAppended,
    ghostsDeleted,
    ghostsByTag,
    proxyHistogram,
  };
}

function chunk<T>(arr: T[], size: number): T[][] {
  if (arr.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function runBatched(
  env: Env,
  stmts: D1PreparedStatement[],
): Promise<void> {
  if (stmts.length === 0) return;
  for (const group of chunk(stmts, D1_BATCH_SIZE)) {
    await env.DB.batch(group);
  }
}

export async function reconcileTagEvents(env: Env): Promise<ReconcileResult> {
  const startedAt = Date.now();
  const runStartedAt = new Date(startedAt).toISOString();

  const fub = new FubClient(env);
  const {
    existingByTag,
    existingLeadStates,
    existingIsaIds,
    existingLogPairs,
    tagEventOccurredAt,
  } = await snapshotD1State(env);
  const { personMap, fubApiCalls } = await paginateAllIsaTags(fub);

  const isasUpserted = await applyIsaUpserts(env, personMap, existingIsaIds);
  const leadResult = await applyLeadUpserts(env, personMap, existingLeadStates);
  const logPairs = new Set(existingLogPairs);
  const tagResult = await applyTagEventReconcile(
    env,
    personMap,
    existingByTag,
    runStartedAt,
    logPairs,
    tagEventOccurredAt,
  );
  const leadsTagStateGhostsRepaired = await applyGhostsLeadTagStateRepair(
    env,
    tagResult.ghostsByTag,
    personMap,
    existingLeadStates,
  );

  return {
    durationMs: Date.now() - startedAt,
    fubApiCalls,
    isasUpserted,
    leadsInserted: leadResult.inserted,
    leadsTagStateSeeded: leadResult.seeded,
    leadsTagStatePreserved: leadResult.preserved,
    leadsTagStateGhostsRepaired,
    tagEventsCandidates: tagResult.candidates,
    tagEventsAlreadyPresent: tagResult.alreadyPresent,
    tagEventsInserted: tagResult.inserted,
    tagEventsGhostsDeleted: tagResult.ghostsDeleted,
    tagEventLogAppended: tagResult.tagEventLogAppended,
    ghostsByTag: tagResult.ghostsByTag,
    proxyHistogram: tagResult.proxyHistogram,
  };
}
