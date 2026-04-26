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
  [key: string]: unknown;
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

  listUsers(params: { limit?: number; offset?: number } = {}): Promise<{ users: FubUser[]; _metadata?: unknown }> {
    return this.request("GET", "users", { params: { limit: 100, ...params } });
  }

  getCall(callId: number): Promise<FubCall> {
    return this.request<FubCall>("GET", `calls/${callId}`);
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
