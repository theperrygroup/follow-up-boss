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
}

export interface AccessIdentity {
  email?: string;
  sub?: string;
  aud?: string | string[];
}

export type AppContext = {
  Bindings: Env;
  Variables: {
    accessIdentity?: AccessIdentity;
  };
};
