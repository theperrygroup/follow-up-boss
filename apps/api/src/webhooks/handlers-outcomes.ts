/**
 * @file apps/api/src/webhooks/handlers-outcomes.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Context } from "hono";
import type { AppContext, Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient, type FubAppointment, type FubDeal } from "../services/fub.js";
import { nowIso } from "../lib/time.js";
import { verifyFubSignature } from "./verify.js";
import { deferWebhookWork, settleWebhookBatch } from "./handlers.js";

interface FubWebhookPayload {
  eventId?: string;
  eventCreated?: string;
  event?: string;
  resourceIds?: number[];
  uri?: string;
  /** Some FUB stage-change payloads include `previousStage` / `newStage`. */
  previousStage?: string | null;
  newStage?: string | null;
  /** peopleStageUpdated may use a `stage` payload key for the new value. */
  stage?: string | null;
  [key: string]: unknown;
}

async function readSignedPayload(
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

function pickPersonId(o: {
  personId?: number | null;
  personIds?: number[] | null;
}): number | null {
  if (typeof o.personId === "number" && Number.isFinite(o.personId)) return o.personId;
  if (Array.isArray(o.personIds) && o.personIds.length > 0) {
    const id = o.personIds[0];
    if (typeof id === "number" && Number.isFinite(id)) return id;
  }
  return null;
}

function pickStageId(d: FubDeal): number | null {
  if (typeof d.pipelineStageId === "number" && Number.isFinite(d.pipelineStageId)) {
    return d.pipelineStageId;
  }
  if (typeof d.stageId === "number" && Number.isFinite(d.stageId)) {
    return d.stageId;
  }
  return null;
}

/**
 * True when a row from `GET /appointments` (including paged list/delta responses)
 * carries enough fields to run the same upsert path as `GET /appointments/:id`.
 * Follow Up Boss list endpoints return the same resource shape as single-resource
 * GET; we still fall back to GET when a sparse row would force synthetic timestamps.
 */
export function appointmentSnapshotUsable(row: FubAppointment): boolean {
  if (typeof row.id !== "number" || !Number.isFinite(row.id)) return false;
  if (pickPersonId(row) == null) return false;
  const hasStart = typeof row.start === "string" && row.start.length > 0;
  const hasCreated = typeof row.created === "string" && row.created.length > 0;
  return hasStart || hasCreated;
}

/** Same contract as {@link appointmentSnapshotUsable} for deals / `GET /deals`. */
export function dealSnapshotUsable(row: FubDeal): boolean {
  if (typeof row.id !== "number" || !Number.isFinite(row.id)) return false;
  if (pickPersonId(row) == null) return false;
  const hasCreated = typeof row.created === "string" && row.created.length > 0;
  const hasUpdated = typeof row.updated === "string" && row.updated.length > 0;
  return hasCreated || hasUpdated;
}

export async function ingestAppointment(
  _env: Env,
  db: Db,
  fub: FubClient,
  appointmentId: number,
  preload?: FubAppointment | null,
): Promise<{ usedPreload: boolean }> {
  let appt: FubAppointment;
  let usedPreload = false;
  if (
    preload != null &&
    preload.id === appointmentId &&
    appointmentSnapshotUsable(preload)
  ) {
    appt = preload;
    usedPreload = true;
  } else {
    appt = await fub.getAppointment(appointmentId);
  }
  const personId = pickPersonId(appt);
  if (personId == null) {
    console.warn(`appointmentsCreated/Updated: id=${appointmentId} missing personId`);
    return { usedPreload };
  }
  const startsAt = appt.start ?? appt.created ?? nowIso();
  const createdAt = appt.created ?? startsAt;
  const updatedAt = appt.updated ?? createdAt;
  await db.upsertAppointment({
    fubAppointmentId: appt.id,
    fubPersonId: personId,
    typeId: typeof appt.typeId === "number" ? appt.typeId : null,
    outcomeId: typeof appt.outcomeId === "number" ? appt.outcomeId : null,
    startsAt,
    endsAt: appt.end ?? null,
    createdAt,
    updatedAt,
    raw: appt,
  });

  try {
    const endMs = new Date(startsAt).getTime();
    if (!Number.isFinite(endMs)) return { usedPreload };
    const windowStartIso = new Date(endMs - 24 * 60 * 60 * 1000).toISOString();
    const windowEndIso =
      typeof startsAt === "string" && startsAt.length > 0 ? startsAt : new Date(endMs).toISOString();
    const latest = await db.findLatestOutboundCallForPersonInRange(
      personId,
      windowStartIso,
      windowEndIso,
    );
    if (latest != null) {
      await db.setAppointmentAttributedCall(appt.id, latest.fub_call_id);
    }
  } catch (err) {
    console.error("appointmentsCreated/Updated: attributed_call_id side-effect failed", err);
  }

  return { usedPreload };
}

export async function ingestDeal(
  _env: Env,
  db: Db,
  fub: FubClient,
  dealId: number,
  preload?: FubDeal | null,
): Promise<{ usedPreload: boolean }> {
  let deal: FubDeal;
  let usedPreload = false;
  if (preload != null && preload.id === dealId && dealSnapshotUsable(preload)) {
    deal = preload;
    usedPreload = true;
  } else {
    deal = await fub.getDeal(dealId);
  }
  const personId = pickPersonId(deal);
  if (personId == null) {
    console.warn(`dealsCreated/Updated: id=${dealId} missing personId`);
    return { usedPreload };
  }
  const createdAt = deal.created ?? nowIso();
  const updatedAt = deal.updated ?? createdAt;
  await db.upsertDeal({
    fubDealId: deal.id,
    fubPersonId: personId,
    pipelineId: typeof deal.pipelineId === "number" ? deal.pipelineId : null,
    pipelineStageId: pickStageId(deal),
    status: deal.status ?? null,
    commissionValue:
      typeof deal.commissionValue === "number" && Number.isFinite(deal.commissionValue)
        ? deal.commissionValue
        : null,
    closedAt: deal.closedAt ?? null,
    createdAt,
    updatedAt,
    raw: deal,
  });

  return { usedPreload };
}

export async function handleAppointmentsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "appointmentsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);
  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "appointmentsCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("appointmentsCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });
  const ids = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "appointmentsCreated",
    settleWebhookBatch(c.env, "appointmentsCreated", ids, (id) =>
      ingestAppointment(c.env, db, fub, id).then(() => undefined),
    ).then((r) => console.log("appointmentsCreated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}

export async function handleAppointmentsUpdated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "appointmentsUpdated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);
  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "appointmentsUpdated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("appointmentsUpdated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });
  const ids = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "appointmentsUpdated",
    settleWebhookBatch(c.env, "appointmentsUpdated", ids, (id) =>
      ingestAppointment(c.env, db, fub, id).then(() => undefined),
    ).then((r) => console.log("appointmentsUpdated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}

export async function handleDealsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "dealsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);
  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "dealsCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("dealsCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });
  const ids = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "dealsCreated",
    settleWebhookBatch(c.env, "dealsCreated", ids, (id) =>
      ingestDeal(c.env, db, fub, id).then(() => undefined),
    ).then((r) => console.log("dealsCreated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}

export async function handleDealsUpdated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "dealsUpdated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);
  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "dealsUpdated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("dealsUpdated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });
  const ids = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "dealsUpdated",
    settleWebhookBatch(c.env, "dealsUpdated", ids, (id) =>
      ingestDeal(c.env, db, fub, id).then(() => undefined),
    ).then((r) => console.log("dealsUpdated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}

/**
 * `peopleStageUpdated` payloads vary slightly by FUB account; we read the
 * person id from `resourceIds[0]`, then use either the payload's
 * `previousStage` / `newStage` (or `stage`) keys, OR fall back to fetching
 * the lead and reading `stage`. We append one `lead_stage_events` row per
 * resource id so a multi-id payload correctly creates multiple rows.
 */
export async function handlePeopleStageUpdated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "peopleStageUpdated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);
  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "peopleStageUpdated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("peopleStageUpdated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const ids = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);
  const occurredAt = body.eventCreated ?? nowIso();
  const eventId = body.eventId ?? null;
  const fromStageHint = (body.previousStage as string | null) ?? null;
  const toStageHint =
    (body.newStage as string | null) ?? (body.stage as string | null) ?? null;

  deferWebhookWork(
    c,
    "peopleStageUpdated",
    settleWebhookBatch(c.env, "peopleStageUpdated", ids, async (pid) => {
      let toStage = toStageHint;
      const fromStage = fromStageHint;
      if (toStage == null) {
        const person = (await fub.getPerson(pid).catch(() => null)) as
          | { stage?: string | null }
          | null;
        toStage = person?.stage ?? null;
      }
      if (toStage == null) return;
      await db.appendLeadStageEvent({
        fubPersonId: pid,
        fromStage,
        toStage,
        occurredAt,
        eventId: eventId != null ? `${eventId}:${pid}` : null,
        raw: { eventId, body },
      });
    }).then((r) => console.log("peopleStageUpdated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}
