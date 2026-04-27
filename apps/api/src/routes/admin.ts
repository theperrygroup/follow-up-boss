import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { reconcileTagEvents } from "../services/reconcile.js";

/**
 * Admin endpoints exposed to authenticated dashboard users. All routes here
 * inherit the `cookieGuard` middleware mounted on `/api/*` in `src/index.ts`,
 * so the caller must already be a known cookie-auth user.
 */
export const adminRoute = new Hono<AppContext>();

/**
 * `POST /api/admin/reconcile-tags` -- triggers a synchronous full reconcile of
 * `tag_events` against FUB's current `?tags=<tag>` totals. Mirrors the CLI
 * script `apps/api/scripts/backfill-tag-events.mjs`. The response includes the
 * per-step counts (inserted, ghost-deleted, proxy histogram) so the dashboard
 * panel can show the same numbers the CLI prints.
 *
 * Synchronous by design: the run is bounded (~6 ISA tags × ≤25 pages × ~200ms),
 * idempotent (safe to retry on browser timeout via the UNIQUE INDEX from
 * migration 0005), and the SPA wants the result to render the panel in a
 * single click. If a future cron-driven sweep is desired, share the same
 * `reconcileTagEvents` service from `scheduled` with a `ctx.waitUntil`.
 */
adminRoute.post("/reconcile-tags", async (c) => {
  try {
    const result = await reconcileTagEvents(c.env);
    return c.json({ ok: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("reconcileTagEvents failed", err);
    return c.json({ ok: false, error: message }, 500);
  }
});
