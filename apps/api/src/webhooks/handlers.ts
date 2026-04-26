import type { Context } from "hono";
import type { AppContext, Env } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient, type FubPerson } from "../services/fub.js";
import { isoPlusMinutes, nowIso } from "../lib/time.js";
import { diffNewIsaTags } from "../lib/tag-diff.js";
import { verifyFubSignature } from "./verify.js";

interface FubWebhookPayload {
  eventId?: string;
  eventCreated?: string;
  event?: string;
  resourceIds?: number[];
  uri?: string;
  [key: string]: unknown;
}

async function settleAll<T>(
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

export async function handlePeopleTagsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "peopleTagsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);
  const dedup = await db.logWebhook({
    event: "peopleTagsCreated",
    eventId: body.eventId ?? null,
    signatureOk,
    body,
  });
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const occurredAt = body.eventCreated ?? nowIso();
  const eventId = body.eventId ?? null;
  const personIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  const result = await settleAll("peopleTagsCreated", personIds, (pid) =>
    processPersonTagsChange(c.env, db, fub, pid, occurredAt, eventId),
  );

  return c.json({ ok: true, ...result });
}

async function processPersonTagsChange(
  env: Env,
  db: Db,
  fub: FubClient,
  fubPersonId: number,
  occurredAt: string,
  eventId: string | null,
): Promise<void> {
  const person = await fub.getPerson(fubPersonId);
  const currentTags = Array.isArray(person.tags) ? person.tags : [];
  const isaUserId =
    typeof person.assignedUserId === "number" ? person.assignedUserId : null;

  const { previousTags } = await db.upsertLeadFromPerson(person);
  await db.upsertIsaFromPerson(person);

  const addedIsaTags = diffNewIsaTags(currentTags, previousTags);

  for (const tag of addedIsaTags) {
    await db.insertTagEvent({
      tag,
      fubPersonId,
      isaUserId,
      occurredAt,
      raw: { eventId, person },
    });

    if (tag === "ISA_TRANSFER_SUCCESSFUL") {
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
  const dedup = await db.logWebhook({
    event: "peopleUpdated",
    eventId: body.eventId ?? null,
    signatureOk,
    body,
  });
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const occurredAt = body.eventCreated ?? nowIso();
  const personIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  const result = await settleAll("peopleUpdated", personIds, (pid) =>
    maybeResolveTransfer(db, fub, pid, occurredAt),
  );

  return c.json({ ok: true, ...result });
}

async function maybeResolveTransfer(
  db: Db,
  fub: FubClient,
  fubPersonId: number,
  occurredAt: string,
): Promise<void> {
  const monitoring = await db.listMonitoringForPerson(fubPersonId);
  if (monitoring.length === 0) {
    const person = await fub.getPerson(fubPersonId).catch(() => null);
    if (person) await db.upsertLeadFromPerson(person);
    return;
  }
  const person = await fub.getPerson(fubPersonId);
  await db.upsertLeadFromPerson(person);

  const newAssignee =
    typeof person.assignedUserId === "number" ? person.assignedUserId : null;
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

export async function handleCallsCreated(
  c: Context<AppContext>,
): Promise<Response> {
  const parsed = await readSignedPayload(c, "callsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);
  const dedup = await db.logWebhook({
    event: "callsCreated",
    eventId: body.eventId ?? null,
    signatureOk,
    body,
  });
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const callIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];
  const fub = new FubClient(c.env);

  const result = await settleAll("callsCreated", callIds, (id) =>
    ingestCall(db, fub, id),
  );

  return c.json({ ok: true, ...result });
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
    recordingUrl: call.recordingUrl ?? null,
    raw: call,
  });
}

