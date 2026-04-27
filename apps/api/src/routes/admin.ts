import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { reconcileTagEvents } from "../services/reconcile.js";
import { buildValidationReport } from "../services/validation.js";
import { clampRange } from "../lib/time.js";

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

/**
 * `GET /api/admin/validation` -- live audit/validation report for the dashboard.
 *
 * Honours the same `from`/`to` range parameters as the rest of `/api/stats/*`
 * (defaults via `clampRange`) and pulls a live reconciliation snapshot for the
 * window. The handler is intentionally read-only and idempotent: the
 * ValidationPanel polls it whenever the date range or settings change, so it
 * needs to be cheap. The heavy lifting is delegated to
 * `services/validation.ts`, which composes `loadSettings` +
 * `reconcileTransfers` and returns the static catalog of findings/conflict
 * resolutions next to the live numbers.
 */
adminRoute.get("/validation", async (c) => {
  const url = new URL(c.req.url);
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  try {
    const report = await buildValidationReport(c.env, range.from, range.to);
    return c.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("buildValidationReport failed", err);
    return c.json({ error: message }, 500);
  }
});
