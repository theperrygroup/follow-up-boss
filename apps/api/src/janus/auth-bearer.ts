/**
 * @file apps/api/src/janus/auth-bearer.ts
 * @purpose Per-ISA Bearer auth middleware for `POST /api/janus/sync`.
 * @connections apps/api/src/janus/router.ts, apps/api/src/janus/tokens.ts, D1 tables `janus_agent_keys` + `janus_agents`
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * The Janus extension is a Chrome MV3 service worker and cannot send the
 * dashboard's HttpOnly cookie cross-origin. This middleware accepts a
 * standard `Authorization: Bearer <plaintext>` header and verifies it
 * against `janus_agent_keys.token_hash` using a constant-time comparator.
 * On success, sets `c.var.janusAgent` for the downstream handler.
 *
 * Non-active agents and revoked keys both yield a generic
 * `{ ok: false, error: "unauthorized" }` 401 — never reveal whether the
 * key prefix matched a known row.
 */

import type { Context, MiddlewareHandler, Next } from "hono";
import type { AppContext } from "../env.js";
import {
  TOKEN_PREFIX_LENGTH,
  sha256Hex,
  timingSafeEqualHex,
  tokenPrefix,
} from "./tokens.js";

interface KeyLookupRow {
  key_id: string;
  token_hash: string;
  agent_id: string;
  agent_name: string;
  subdomain: string | null;
}

function unauthorized(c: Context<AppContext>): Response {
  return c.json({ ok: false, error: "unauthorized" }, 401);
}

/**
 * Hono middleware that resolves a Bearer token to a Janus agent identity
 * and stamps it onto `c.var.janusAgent`. Rejects (401) on any of:
 *   - missing or malformed Authorization header
 *   - plaintext shorter than the lookup prefix
 *   - no active key matches the prefix
 *   - hash mismatch (timing-safe)
 *   - parent agent is not 'active' or key is revoked
 */
export const requireJanusBearer: MiddlewareHandler<AppContext> = async (
  c,
  next: Next,
) => {
  const header = c.req.header("Authorization") ?? c.req.header("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return unauthorized(c);
  }
  const plaintext = match[1].trim();
  if (plaintext.length < TOKEN_PREFIX_LENGTH) {
    return unauthorized(c);
  }

  const prefix = tokenPrefix(plaintext);
  const hash = await sha256Hex(plaintext);

  const row = await c.env.DB.prepare(
    `SELECT k.id AS key_id,
            k.token_hash,
            k.agent_id,
            a.name AS agent_name,
            a.subdomain AS subdomain
       FROM janus_agent_keys k
       JOIN janus_agents a ON a.id = k.agent_id
      WHERE k.token_prefix = ?
        AND k.revoked_at IS NULL
        AND a.status = 'active'
      LIMIT 1`,
  )
    .bind(prefix)
    .first<KeyLookupRow>();

  if (!row || !timingSafeEqualHex(row.token_hash, hash)) {
    return unauthorized(c);
  }

  c.set("janusAgent", {
    id: row.agent_id,
    name: row.agent_name,
    subdomain: row.subdomain,
  });

  await next();
};
