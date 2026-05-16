/**
 * @file apps/api/src/services/fub.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";

export interface FubPerson {
  id: number;
  name?: string | null;
  emails?: Array<{ value?: string }>;
  phones?: Array<{ value?: string }>;
  source?: string | null;
  sourceId?: number | null;
  sourceUrl?: string | null;
  assignedUserId?: number | null;
  assignedTo?: string | null;
  tags?: string[];
  updated?: string;
  created?: string;
  lastActivity?: string;
  [key: string]: unknown;
}

export interface FubPeopleListResponse {
  people?: FubPerson[];
  _metadata?: {
    next?: string | null;
    nextLink?: string | null;
    [key: string]: unknown;
  };
}

export interface FubUser {
  id: number;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  isAgent?: boolean;
  isOwner?: boolean;
  isAdmin?: boolean;
}

export interface FubCall {
  id: number;
  personId: number;
  /** FUB user who logged the call (outbound attribution). */
  userId?: number | null;
  phone?: string | null;
  duration?: number;
  outcome?: string | null;
  isIncoming?: boolean;
  note?: string | null;
  recordingUrl?: string | null;
  calledAt?: string;
  created?: string;
  [key: string]: unknown;
}

/** Activity row from `GET /events/{id}` (used for email-related webhooks). */
export interface FubEvent {
  id: number;
  personId?: number | null;
  userId?: number | null;
  created?: string | null;
  /** Human-readable activity label, e.g. "Email Sent". */
  type?: string | null;
  isIncoming?: boolean | null;
  [key: string]: unknown;
}

export interface FubTextMessage {
  id: number;
  personId?: number | null;
  userId?: number | null;
  created?: string | null;
  isIncoming?: boolean | null;
  [key: string]: unknown;
}

export interface FubAppointment {
  id: number;
  personId?: number | null;
  personIds?: number[] | null;
  typeId?: number | null;
  outcomeId?: number | null;
  start?: string | null;
  end?: string | null;
  created?: string | null;
  updated?: string | null;
  [key: string]: unknown;
}

export interface FubDeal {
  id: number;
  personId?: number | null;
  personIds?: number[] | null;
  pipelineId?: number | null;
  stageId?: number | null;
  pipelineStageId?: number | null;
  status?: string | null;
  commissionValue?: number | null;
  closedAt?: string | null;
  created?: string | null;
  updated?: string | null;
  [key: string]: unknown;
}

export interface FubWebhook {
  id?: number;
  url: string;
  event: string;
  active?: boolean;
}

function buildAuthHeader(env: Env): string {
  const creds = `${env.FOLLOW_UP_BOSS_API_KEY}:`;
  return `Basic ${btoa(creds)}`;
}

export class FubClient {
  constructor(private readonly env: Env) {}

  private get baseUrl(): string {
    return this.env.FUB_BASE_URL.replace(/\/+$/, "");
  }

  private buildHeaders(extra?: Record<string, string>): HeadersInit {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: buildAuthHeader(this.env),
      "X-System": this.env.FUB_X_SYSTEM,
      "X-System-Key": this.env.FOLLOW_UP_BOSS_X_SYSTEM_KEY,
    };
    if (extra) Object.assign(headers, extra);
    return headers;
  }

  async request<T>(
    method: string,
    path: string,
    init?: { params?: Record<string, string | number | boolean>; body?: unknown },
  ): Promise<T> {
    let url = path.startsWith("http") ? path : `${this.baseUrl}/${path.replace(/^\/+/, "")}`;
    if (init?.params) {
      const usp = new URLSearchParams();
      for (const [k, v] of Object.entries(init.params)) {
        if (v !== undefined && v !== null) usp.set(k, String(v));
      }
      const qs = usp.toString();
      if (qs) url += (url.includes("?") ? "&" : "?") + qs;
    }
    const res = await fetch(url, {
      method,
      headers: this.buildHeaders(),
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new FubApiError(method, url, res.status, text);
    }
    if (res.status === 204) {
      return {} as T;
    }
    return (await res.json()) as T;
  }

  getPerson(personId: number): Promise<FubPerson> {
    return this.request<FubPerson>("GET", `people/${personId}`);
  }

  /**
   * Paginate `/people?tags=<tag>` until FUB stops returning a `_metadata.next`
   * cursor, yielding every person currently carrying the supplied tag. The
   * `fields` parameter lets the caller scope the projection so a Worker
   * reconcile can stay well under the 30s CPU budget by avoiding the default
   * payload bloat. Mirrors `paginateTag` in the CLI script
   * (`apps/api/scripts/backfill-tag-events.mjs`) so both code paths produce
   * identical reconcile inputs.
   */
  async paginatePeopleByTag(
    tag: string,
    fields?: string,
  ): Promise<{ records: FubPerson[]; pages: number }> {
    const records: FubPerson[] = [];
    let next: string | null = null;
    let pages = 0;
    while (true) {
      const params: Record<string, string | number> = {
        tags: tag,
        limit: 100,
      };
      if (fields) params.fields = fields;
      if (next) params.next = next;
      const data = await this.request<FubPeopleListResponse>("GET", "people", {
        params,
      });
      pages++;
      const people = Array.isArray(data.people) ? data.people : [];
      for (const p of people) records.push(p);
      next = data._metadata?.next ?? null;
      if (!next) break;
    }
    return { records, pages };
  }

  /**
   * Paginate `/people?listId=<id>` (smart list) until `_metadata.next` is absent.
   * Matches {@link paginatePeopleByTag} cursor semantics.
   */
  async paginatePeopleByListId(
    listId: number,
    fields?: string,
  ): Promise<{ records: FubPerson[]; pages: number }> {
    const records: FubPerson[] = [];
    let next: string | null = null;
    let pages = 0;
    while (true) {
      const params: Record<string, string | number> = {
        listId,
        limit: 100,
      };
      if (fields) params.fields = fields;
      if (next) params.next = next;
      const data = await this.request<FubPeopleListResponse>("GET", "people", {
        params,
      });
      pages++;
      const people = Array.isArray(data.people) ? data.people : [];
      for (const p of people) records.push(p);
      next = data._metadata?.next ?? null;
      if (!next) break;
    }
    return { records, pages };
  }

  listUsers(params: { limit?: number; offset?: number } = {}): Promise<{ users: FubUser[]; _metadata?: unknown }> {
    return this.request("GET", "users", { params: { limit: 100, ...params } });
  }

  getCall(callId: number): Promise<FubCall> {
    return this.request<FubCall>("GET", `calls/${callId}`);
  }

  getEvent(eventId: number): Promise<FubEvent> {
    return this.request<FubEvent>("GET", `events/${eventId}`);
  }

  getTextMessage(textMessageId: number): Promise<FubTextMessage> {
    return this.request<FubTextMessage>("GET", `textMessages/${textMessageId}`);
  }

  getAppointment(appointmentId: number): Promise<FubAppointment> {
    return this.request<FubAppointment>("GET", `appointments/${appointmentId}`);
  }

  getDeal(dealId: number): Promise<FubDeal> {
    return this.request<FubDeal>("GET", `deals/${dealId}`);
  }

  /**
   * Pulls a delta page of resources updated within `[sinceIso, …]` for cron
   * backfill. Used by the funnel webhook safety-net cron in `sweepFunnelOutcomes`.
   * `resource` should be `appointments` or `deals`. The FUB API supports
   * `?updatedAfter=` for both. We page until next is null or the row count
   * crosses `maxRows`.
   */
  async listResourceDelta<T>(
    resource: "appointments" | "deals",
    sinceIso: string,
    maxRows = 500,
  ): Promise<{ records: T[]; pages: number }> {
    const out: T[] = [];
    let next: string | null = null;
    let pages = 0;
    while (out.length < maxRows) {
      const params: Record<string, string | number> = {
        updatedAfter: sinceIso,
        limit: 100,
        sort: "updated",
      };
      if (next) params.next = next;
      const data = await this.request<{
        [k: string]: unknown;
        _metadata?: { next?: string | null };
      }>("GET", resource, { params });
      pages++;
      const list =
        (data[resource] as T[] | undefined) ??
        (data[resource.replace(/s$/, "")] as T[] | undefined) ??
        [];
      for (const r of list) {
        out.push(r);
        if (out.length >= maxRows) break;
      }
      next = data?._metadata?.next ?? null;
      if (!next) break;
    }
    return { records: out, pages };
  }

  listWebhooks(): Promise<{ webhooks: FubWebhook[] }> {
    return this.request("GET", "webhooks");
  }

  createWebhook(payload: { url: string; event: string }): Promise<FubWebhook> {
    return this.request<FubWebhook>("POST", "webhooks", { body: payload });
  }

  deleteWebhook(id: number): Promise<unknown> {
    return this.request("DELETE", `webhooks/${id}`);
  }

  getIdentity(): Promise<{ account?: { name?: string }; user?: { id?: number; email?: string } }> {
    return this.request("GET", "identity");
  }
}

export class FubApiError extends Error {
  constructor(
    public method: string,
    public url: string,
    public status: number,
    public body: string,
  ) {
    super(`FUB ${method} ${url} -> ${status}: ${body.slice(0, 240)}`);
    this.name = "FubApiError";
  }
}
