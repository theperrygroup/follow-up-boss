/**
 * @file apps/api/src/webhooks/handlers.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-19
 */

import type { Context } from "hono";
import type { AppContext, Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient, type FubPerson } from "../services/fub.js";
import { isoPlusMinutes, nowIso } from "../lib/time.js";
import { diffNewIsaTags } from "../lib/tag-diff.js";
import {
  isIsaTag,
  type IsaTag,
  normalizeIsaTag,
  normalizeTagListForStorage,
} from "@fub-isa/shared/tags";
import { isUsableRecordingUrl } from "@fub-isa/shared/recording-url";
import { verifyFubSignature } from "./verify.js";
import { creditIsaUserIdForTag } from "../lib/isa-attribution.js";

export interface FubWebhookPayload {
  eventId?: string;
  eventCreated?: string;
  event?: string;
  resourceIds?: number[];
  uri?: string;
  [key: string]: unknown;
}

/**
 * Queue post-response work on the Workers `ExecutionContext.waitUntil`. Falls back
 * to a floating promise when `executionCtx` is absent (e.g. bare `Context`
 * construction in Vitest) so unit tests that only exercise `readSignedPayload`
 * paths stay green.
 */
export function deferWebhookWork(
  c: Context<AppContext>,
  label: string,
  promise: Promise<unknown>,
): void {
  const wrapped = promise.catch((err) =>
    console.error(`${label} background failed`, err),
  );
  try {
    c.executionCtx.waitUntil(wrapped);
  } catch {
    void wrapped;
  }
}

export async function settleAll<T>(
  label: string,
  ids: T[],
  fn: (id: T) => Promise<void>,
): Promise<{ processed: number; failed: number }> {
  const results = await Promise.allSettled(ids.map((id) => fn(id)));
  let failed = 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    if (r.status === "rejected") {
      failed++;
      console.error(`${label} failure id=${String(ids[i])}`, r.reason);
    }
  }
  return { processed: ids.length, failed };
}

/**
 * Bounded-concurrency variant of {@link settleAll}. Same total work and data
 * semantics; caps parallel in-flight handler work when `WEBHOOK_SETTLE_CONCURRENCY`
 * is set (helps avoid FUB 429 bursts on large `resourceIds` batches).
 */
export async function settleAllLimited<T>(
  label: string,
  ids: T[],
  concurrency: number,
  fn: (id: T) => Promise<void>,
): Promise<{ processed: number; failed: number }> {
  if (ids.length === 0) return { processed: 0, failed: 0 };
  const n = Math.min(Math.max(1, Math.floor(concurrency)), ids.length);
  let nextIndex = 0;
  let failed = 0;

  async function runOne(id: T): Promise<void> {
    try {
      await fn(id);
    } catch (err) {
      failed++;
      console.error(`${label} failure id=${String(id)}`, err);
    }
  }

  async function worker(): Promise<void> {
    for (;;) {
      const i = nextIndex++;
      if (i >= ids.length) return;
      await runOne(ids[i]!);
    }
  }

  await Promise.all(Array.from({ length: n }, () => worker()));
  return { processed: ids.length, failed };
}

export function settleWebhookBatch<T>(
  env: Env,
  label: string,
  ids: T[],
  fn: (id: T) => Promise<void>,
): Promise<{ processed: number; failed: number }> {
  const raw = env.WEBHOOK_SETTLE_CONCURRENCY?.trim();
  const conc = raw ? parseInt(raw, 10) : 0;
  if (!Number.isFinite(conc) || conc <= 0) {
    return settleAll(label, ids, fn);
  }
  return settleAllLimited(label, ids, conc, fn);
}

export async function readSignedPayload(
  c: Context<AppContext>,
  expectedEvent: string,
): Promise<
  | { ok: true; body: FubWebhookPayload; raw: string; signatureOk: boolean }
  | { ok: false; status: number; reason: string }
> {
  const raw = await c.req.text();
  const signature =
    c.req.header("FUB-Signature") ??
    c.req.header("fub-signature") ??
    c.req.header("X-FUB-Signature") ??
    c.req.header("x-fub-signature") ??
    null;
  const signatureOk = await verifyFubSignature(c.env, raw, signature);

  if (c.env.ENVIRONMENT === "production" && !signatureOk) {
    return { ok: false, status: 401, reason: "invalid_signature" };
  }

  let body: FubWebhookPayload;
  try {
    body = JSON.parse(raw) as FubWebhookPayload;
  } catch {
    return { ok: false, status: 400, reason: "invalid_json" };
  }

  if (body.event && body.event !== expectedEvent) {
    return { ok: false, status: 400, reason: "event_mismatch" };
  }

  return { ok: true, body, raw, signatureOk };
}

export async function handlePeopleTagsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "peopleTagsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "peopleTagsCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("peopleTagsCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const occurredAt = body.eventCreated ?? nowIso();
  const eventId = body.eventId ?? null;
  const personIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  deferWebhookWork(
    c,
    "peopleTagsCreated",
    settleWebhookBatch(c.env, "peopleTagsCreated", personIds, (pid) =>
      processPersonTagsChange(c.env, db, fub, pid, occurredAt, eventId),
    ).then((r) => console.log("peopleTagsCreated processed", r)),
  );

  return c.json({ ok: true, queued: true });
}

export async function processPersonTagsChange(
  env: Env,
  db: Db,
  fub: FubClient,
  fubPersonId: number,
  occurredAt: string,
  eventId: string | null,
): Promise<void> {
  const person = await fub.getPerson(fubPersonId);
  const rawTagList = Array.isArray(person.tags) ? person.tags : [];
  const assignedUserId =
    typeof person.assignedUserId === "number" ? person.assignedUserId : null;

  const { previousTags, previousAssignedUserId } =
    await db.upsertLeadFromPerson(person);
  await db.upsertIsaFromPerson(person);

  const addedIsaTags = diffNewIsaTags(rawTagList, previousTags);

  // Always append to the event log for every ISA tag the incoming webhook
  // reports the lead currently carries. Unlike `addedIsaTags` below, this
  // is intentionally NOT gated by the tag-state diff: the diff is a
  // state-table optimization (avoid pushing `tag_events.occurred_at`
  // forward unnecessarily), but the log wants the literal truth of every
  // observation. Idempotency vs FUB webhook retries is provided by the
  // partial unique index on `(tag, fub_person_id, event_id)` -- a retried
  // delivery with the same `eventId` becomes a no-op, while a genuine
  // remove-then-readd cycle has a fresh `eventId` and lands as a separate
  // row. Date-range KPIs read this table via `MIN(occurred_at) GROUP BY
  // (tag, fub_person_id)` so re-applies cannot inflate the count: the
  // first observation in the range wins.
  //
  // `creditIsaUserIdForTag` attributes newly added tags to the assignee before
  // this payload (when known) so reassignment to a receiving agent in the
  // same update does not mis-credit ISA production KPIs.
  // Refresh state + log for every ISA tag the lead currently carries.
  //
  // Both `tag_events` (state) and `tag_event_log` (immutable observations)
  // are now updated on every snapshot, not only when the tag is a fresh
  // add. This re-attributes the state row to the current assignee when a
  // lead changes hands between ISAs (otherwise `tag_events.isa_user_id`
  // would remain the original ISA forever, and the Live activity feed
  // would hide the new ISA's work — the bug that affected Roland Mapalad).
  //
  // Safety against stale/out-of-order webhooks is enforced inside
  // `Db.insertTagEvent` via `ON CONFLICT ... WHERE excluded.occurred_at >
  // tag_events.occurred_at`, so older replays cannot regress the state.
  //
  // `tag_event_log` idempotency is provided by the partial unique index
  // on `(tag, fub_person_id, event_id)` — a retried delivery with the
  // same `eventId` is a no-op. Date-range KPIs read the log via
  // `MIN(occurred_at) GROUP BY (tag, fub_person_id)` so re-applies cannot
  // inflate the count: the first observation in the range wins.
  //
  // `creditIsaUserIdForTag` attributes newly-added tags to the assignee
  // before this payload (when known), so reassignment to a receiving
  // agent in the same update does not mis-credit ISA production KPIs.
  const seenIsaTag = new Set<IsaTag>();
  for (const raw of rawTagList) {
    const tag = normalizeIsaTag(raw);
    if (tag == null) continue;
    if (seenIsaTag.has(tag)) continue;
    seenIsaTag.add(tag);
    const isaUserId = creditIsaUserIdForTag(
      tag,
      addedIsaTags,
      previousAssignedUserId,
      assignedUserId,
    );
    await db.appendTagEventLog({
      tag,
      fubPersonId,
      isaUserId,
      occurredAt,
      eventId,
      source: "webhook",
      raw: { eventId, person },
    });
    await db.insertTagEvent({
      tag,
      fubPersonId,
      isaUserId,
      occurredAt,
      raw: { eventId, person },
    });
  }

  // Opening a transfer event must remain gated on `addedIsaTags`: a
  // snapshot-only observation of `ISA_TRANSFER_SUCCESSFUL` (the tag was
  // already on the lead) must not open a duplicate monitor.
  if (addedIsaTags.includes("ISA_TRANSFER_SUCCESSFUL")) {
    const isaUserId = creditIsaUserIdForTag(
      "ISA_TRANSFER_SUCCESSFUL",
      addedIsaTags,
      previousAssignedUserId,
      assignedUserId,
    );
    const monitorMin = parseInt(env.MONITOR_WINDOW_MINUTES || "15", 10);
    await db.openTransferEvent({
      fubPersonId,
      isaUserId,
      transferredAt: occurredAt,
      leadSnapshot: snapshotLead(person),
      monitorUntil: isoPlusMinutes(monitorMin, new Date(occurredAt)),
    });
  }
}

function snapshotLead(person: FubPerson) {
  return {
    id: person.id,
    name: person.name ?? null,
    phone: person.phones?.find((p) => p.value)?.value ?? null,
    email: person.emails?.find((e) => e.value)?.value ?? null,
    source: person.source ?? null,
    sourceUrl: person.sourceUrl ?? null,
    assignedUserId: person.assignedUserId ?? null,
    assignedTo: person.assignedTo ?? null,
    tags: person.tags ?? [],
  };
}

export async function handlePeopleUpdated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "peopleUpdated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "peopleUpdated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("peopleUpdated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const occurredAt = body.eventCreated ?? nowIso();
  const personIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  deferWebhookWork(
    c,
    "peopleUpdated",
    settleWebhookBatch(c.env, "peopleUpdated", personIds, (pid) =>
      maybeResolveTransfer(db, fub, pid, occurredAt),
    ).then((r) => console.log("peopleUpdated processed", r)),
  );

  return c.json({ ok: true, queued: true });
}

async function maybeResolveTransfer(
  db: Db,
  fub: FubClient,
  fubPersonId: number,
  occurredAt: string,
): Promise<void> {
  const monitoring = await db.listMonitoringForPerson(fubPersonId);

  // FUB fetch policy: when a monitor is active we need the new assignee to
  // resolve the transfer, so a fetch failure must surface to settleAll.
  // Otherwise (no active monitor) the fetch is purely a lead-profile refresh
  // plus the subtractive tag-removal diff, both of which can be retried on
  // the next peopleUpdated, so we tolerate a transient fetch failure.
  let person: FubPerson | null;
  if (monitoring.length === 0) {
    person = await fub.getPerson(fubPersonId).catch(() => null);
    if (!person) return;
  } else {
    person = await fub.getPerson(fubPersonId);
  }

  // Snapshot the prior assignee BEFORE upsertLeadProfile rewrites it so we
  // can append an assignment-change row when the value actually moves. The
  // funnel reads the latest row in `lead_assignments` to identify the
  // receiving agent for handoff cohorts (which never have a `transfer_events`
  // row to read `transferred_to_agent_id` from).
  const priorAssignee = await db.getLastSeenAssignedUserId(fubPersonId);

  await db.upsertLeadProfile(person);
  await applyTagRemovalDiff(db, fubPersonId, person);

  const newAssignee =
    typeof person.assignedUserId === "number" ? person.assignedUserId : null;
  if (priorAssignee !== newAssignee) {
    await db
      .appendLeadAssignment({
        fubPersonId,
        assignedUserId: newAssignee,
        previousUserId: priorAssignee,
        changedAt: occurredAt,
        source: "peopleUpdated",
      })
      .catch((err) => {
        console.error("appendLeadAssignment failed", err);
      });
  }

  if (monitoring.length === 0) return;
  if (newAssignee == null) return;

  for (const row of monitoring) {
    if (row.isa_user_id === newAssignee) continue;
    await db.resolveTransfer({
      transferId: row.id,
      agentId: newAssignee,
      assignedAt: occurredAt,
    });
  }
}

/**
 * Subtractive-only tag-state reconciliation triggered by peopleUpdated. FUB
 * does not publish a peopleTagsRemoved webhook, so we detect removals here by
 * diffing the lead's stored tag baseline against the current FUB tag list and
 * deleting whatever is missing.
 *
 * Race-safety vs peopleTagsCreated: this routine never adds tags. If a
 * peopleUpdated and peopleTagsCreated arrive in the same instant for the same
 * lead, the worst case is that we observe `currentTags` already containing
 * the new tag (so `removed = []`, no-op) -- adds remain the sole responsibility
 * of handlePeopleTagsCreated, which keeps the existing 2026-04-26 invariant
 * that peopleUpdated cannot clobber tag_state_json.
 *
 * Exported for unit tests; runtime callers should go through
 * `handlePeopleUpdated` so the signature/dedup gates run first.
 */
export async function applyTagRemovalDiff(
  db: Db,
  fubPersonId: number,
  person: FubPerson,
): Promise<void> {
  const stored = await db.readStoredTags(fubPersonId);
  if (stored.length === 0) return;

  const currentNorm = normalizeTagListForStorage(
    Array.isArray(person.tags) ? person.tags : [],
  );
  const curSet = new Set(currentNorm);
  const stillInFub = (t: string) => {
    const c = normalizeIsaTag(t);
    if (c != null) return curSet.has(c);
    return curSet.has(t);
  };
  const removed = stored.filter((t) => !stillInFub(t));
  if (removed.length === 0) return;
  const newStoredTags = stored.filter(stillInFub);
  const removedIsaTags = removed
    .map((t) => normalizeIsaTag(t))
    .filter((t): t is IsaTag => t != null);

  await db.applyTagRemovals({
    fubPersonId,
    removedIsaTags,
    newStoredTags,
  });
}

export async function handleCallsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "callsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "callsCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("callsCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const callIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  deferWebhookWork(
    c,
    "callsCreated",
    settleWebhookBatch(c.env, "callsCreated", callIds, (id) =>
      ingestCall(db, fub, id),
    ).then((r) => console.log("callsCreated processed", r)),
  );

  return c.json({ ok: true, queued: true });
}

async function ingestCall(
  db: Db,
  fub: FubClient,
  callId: number,
): Promise<void> {
  const call = await fub.getCall(callId);
  const personId = call.personId;
  if (!personId) return;

  const calledAt = call.calledAt ?? call.created ?? nowIso();
  const lookbackIso = new Date(
    new Date(calledAt).getTime() - 60 * 60 * 1000,
  ).toISOString();
  const transfer = await db.findRecentTransferForPerson(personId, lookbackIso);

  await db.upsertCall({
    fubCallId: call.id,
    fubPersonId: personId,
    transferEventId: transfer?.id ?? null,
    calledAt,
    durationSeconds: call.duration ?? 0,
    outcome: call.outcome ?? null,
    isIncoming: Boolean(call.isIncoming),
    recordingUrl:
      typeof call.recordingUrl === "string" && isUsableRecordingUrl(call.recordingUrl)
        ? call.recordingUrl.trim()
        : null,
    raw: call,
  });

  try {
    const t = new Date(calledAt).getTime();
    if (Number.isFinite(t)) {
      await db.setLeadFirstCallTimeIfUnset(personId, Math.floor(t / 1000));
    }
  } catch (err) {
    console.error("callsCreated: first_call_time side-effect failed", err);
  }

  const isaUserId = typeof call.userId === "number" ? call.userId : null;
  if (!call.isIncoming && isaUserId != null) {
    try {
      await db.incrementHourlyStatsFromOutboundCall({
        calledAtIso: calledAt,
        isaUserId,
        durationSeconds: call.duration ?? 0,
      });
    } catch (err) {
      console.error("callsCreated: hourly_stats rollup failed", err);
    }
  }
}

