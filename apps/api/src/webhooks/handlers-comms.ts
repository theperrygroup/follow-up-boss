/**
 * @file apps/api/src/webhooks/handlers-comms.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Context } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient, type FubEvent, type FubTextMessage } from "../services/fub.js";
import { nowIso } from "../lib/time.js";
import { deferWebhookWork, readSignedPayload, settleWebhookBatch } from "./handlers.js";

function normalizeResourceIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const x of raw) {
    if (typeof x === "number" && Number.isFinite(x)) out.push(x);
    else if (typeof x === "string") {
      const n = Number.parseInt(x.trim(), 10);
      if (Number.isFinite(n)) out.push(n);
    }
  }
  return out;
}

/**
 * Outbound email detection for FUB `GET /events/{id}` payloads (`type` field).
 * Excludes opens/clicks/inbound labels; expand {@link OUTBOUND_EMAIL_MARKERS}
 * if production shows additional “sent” phrasing.
 */
const OUTBOUND_EMAIL_MARKERS = ["email sent", "sent email", "outgoing email", "mass email"];

function isOutboundEmailEvent(ev: FubEvent): boolean {
  if (ev.isIncoming === true) return false;
  const t = typeof ev.type === "string" ? ev.type.toLowerCase().trim() : "";
  if (!t) return false;
  if (
    t.includes("received") ||
    t.includes("opened") ||
    t.includes("clicked") ||
    t.includes("inbound") ||
    t.includes("bounce")
  ) {
    return false;
  }
  if (OUTBOUND_EMAIL_MARKERS.some((m) => t.includes(m))) return true;
  return t.includes("email") && (t.includes("sent") || t.includes("send"));
}

function eventOccurredAt(ev: FubEvent): string {
  const c = ev.created;
  return typeof c === "string" && c.length > 0 ? c : nowIso();
}

function textMsgOccurredAt(msg: FubTextMessage): string {
  const c = msg.created;
  return typeof c === "string" && c.length > 0 ? c : nowIso();
}

async function ingestOutboundEmail(db: Db, fub: FubClient, eventId: number): Promise<void> {
  try {
    const ev = await fub.getEvent(eventId);
    if (!isOutboundEmailEvent(ev)) return;
    const userId = typeof ev.userId === "number" ? ev.userId : null;
    if (userId == null) return;
    await db.insertIsaOutboundMessage({
      channel: "email",
      fubResourceId: ev.id ?? eventId,
      isaUserId: userId,
      occurredAt: eventOccurredAt(ev),
      raw: ev,
      direction: "outbound",
      userId,
    });
  } catch (err) {
    console.error("emailsCreated: ingestOutboundEmail side-effect failed", err);
  }
}

async function ingestOutboundSms(db: Db, fub: FubClient, msgId: number): Promise<void> {
  try {
    const msg = await fub.getTextMessage(msgId);
    if (msg.isIncoming === true) return;
    const userId = typeof msg.userId === "number" ? msg.userId : null;
    if (userId == null) return;
    await db.insertIsaOutboundMessage({
      channel: "sms",
      fubResourceId: msg.id ?? msgId,
      isaUserId: userId,
      occurredAt: textMsgOccurredAt(msg),
      raw: msg,
      direction: "outbound",
      userId,
    });
  } catch (err) {
    console.error("textMessagesCreated: ingestOutboundSms side-effect failed", err);
  }
}

export async function handleEmailsCreated(c: Context<AppContext>): Promise<Response> {
  const parsed = await readSignedPayload(c, "emailsCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "emailsCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("emailsCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const ids = normalizeResourceIds(body.resourceIds);
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "emailsCreated",
    settleWebhookBatch(c.env, "emailsCreated", ids, (id) =>
      ingestOutboundEmail(db, fub, id),
    ).then((r) => console.log("emailsCreated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}

export async function handleTextMessagesCreated(c: Context<AppContext>): Promise<Response> {
  const parsed = await readSignedPayload(c, "textMessagesCreated");
  if (!parsed.ok) return c.json({ error: parsed.reason }, parsed.status as 400 | 401);

  const { body, signatureOk } = parsed;
  const db = new Db(c.env);

  let dedup: { duplicate: boolean };
  try {
    dedup = await db.logWebhook({
      event: "textMessagesCreated",
      eventId: body.eventId ?? null,
      signatureOk,
      body,
    });
  } catch (err) {
    console.error("textMessagesCreated logWebhook failed", err);
    dedup = { duplicate: false };
  }
  if (dedup.duplicate) return c.json({ ok: true, deduplicated: true });

  const ids = normalizeResourceIds(body.resourceIds);
  const fub = new FubClient(c.env);
  deferWebhookWork(
    c,
    "textMessagesCreated",
    settleWebhookBatch(c.env, "textMessagesCreated", ids, (id) =>
      ingestOutboundSms(db, fub, id),
    ).then((r) => console.log("textMessagesCreated processed", r)),
  );
  return c.json({ ok: true, queued: true });
}
