/**
 * @file apps/api/src/janus/sync.ts
 * @purpose `POST /api/janus/sync` ingest handler — Bearer-authed snapshot upsert + deferred history/audit.
 * @connections apps/api/src/janus/router.ts (mount), apps/api/src/janus/auth-bearer.ts, apps/api/src/janus/validate.ts, apps/api/src/janus/repo.ts
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * Order of operations (security/perf rationale):
 *   1. The Bearer middleware has already resolved `c.var.janusAgent` and
 *      its agent is `active`.
 *   2. Read the body with a pre-parse size cap (32 KiB) to avoid pulling
 *      arbitrary bytes into JSON.parse.
 *   3. Validate against the frozen v1.12.1 contract.
 *   4. Synchronously upsert `janus_snapshots_latest` so the SPA's next
 *      poll sees the new tile immediately.
 *   5. Return 200 with `{ ok, agentId, syncTimestamp }`.
 *   6. Defer history insert (`INSERT OR IGNORE` for idempotency),
 *      `last_seen_at` touch, and audit log write to the post-response
 *      `waitUntil` so the operator-facing 200 is fast.
 */

import type { Context } from "hono";
import type { AppContext } from "../env.js";
import { JanusRepo } from "./repo.js";
import { JANUS_MAX_BODY_BYTES, validateJanusSyncPayload } from "./validate.js";

/**
 * Queue post-response work on the Workers `ExecutionContext.waitUntil`.
 * Falls back to a floating promise when `executionCtx` is absent (e.g.
 * bare `Hono.request(...)` in Vitest) so tests stay green.
 *
 * Mirrors the shape of `deferWebhookWork` in webhooks/handlers.ts but
 * is intentionally local to the Janus module so a webhook refactor
 * never breaks ingest.
 */
function deferJanusWork(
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

/**
 * Reads the raw body with a hard byte cap. Returns `null` when the body
 * exceeds the cap (`413`-equivalent behavior; we 400 with a clear error
 * to keep the contract uniform).
 */
async function readBodyTextCapped(
  c: Context<AppContext>,
  capBytes: number,
): Promise<string | null> {
  const text = await c.req.text();
  if (new TextEncoder().encode(text).byteLength > capBytes) {
    return null;
  }
  return text;
}

export async function janusSyncHandler(
  c: Context<AppContext>,
): Promise<Response> {
  const repo = new JanusRepo(c.env.DB);
  const receivedAt = Date.now();

  const agent = c.get("janusAgent");
  if (!agent) {
    // Defense-in-depth: requireJanusBearer should have set this already.
    return c.json({ ok: false, error: "unauthorized" }, 401);
  }

  const text = await readBodyTextCapped(c, JANUS_MAX_BODY_BYTES);
  if (text === null) {
    deferJanusWork(
      c,
      "janus.syncLog(413)",
      repo.appendSyncLog({
        receivedAtMs: receivedAt,
        agentId: agent.id,
        statusCode: 400,
        error: "body_too_large",
      }),
    );
    return c.json(
      {
        ok: false,
        error: "validation_failed",
        details: ["body exceeds 32 KiB cap"],
      },
      400,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    deferJanusWork(
      c,
      "janus.syncLog(400-json)",
      repo.appendSyncLog({
        receivedAtMs: receivedAt,
        agentId: agent.id,
        statusCode: 400,
        error: "invalid_json",
      }),
    );
    return c.json(
      {
        ok: false,
        error: "validation_failed",
        details: ["body must be valid JSON"],
      },
      400,
    );
  }

  const result = validateJanusSyncPayload(parsed);
  if (!result.ok) {
    deferJanusWork(
      c,
      "janus.syncLog(400-validate)",
      repo.appendSyncLog({
        receivedAtMs: receivedAt,
        agentId: agent.id,
        statusCode: 400,
        error: result.details[0] ?? "validation_failed",
      }),
    );
    return c.json(
      { ok: false, error: "validation_failed", details: result.details },
      400,
    );
  }

  const payload = result.value;

  await repo.upsertLatestSnapshot(agent.id, payload, receivedAt);

  deferJanusWork(
    c,
    "janus.history",
    repo.insertHistoryIfNew(agent.id, payload, receivedAt),
  );
  deferJanusWork(
    c,
    "janus.touchLastSeen",
    repo.touchAgentLastSeen(agent.id, receivedAt),
  );
  deferJanusWork(
    c,
    "janus.syncLog(200)",
    repo.appendSyncLog({
      receivedAtMs: receivedAt,
      agentId: agent.id,
      statusCode: 200,
      error: null,
    }),
  );

  return c.json({
    ok: true,
    agentId: agent.id,
    syncTimestamp: payload.syncTimestamp,
  });
}
