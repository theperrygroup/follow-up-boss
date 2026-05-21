/**
 * @file apps/api/src/env.ts
 * @purpose Typed `Env` for Hono `AppContext` — D1, AI, FUB keys, cron tuning, and optional Access vars.
 * @connections wrangler.toml bindings and vars, apps/api/src/index.ts, cookieAuth, fub client
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

export interface Env {
  DB: D1Database;
  AI: Ai;

  FUB_BASE_URL: string;
  FUB_X_SYSTEM: string;
  MONITOR_WINDOW_MINUTES: string;
  WEBHOOK_LOG_RETENTION_DAYS: string;
  APP_TZ: string;
  ENVIRONMENT: string;
  PUBLIC_WEB_ORIGIN: string;

  FOLLOW_UP_BOSS_API_KEY: string;
  FOLLOW_UP_BOSS_X_SYSTEM_KEY: string;
  /**
   * Deprecated: FUB signs webhooks with the X-System-Key (see verifyFubSignature),
   * not a separate per-subscription secret. Kept optional for backwards-compat with
   * existing wrangler.toml / .dev.vars; safe to remove.
   */
  FOLLOW_UP_BOSS_WEBHOOK_SECRET?: string;

  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  MOONSHOT_API_KEY?: string;

  CF_AI_GATEWAY_ACCOUNT_ID?: string;
  CF_AI_GATEWAY_ID?: string;

  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;

  /**
   * When `"true"`, daily cron (`CRON_TE_BACKFILL_DAILY`) runs D1-only
   * `backfillTransferEventsFromTagLog` over a rolling window. No FUB calls.
   */
  TE_BACKFILL_SCHEDULED_ENABLED?: string;
  /** Rolling window length in days (default 35 in cron helper). */
  TE_BACKFILL_WINDOW_DAYS?: string;
  /** Max `transfer_events` inserts per scheduled run (default 400). */
  TE_BACKFILL_MAX_INSERTS_PER_RUN?: string;

  /**
   * 32-byte hex (or any high-entropy string) used to HMAC-sign the auth cookie.
   * Set via `wrangler secret put AUTH_COOKIE_SECRET`. When empty, cookieGuard
   * self-disables and meHandler returns `{ email: "auth-disabled" }` so the SPA
   * does not get stuck on an unsatisfiable login form.
   */
  AUTH_COOKIE_SECRET?: string;
  /**
   * JSON array of `{ email, passwordHash }` records, where passwordHash is the
   * `pbkdf2$<iter>$<salt-hex>$<hash-hex>` string emitted by
   * `apps/api/scripts/hash-password.mjs`. Set via
   * `wrangler secret put AUTH_USERS_JSON`.
   */
  AUTH_USERS_JSON?: string;

  /**
   * FUB smart list id for “new leads” queue (e.g. 277). When set, speed-to-lead
   * cohorts join `speed_leads_list_members` refreshed by cron. Empty = no list filter.
   */
  SPEED_LEADS_SMART_LIST_ID?: string;
  /** Max age in days for speed-to-lead (FUB `created`); default 3. */
  SPEED_LEADS_MAX_AGE_DAYS?: string;
  /**
   * Run smart-list sync every N minute-cron ticks (UTC buckets). **1** or unset =
   * every minute (default). Larger N reduces FUB `/people?listId=` pagination volume
   * at the cost of staleness for speed-to-lead membership.
   */
  SPEED_LEADS_SYNC_INTERVAL_MINUTES?: string;
  /**
   * Max parallel webhook resource handlers per delivery (GET fan-out). **0** or unset =
   * unlimited (historical behavior). Use a small integer (e.g. **5**) if FUB returns 429.
   */
  WEBHOOK_SETTLE_CONCURRENCY?: string;
}

export interface AccessIdentity {
  email?: string;
  sub?: string;
  aud?: string | string[];
}

export interface CookieUser {
  email: string;
}

/**
 * Authenticated Janus extension agent (set by `requireJanusBearer` for
 * `POST /api/janus/sync`). Distinct from {@link CookieUser} — Janus uses
 * a Bearer token because the Chrome MV3 service worker cannot send the
 * dashboard's HttpOnly cookies cross-origin.
 */
export interface JanusAgentIdentity {
  id: string;
  name: string;
  subdomain: string | null;
}

export type AppContext = {
  Bindings: Env;
  Variables: {
    accessIdentity?: AccessIdentity;
    user?: CookieUser;
    janusAgent?: JanusAgentIdentity;
  };
};
