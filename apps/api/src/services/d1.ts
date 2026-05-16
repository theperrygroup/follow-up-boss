/**
 * @file apps/api/src/services/d1.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import { fubPersonCreatedUnix } from "../lib/fub-person-created.js";
import type { FubPerson } from "./fub.js";
import { normalizeTagListForStorage, type IsaTag } from "@fub-isa/shared/tags";
import type { TransferQaStatus } from "@fub-isa/shared/types";
import { bucketKey, DEFAULT_APP_TZ } from "../lib/buckets.js";
import { isoPlusMinutes } from "../lib/time.js";

export class Db {
  constructor(private readonly env: Env) {}

  async logWebhook(args: {
    event: string;
    eventId: string | null;
    signatureOk: boolean;
    body: unknown;
  }): Promise<{ duplicate: boolean }> {
    if (args.eventId) {
      const existing = await this.env.DB.prepare(
        `SELECT id FROM webhook_log WHERE event = ? AND event_id = ?`,
      )
        .bind(args.event, args.eventId)
        .first<{ id: number }>();
      if (existing) return { duplicate: true };
    }
    await this.env.DB.prepare(
      `INSERT INTO webhook_log (event, event_id, signature_ok, body_json) VALUES (?, ?, ?, ?)`,
    )
      .bind(
        args.event,
        args.eventId,
        args.signatureOk ? 1 : 0,
        JSON.stringify(args.body),
      )
      .run();
    return { duplicate: false };
  }

  async upsertIsaFromPerson(person: FubPerson): Promise<void> {
    if (!person.assignedUserId) return;
    await this.env.DB.prepare(
      `INSERT INTO isas (fub_user_id, name, active)
       VALUES (?, ?, 0)
       ON CONFLICT(fub_user_id) DO UPDATE SET
         name = COALESCE(excluded.name, isas.name)`,
    )
      .bind(person.assignedUserId, person.assignedTo ?? null)
      .run();
  }

  async upsertIsa(opts: { id: number; name?: string | null; email?: string | null }): Promise<void> {
    await this.env.DB.prepare(
      `INSERT INTO isas (fub_user_id, name, email, active)
       VALUES (?, ?, ?, 0)
       ON CONFLICT(fub_user_id) DO UPDATE SET
         name = COALESCE(excluded.name, isas.name),
         email = COALESCE(excluded.email, isas.email)`,
    )
      .bind(opts.id, opts.name ?? null, opts.email ?? null)
      .run();
  }

  /**
   * Tag-aware lead upsert. Reads the prior `tag_state_json` so callers can
   * compute a tag diff, then overwrites `tag_state_json` with the person's
   * current tag list. Only call this from the `peopleTagsCreated` path —
   * other webhook/cron paths must use {@link upsertLeadProfile} so they do
   * not race with the tag-diff and silently drop newly-applied ISA tags.
   */
  async upsertLeadFromPerson(
    person: FubPerson,
  ): Promise<{ previousTags: string[]; previousAssignedUserId: number | null }> {
    const phone = person.phones?.find((p) => p.value)?.value ?? null;
    const email = person.emails?.find((e) => e.value)?.value ?? null;
    const leadUrl = person.sourceUrl ?? null;
    const sourceId = typeof person.sourceId === "number" ? person.sourceId : null;
    const source = person.source ?? null;
    const assignedUserId =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    const rawTags = Array.isArray(person.tags) ? person.tags : [];
    const currentTags = normalizeTagListForStorage(rawTags);

    const prevRow = await this.env.DB.prepare(
      `SELECT tag_state_json, last_seen_assigned_user_id FROM leads WHERE fub_person_id = ?`,
    )
      .bind(person.id)
      .first<{ tag_state_json: string; last_seen_assigned_user_id: number | null }>();

    let previousTags: string[] = [];
    if (prevRow?.tag_state_json) {
      try {
        const parsed = JSON.parse(prevRow.tag_state_json);
        if (Array.isArray(parsed)) {
          previousTags = normalizeTagListForStorage(parsed.map(String));
        }
      } catch {
        previousTags = [];
      }
    }

    const createdAtUnix = Math.floor(Date.now() / 1000);
    const fubCreatedUx = fubPersonCreatedUnix(person);
    await this.env.DB.prepare(
      `INSERT INTO leads (fub_person_id, phone, email, source, source_id, lead_url, last_seen_assigned_user_id, tag_state_json, updated_at, created_at, fub_created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?)
       ON CONFLICT(fub_person_id) DO UPDATE SET
         phone = COALESCE(excluded.phone, leads.phone),
         email = COALESCE(excluded.email, leads.email),
         source = COALESCE(excluded.source, leads.source),
         source_id = COALESCE(excluded.source_id, leads.source_id),
         lead_url = COALESCE(excluded.lead_url, leads.lead_url),
         last_seen_assigned_user_id = excluded.last_seen_assigned_user_id,
         tag_state_json = excluded.tag_state_json,
         updated_at = excluded.updated_at,
         created_at = COALESCE(leads.created_at, excluded.created_at),
         fub_created_at = COALESCE(leads.fub_created_at, excluded.fub_created_at)`,
    )
      .bind(
        person.id,
        phone,
        email,
        source,
        sourceId,
        leadUrl,
        assignedUserId,
        JSON.stringify(currentTags),
        createdAtUnix,
        fubCreatedUx,
      )
      .run();

    const previousAssignedUserId =
      typeof prevRow?.last_seen_assigned_user_id === "number"
        ? prevRow.last_seen_assigned_user_id
        : null;

    return { previousTags, previousAssignedUserId };
  }

  /**
   * Profile-only lead upsert. Refreshes phone / email / source / assignment
   * fields without touching `tag_state_json`, so a `peopleUpdated` webhook
   * (or the monitoring sweep) can land out-of-order with `peopleTagsCreated`
   * without invalidating the tag-diff baseline. New rows are seeded with the
   * default empty tag list `'[]'`; existing rows preserve their stored tag
   * state.
   */
  async upsertLeadProfile(person: FubPerson): Promise<void> {
    const phone = person.phones?.find((p) => p.value)?.value ?? null;
    const email = person.emails?.find((e) => e.value)?.value ?? null;
    const leadUrl = person.sourceUrl ?? null;
    const sourceId = typeof person.sourceId === "number" ? person.sourceId : null;
    const source = person.source ?? null;
    const assignedUserId =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;

    const createdAtUnix = Math.floor(Date.now() / 1000);
    const fubCreatedUx = fubPersonCreatedUnix(person);
    await this.env.DB.prepare(
      `INSERT INTO leads (fub_person_id, phone, email, source, source_id, lead_url, last_seen_assigned_user_id, tag_state_json, updated_at, created_at, fub_created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?)
       ON CONFLICT(fub_person_id) DO UPDATE SET
         phone = COALESCE(excluded.phone, leads.phone),
         email = COALESCE(excluded.email, leads.email),
         source = COALESCE(excluded.source, leads.source),
         source_id = COALESCE(excluded.source_id, leads.source_id),
         lead_url = COALESCE(excluded.lead_url, leads.lead_url),
         last_seen_assigned_user_id = excluded.last_seen_assigned_user_id,
         updated_at = excluded.updated_at,
         created_at = COALESCE(leads.created_at, excluded.created_at),
         fub_created_at = COALESCE(leads.fub_created_at, excluded.fub_created_at)`,
    )
      .bind(
        person.id,
        phone,
        email,
        source,
        sourceId,
        leadUrl,
        assignedUserId,
        createdAtUnix,
        fubCreatedUx,
      )
      .run();
  }

  /**
   * Replace all membership rows for a smart list (full snapshot from FUB).
   * Chunked to stay under D1 bound-parameter limits.
   */
  async replaceSpeedLeadsListMembers(listId: number, personIds: readonly number[]): Promise<void> {
    const uniquePersonIds = [...new Set(personIds)];
    const syncedAt = Math.floor(Date.now() / 1000);
    await this.env.DB.prepare(`DELETE FROM speed_leads_list_members WHERE list_id = ?`).bind(listId).run();

    const chunkSize = 30;
    for (let i = 0; i < uniquePersonIds.length; i += chunkSize) {
      const chunk = uniquePersonIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "(?,?,?)").join(", ");
      const sql = `INSERT INTO speed_leads_list_members (fub_person_id, list_id, synced_at) VALUES ${placeholders}`;
      const binds: number[] = [];
      for (const id of chunk) {
        binds.push(id, listId, syncedAt);
      }
      await this.env.DB.prepare(sql).bind(...binds).run();
    }
  }

  /**
   * Ensures a `leads` row exists for smart-list members and fills **`fub_created_at`**
   * from FUB **`created`** when still NULL — so speed-to-lead can see people who hit
   * the queue before any ISA webhook touched them.
   */
  async mergeSpeedLeadsFromSmartList(people: readonly FubPerson[]): Promise<void> {
    const nowUx = Math.floor(Date.now() / 1000);
    const BATCH = 50;
    let batch: D1PreparedStatement[] = [];

    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      await this.env.DB.batch(batch);
      batch = [];
    };

    for (const p of people) {
      if (typeof p.id !== "number" || !Number.isFinite(p.id)) continue;
      const fubUx = fubPersonCreatedUnix(p);
      const ingestUx = fubUx ?? nowUx;
      batch.push(
        this.env.DB.prepare(
          `INSERT INTO leads (
             fub_person_id, phone, email, source, source_id, lead_url,
             last_seen_assigned_user_id, tag_state_json, updated_at, created_at, fub_created_at
           )
           VALUES (?, NULL, NULL, NULL, NULL, NULL, NULL, '[]',
                   strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?)
           ON CONFLICT(fub_person_id) DO UPDATE SET
             fub_created_at = COALESCE(leads.fub_created_at, excluded.fub_created_at),
             updated_at = excluded.updated_at`,
        ).bind(p.id, ingestUx, fubUx),
      );
      if (batch.length >= BATCH) await flush();
    }
    await flush();
  }

  /**
   * Returns the lead's currently-stored tag list (parsed from
   * `tag_state_json`). An empty array is returned when the row does not
   * exist or the stored value is missing / malformed. Callers that need to
   * mutate the stored list should use {@link applyTagRemovals} so the
   * subtractive-only invariant documented in `handlePeopleUpdated` is
   * preserved.
   */
  async readStoredTags(fubPersonId: number): Promise<string[]> {
    const row = await this.env.DB.prepare(
      `SELECT tag_state_json FROM leads WHERE fub_person_id = ?`,
    )
      .bind(fubPersonId)
      .first<{ tag_state_json: string }>();
    if (!row?.tag_state_json) return [];
    try {
      const parsed = JSON.parse(row.tag_state_json);
      return Array.isArray(parsed)
        ? normalizeTagListForStorage(parsed.map(String))
        : [];
    } catch {
      return [];
    }
  }

  /**
   * Subtractive tag-state mutation triggered by `peopleUpdated` when one or
   * more tags disappeared from FUB. Caller is responsible for computing
   * `newStoredTags` as a strict subset of the prior stored value -- this
   * method must never be used to add tags, otherwise the race protection
   * documented for `upsertLeadProfile` (2026-04-26 decisions entry) is
   * broken. The matching `tag_events` rows for the removed ISA tags are
   * deleted in the same D1 batch so the dashboard count stays aligned with
   * FUB without an interim window where one mutation has landed but the
   * other has not.
   */
  async applyTagRemovals(args: {
    fubPersonId: number;
    removedIsaTags: IsaTag[];
    newStoredTags: string[];
  }): Promise<void> {
    const stmts = [
      this.env.DB.prepare(
        `UPDATE leads
           SET tag_state_json = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE fub_person_id = ?`,
      ).bind(JSON.stringify(args.newStoredTags), args.fubPersonId),
    ];
    for (const tag of args.removedIsaTags) {
      stmts.push(
        this.env.DB.prepare(
          `DELETE FROM tag_events WHERE tag = ? AND fub_person_id = ?`,
        ).bind(tag, args.fubPersonId),
      );
    }
    await this.env.DB.batch(stmts);
  }

  /**
   * Idempotent tag-event insert. The (tag, fub_person_id) pair is enforced
   * unique by `idx_tag_events_tag_person` (migration 0005), so concurrent
   * webhook deliveries and historical backfill cannot create duplicates.
   *
   * On conflict we upgrade `occurred_at` only when the incoming event is
   * strictly later, so a re-fire reflects the most recent application date
   * but a backfill's `lastActivity` proxy can never overwrite a real
   * webhook `eventCreated` timestamp.
   */
  async insertTagEvent(args: {
    tag: IsaTag;
    fubPersonId: number;
    isaUserId: number | null;
    occurredAt: string;
    raw: unknown;
  }): Promise<void> {
    await this.env.DB.prepare(
      `INSERT INTO tag_events (tag, fub_person_id, isa_user_id, occurred_at, raw_json)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(tag, fub_person_id) DO UPDATE SET
         occurred_at = excluded.occurred_at,
         isa_user_id = excluded.isa_user_id,
         raw_json    = excluded.raw_json
       WHERE excluded.occurred_at > tag_events.occurred_at`,
    )
      .bind(
        args.tag,
        args.fubPersonId,
        args.isaUserId,
        args.occurredAt,
        JSON.stringify(args.raw),
      )
      .run();
  }

  /**
   * Append-only event-log row for the `tag_event_log` table introduced in
   * migration 0008. Unlike {@link insertTagEvent}, this is the immutable
   * truth-of-record for "the Worker observed this lead carrying this tag
   * at this moment", and is the sole source for date-range KPIs that need
   * first-application semantics.
   *
   * Idempotency is provided by the partial unique
   * `uq_tel_event_id (tag, fub_person_id, event_id) WHERE event_id IS NOT NULL`:
   * SQLite/D1 require the same `WHERE event_id IS NOT NULL` on `ON CONFLICT`
   * when upserting against a partial unique index — omitting it yields
   * `SQLITE_ERROR: ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint`.
   * a FUB webhook retry with the same `eventId` becomes a no-op, while a
   * remove-then-readd cycle (which has a fresh `eventId`) lands as a
   * separate row -- as a real event log requires. Backfill rows pass
   * `eventId = null` and so are not deduped by this index; the backfill
   * script is responsible for its own pre-check (it skips
   * `(tag, fub_person_id, occurred_at)` triples it has already seen).
   *
   * `source` discriminates webhook-time appends from the two backfill
   * paths so dashboards / audits can quote "first application" with the
   * right level of confidence.
   */
  async appendTagEventLog(args: {
    tag: IsaTag;
    fubPersonId: number;
    isaUserId: number | null;
    occurredAt: string;
    eventId: string | null;
    source: "webhook" | "backfill_webhook_log" | "backfill_tag_events";
    raw: unknown;
  }): Promise<void> {
    await this.env.DB.prepare(
      `INSERT INTO tag_event_log (tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tag, fub_person_id, event_id) WHERE event_id IS NOT NULL DO NOTHING`,
    )
      .bind(
        args.tag,
        args.fubPersonId,
        args.isaUserId,
        args.occurredAt,
        args.eventId,
        args.source,
        JSON.stringify(args.raw),
      )
      .run();
  }

  async openTransferEvent(args: {
    fubPersonId: number;
    isaUserId: number | null;
    transferredAt: string;
    leadSnapshot: unknown;
    monitorUntil: string;
  }): Promise<number> {
    const firstCheckAt = isoPlusMinutes(1, new Date(args.transferredAt));
    const result = await this.env.DB.prepare(
      `INSERT INTO transfer_events (
         fub_person_id, isa_user_id, transferred_at,
         lead_snapshot_json, monitor_until, next_check_at, monitor_phase
       )
       VALUES (?, ?, ?, ?, ?, ?, 'primary')
       RETURNING id`,
    )
      .bind(
        args.fubPersonId,
        args.isaUserId,
        args.transferredAt,
        JSON.stringify(args.leadSnapshot),
        args.monitorUntil,
        firstCheckAt,
      )
      .first<{ id: number }>();
    if (!result) throw new Error("Failed to insert transfer_events row");

    if (args.isaUserId != null) {
      try {
        await this.incrementHourlyStatsTransfer({
          transferredAtIso: args.transferredAt,
          isaUserId: args.isaUserId,
        });
      } catch (err) {
        console.error("hourly_stats transfer rollup failed", err);
      }
    }

    return result.id;
  }

  async listMonitoringForPerson(fubPersonId: number): Promise<
    Array<{
      id: number;
      isa_user_id: number | null;
      transferred_at: string;
      monitor_until: string;
    }>
  > {
    const r = await this.env.DB.prepare(
      `SELECT id, isa_user_id, transferred_at, monitor_until
       FROM transfer_events
       WHERE fub_person_id = ?
         AND status = 'monitoring'
       ORDER BY transferred_at DESC`,
    )
      .bind(fubPersonId)
      .all<{
        id: number;
        isa_user_id: number | null;
        transferred_at: string;
        monitor_until: string;
      }>();
    return r.results ?? [];
  }

  async resolveTransfer(args: {
    transferId: number;
    agentId: number;
    assignedAt: string;
  }): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE transfer_events
       SET status = 'resolved',
           transferred_to_agent_id = ?,
           agent_assigned_at = ?,
           next_check_at = NULL
       WHERE id = ?
         AND status = 'monitoring'`,
    )
      .bind(args.agentId, args.assignedAt, args.transferId)
      .run();
  }

  async listDueMonitoring(limit = 50): Promise<
    Array<{
      id: number;
      fub_person_id: number;
      isa_user_id: number | null;
      transferred_at: string;
      monitor_phase: "primary" | "recheck";
    }>
  > {
    const r = await this.env.DB.prepare(
      `SELECT id, fub_person_id, isa_user_id, transferred_at, monitor_phase
       FROM transfer_events
       WHERE status = 'monitoring'
         AND next_check_at IS NOT NULL
         AND next_check_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       ORDER BY next_check_at ASC
       LIMIT ?`,
    )
      .bind(limit)
      .all<{
        id: number;
        fub_person_id: number;
        isa_user_id: number | null;
        transferred_at: string;
        monitor_phase: "primary" | "recheck";
      }>();
    return r.results ?? [];
  }

  async advanceNextCheck(transferId: number, nextCheckAt: string): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE transfer_events
       SET next_check_at = ?
       WHERE id = ? AND status = 'monitoring'`,
    )
      .bind(nextCheckAt, transferId)
      .run();
  }

  async enterRecheckPhase(transferId: number, nextCheckAt: string): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE transfer_events
       SET monitor_phase = 'recheck',
           next_check_at = ?
       WHERE id = ? AND status = 'monitoring'`,
    )
      .bind(nextCheckAt, transferId)
      .run();
  }

  async markStale(transferId: number): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE transfer_events
       SET status = 'stale',
           next_check_at = NULL
       WHERE id = ? AND status = 'monitoring'`,
    )
      .bind(transferId)
      .run();
  }

  async updateTransferQaStatus(args: {
    transferId: number;
    qaStatus: TransferQaStatus;
  }): Promise<{ id: number; qa_status: TransferQaStatus; qa_status_at: string } | null> {
    const updated = await this.env.DB.prepare(
      `UPDATE transfer_events
       SET qa_status = ?,
           qa_status_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?
       RETURNING id, qa_status, qa_status_at`,
    )
      .bind(args.qaStatus, args.transferId)
      .first<{ id: number; qa_status: TransferQaStatus; qa_status_at: string }>();
    return updated ?? null;
  }

  async upsertCall(args: {
    fubCallId: number;
    fubPersonId: number;
    transferEventId: number | null;
    calledAt: string;
    durationSeconds: number;
    outcome: string | null;
    isIncoming: boolean;
    recordingUrl: string | null;
    raw: unknown;
  }): Promise<void> {
    const callType = args.isIncoming ? "inbound" : "outbound";
    // recording_url: always overwrite with latest sanitized GET /calls value (no COALESCE
    // with old row, or a stale FUB privacy placeholder could persist forever).
    await this.env.DB.prepare(
      `INSERT INTO calls (
         fub_call_id, fub_person_id, transfer_event_id, called_at, duration_seconds,
         outcome, is_incoming, recording_url, raw_json,
         duration, call_type, created_at, person_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(fub_call_id) DO UPDATE SET
         transfer_event_id = COALESCE(excluded.transfer_event_id, calls.transfer_event_id),
         called_at = excluded.called_at,
         duration_seconds = excluded.duration_seconds,
         outcome = COALESCE(excluded.outcome, calls.outcome),
         is_incoming = excluded.is_incoming,
         recording_url = excluded.recording_url,
         raw_json = excluded.raw_json,
         duration = excluded.duration,
         call_type = excluded.call_type,
         created_at = excluded.created_at,
         person_id = excluded.person_id`,
    )
      .bind(
        args.fubCallId,
        args.fubPersonId,
        args.transferEventId,
        args.calledAt,
        args.durationSeconds,
        args.outcome,
        args.isIncoming ? 1 : 0,
        args.recordingUrl,
        JSON.stringify(args.raw),
        args.durationSeconds,
        callType,
        args.calledAt,
        args.fubPersonId,
      )
      .run();
  }

  /** First outbound/inbound call timestamp (Unix seconds); only fills when currently NULL. */
  async setLeadFirstCallTimeIfUnset(
    fubPersonId: number,
    firstCallUnixSeconds: number,
  ): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE leads
       SET first_call_time = ?
       WHERE fub_person_id = ?
         AND first_call_time IS NULL`,
    )
      .bind(firstCallUnixSeconds, fubPersonId)
      .run();
  }

  /**
   * Latest outbound call for a person in [windowStartIso, windowEndIso] (ISO strings, inclusive bounds).
   */
  async findLatestOutboundCallForPersonInRange(
    fubPersonId: number,
    windowStartIso: string,
    windowEndIso: string,
  ): Promise<{ fub_call_id: number } | null> {
    const row = await this.env.DB.prepare(
      `SELECT fub_call_id FROM calls
       WHERE fub_person_id = ?
         AND (
           call_type = 'outbound'
           OR (call_type IS NULL AND is_incoming = 0)
         )
         AND called_at >= ?
         AND called_at <= ?
       ORDER BY called_at DESC
       LIMIT 1`,
    )
      .bind(fubPersonId, windowStartIso, windowEndIso)
      .first<{ fub_call_id: number }>();
    return row ?? null;
  }

  async setAppointmentAttributedCall(
    fubAppointmentId: number,
    attributedFubCallId: number,
  ): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE fub_appointments
       SET attributed_call_id = ?
       WHERE fub_appointment_id = ?`,
    )
      .bind(attributedFubCallId, fubAppointmentId)
      .run();
  }

  /**
   * Roll up outbound calls into `hourly_stats` for manager pacing (Denver buckets).
   * Best-effort; callers typically wrap in try/catch so webhooks stay non-fatal.
   */
  async incrementHourlyStatsFromOutboundCall(args: {
    calledAtIso: string;
    isaUserId: number;
    durationSeconds: number;
  }): Promise<void> {
    const appTz = this.env.APP_TZ || DEFAULT_APP_TZ;
    const hourBucket = bucketKey(args.calledAtIso, "hour", appTz);
    const conversations = args.durationSeconds >= 60 ? 1 : 0;
    const talk = Math.max(0, Math.floor(args.durationSeconds));
    await this.env.DB.prepare(
      `INSERT INTO hourly_stats (hour_bucket, isa_id, dials, conversations, transfers, talk_time_seconds)
       VALUES (?, ?, 1, ?, 0, ?)
       ON CONFLICT(hour_bucket, isa_id) DO UPDATE SET
         dials = hourly_stats.dials + excluded.dials,
         conversations = hourly_stats.conversations + excluded.conversations,
         transfers = hourly_stats.transfers,
         talk_time_seconds = hourly_stats.talk_time_seconds + excluded.talk_time_seconds`,
    )
      .bind(hourBucket, args.isaUserId, conversations, talk)
      .run();
  }

  async incrementHourlyStatsTransfer(args: {
    transferredAtIso: string;
    isaUserId: number;
  }): Promise<void> {
    const appTz = this.env.APP_TZ || DEFAULT_APP_TZ;
    const hourBucket = bucketKey(args.transferredAtIso, "hour", appTz);
    await this.env.DB.prepare(
      `INSERT INTO hourly_stats (hour_bucket, isa_id, dials, conversations, transfers, talk_time_seconds)
       VALUES (?, ?, 0, 0, 1, 0)
       ON CONFLICT(hour_bucket, isa_id) DO UPDATE SET
         dials = hourly_stats.dials + excluded.dials,
         conversations = hourly_stats.conversations + excluded.conversations,
         transfers = hourly_stats.transfers + excluded.transfers,
         talk_time_seconds = hourly_stats.talk_time_seconds + excluded.talk_time_seconds`,
    )
      .bind(hourBucket, args.isaUserId)
      .run();
  }

  async insertIsaOutboundMessage(args: {
    channel: "email" | "sms";
    fubResourceId: number;
    isaUserId: number;
    occurredAt: string;
    raw: unknown;
    direction?: "outbound" | "inbound";
    /** Mirrors isa_user_id for manager queries; defaults to isaUserId. */
    userId?: number;
  }): Promise<void> {
    const direction = args.direction ?? "outbound";
    const userId = args.userId ?? args.isaUserId;
    await this.env.DB.prepare(
      `INSERT INTO isa_outbound_messages (
         channel, fub_resource_id, isa_user_id, occurred_at, raw_json, direction, user_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel, fub_resource_id) DO UPDATE SET
         direction = COALESCE(isa_outbound_messages.direction, excluded.direction),
         user_id = COALESCE(isa_outbound_messages.user_id, excluded.user_id)`,
    )
      .bind(
        args.channel,
        args.fubResourceId,
        args.isaUserId,
        args.occurredAt,
        JSON.stringify(args.raw),
        direction,
        userId,
      )
      .run();
  }

  async findRecentTransferForPerson(
    fubPersonId: number,
    sinceIso: string,
  ): Promise<{ id: number } | null> {
    const r = await this.env.DB.prepare(
      `SELECT id FROM transfer_events
       WHERE fub_person_id = ?
         AND transferred_at >= ?
       ORDER BY transferred_at DESC
       LIMIT 1`,
    )
      .bind(fubPersonId, sinceIso)
      .first<{ id: number }>();
    return r ?? null;
  }

  async pruneWebhookLog(retentionDays: number): Promise<number> {
    const days = Number.isFinite(retentionDays) && retentionDays > 0 ? Math.floor(retentionDays) : 30;
    const r = await this.env.DB.prepare(
      `DELETE FROM webhook_log WHERE received_at < datetime('now', ?)`,
    )
      .bind(`-${days} days`)
      .run();
    return r.meta?.changes ?? 0;
  }

  /**
   * Upserts a FUB appointment row. `outcome_class` is resolved from
   * `appointment_outcome_map` at write time so the funnel SQL only has
   * to read one column. Unmapped outcomes land as `NULL`, surfacing in
   * the warnings panel so a manager can complete the catalog.
   */
  async upsertAppointment(args: {
    fubAppointmentId: number;
    fubPersonId: number;
    typeId: number | null;
    outcomeId: number | null;
    startsAt: string;
    endsAt: string | null;
    createdAt: string;
    updatedAt: string;
    raw: unknown;
  }): Promise<void> {
    let outcomeClass: string | null = null;
    if (args.outcomeId != null) {
      const row = await this.env.DB.prepare(
        `SELECT outcome_class FROM appointment_outcome_map WHERE outcome_id = ?`,
      )
        .bind(args.outcomeId)
        .first<{ outcome_class: string | null }>();
      const cls = row?.outcome_class ?? null;
      outcomeClass = cls && cls !== "unmapped" ? cls : null;
    }

    await this.env.DB.prepare(
      `INSERT INTO fub_appointments (
         fub_appointment_id, fub_person_id, type_id, outcome_id, outcome_class,
         starts_at, ends_at, created_at, updated_at, raw_json
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(fub_appointment_id) DO UPDATE SET
         fub_person_id = excluded.fub_person_id,
         type_id       = COALESCE(excluded.type_id, fub_appointments.type_id),
         outcome_id    = excluded.outcome_id,
         outcome_class = excluded.outcome_class,
         starts_at     = excluded.starts_at,
         ends_at       = excluded.ends_at,
         updated_at    = excluded.updated_at,
         raw_json      = excluded.raw_json`,
    )
      .bind(
        args.fubAppointmentId,
        args.fubPersonId,
        args.typeId,
        args.outcomeId,
        outcomeClass,
        args.startsAt,
        args.endsAt,
        args.createdAt,
        args.updatedAt,
        JSON.stringify(args.raw),
      )
      .run();
  }

  async upsertDeal(args: {
    fubDealId: number;
    fubPersonId: number;
    pipelineId: number | null;
    pipelineStageId: number | null;
    status: string | null;
    commissionValue: number | null;
    closedAt: string | null;
    createdAt: string;
    updatedAt: string;
    raw: unknown;
  }): Promise<void> {
    let stageClass: string | null = null;
    if (args.pipelineStageId != null) {
      const row = await this.env.DB.prepare(
        `SELECT stage_class FROM pipeline_stage_map WHERE pipeline_stage_id = ?`,
      )
        .bind(args.pipelineStageId)
        .first<{ stage_class: string | null }>();
      const cls = row?.stage_class ?? null;
      stageClass = cls && cls !== "unmapped" ? cls : null;
    }

    await this.env.DB.prepare(
      `INSERT INTO fub_deals (
         fub_deal_id, fub_person_id, pipeline_id, pipeline_stage_id, pipeline_stage_class,
         status, commission_value, closed_at, created_at, updated_at, raw_json
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(fub_deal_id) DO UPDATE SET
         fub_person_id        = excluded.fub_person_id,
         pipeline_id          = COALESCE(excluded.pipeline_id, fub_deals.pipeline_id),
         pipeline_stage_id    = excluded.pipeline_stage_id,
         pipeline_stage_class = excluded.pipeline_stage_class,
         status               = excluded.status,
         commission_value     = excluded.commission_value,
         closed_at            = COALESCE(excluded.closed_at, fub_deals.closed_at),
         updated_at           = excluded.updated_at,
         raw_json             = excluded.raw_json`,
    )
      .bind(
        args.fubDealId,
        args.fubPersonId,
        args.pipelineId,
        args.pipelineStageId,
        stageClass,
        args.status,
        args.commissionValue,
        args.closedAt,
        args.createdAt,
        args.updatedAt,
        JSON.stringify(args.raw),
      )
      .run();
  }

  async getLastSeenAssignedUserId(fubPersonId: number): Promise<number | null> {
    const row = await this.env.DB.prepare(
      `SELECT last_seen_assigned_user_id AS id FROM leads WHERE fub_person_id = ?`,
    )
      .bind(fubPersonId)
      .first<{ id: number | null }>();
    return typeof row?.id === "number" ? row.id : null;
  }

  async appendLeadStageEvent(args: {
    fubPersonId: number;
    fromStage: string | null;
    toStage: string;
    occurredAt: string;
    eventId: string | null;
    raw: unknown;
  }): Promise<void> {
    let toStageClass: string | null = null;
    {
      const row = await this.env.DB.prepare(
        `SELECT stage_class FROM lead_stage_map WHERE stage_name = ?`,
      )
        .bind(args.toStage)
        .first<{ stage_class: string | null }>();
      const cls = row?.stage_class ?? null;
      toStageClass = cls && cls !== "unmapped" ? cls : null;
    }
    await this.env.DB.prepare(
      `INSERT INTO lead_stage_events (
         fub_person_id, from_stage, to_stage, to_stage_class, occurred_at, event_id, raw_json
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(event_id) DO NOTHING`,
    )
      .bind(
        args.fubPersonId,
        args.fromStage,
        args.toStage,
        toStageClass,
        args.occurredAt,
        args.eventId,
        JSON.stringify(args.raw),
      )
      .run();
  }

  /**
   * Records an assignment change. Caller is responsible for detecting that
   * `assignedUserId` actually differs from the prior value (we can't compare
   * here without a fresh read, so keep this dumb: append-on-call). The
   * `previous_user_id` column is for reporting; the funnel reads the
   * **latest** row for each person.
   */
  async appendLeadAssignment(args: {
    fubPersonId: number;
    assignedUserId: number | null;
    previousUserId: number | null;
    changedAt: string;
    source?: string;
  }): Promise<void> {
    await this.env.DB.prepare(
      `INSERT INTO lead_assignments (
         fub_person_id, assigned_user_id, previous_user_id, changed_at, source
       )
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(
        args.fubPersonId,
        args.assignedUserId,
        args.previousUserId,
        args.changedAt,
        args.source ?? "peopleUpdated",
      )
      .run();
  }
}
