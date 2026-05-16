/**
 * @file apps/api/src/routes/admin.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { reconcileTagEvents } from "../services/reconcile.js";
import { buildValidationReport } from "../services/validation.js";
import { computeTransferHandoffFunnelDiagnostics } from "../services/transfer-handoff-funnel-diagnostics.js";
import { computeFunnelWarnings } from "../services/funnel-warnings.js";
import { backfillTransferEventsFromTagLog } from "../services/backfill-transfer-events-from-log.js";
import { clampRange } from "../lib/time.js";

/** Best-effort per-isolate throttle so operators cannot burn FUB/D1 in a loop. */
const RECONCILE_MIN_INTERVAL_MS = 2 * 60_000;
let lastReconcileStart = 0;
let lastBackfillTransferEventsApply = 0;

/**
 * Admin endpoints exposed to authenticated dashboard users. All routes here
 * inherit the `cookieGuard` middleware mounted on `/api/*` in `src/index.ts`,
 * so the caller must already be a known cookie-auth user.
 */
export const adminRoute = new Hono<AppContext>();

/**
 * `POST /api/admin/reconcile-tags` -- triggers a synchronous full reconcile of
 * `tag_events` and the append-only `tag_event_log` (migration 0008) against
 * FUB's current `?tags=<tag>` lists. Mirrors
 * `apps/api/scripts/backfill-tag-events.mjs` for the state table; log rows
 * use `source = 'backfill_tag_events'` the same way as
 * `apps/api/scripts/backfill-tag-event-log.mjs` (step 2). The response
 * includes the per-step counts (inserts, `tag_event_log` appends, ghost
 * repair, proxy histogram) so the dashboard panel can show the same numbers
 * a CLI would print.
 *
 * Synchronous by design: the run is bounded in typical accounts (~6 ISA tags
 * × n pages) but can exceed 30s wall time on very large FUB result sets; it
 * is idempotent (safe to retry on browser timeout via the UNIQUE INDEX from
 * migration 0005). The SPA returns the result in a single request. If a
 * long-running sweep is needed, invoke the same `reconcileTagEvents` from
 * a Cloudflare `scheduled` handler with `ctx.waitUntil` so the HTTP
 * subrequest limit does not apply to the same degree.
 */
adminRoute.post("/reconcile-tags", async (c) => {
  const now = Date.now();
  if (now - lastReconcileStart < RECONCILE_MIN_INTERVAL_MS) {
    const waitSec = Math.max(
      1,
      Math.ceil(
        (RECONCILE_MIN_INTERVAL_MS - (now - lastReconcileStart)) / 1000,
      ),
    );
    return c.json(
      { ok: false, error: "reconcile rate limited", retryAfterSeconds: waitSec },
      429,
    );
  }
  lastReconcileStart = now;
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
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  try {
    const report = await buildValidationReport(
      c.env,
      range.from,
      range.to,
      filterIsaIds,
    );
    return c.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("buildValidationReport failed", err);
    return c.json({ error: message }, 500);
  }
});

/**
 * `GET /api/admin/transfer-handoff-funnel-diagnostics` — counts of source-table
 * rows in range, map coverage, and webhook freshness for the new combined
 * funnel. Used by the diagnostics drawer / manager troubleshooting flow.
 */
adminRoute.get("/transfer-handoff-funnel-diagnostics", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  try {
    const report = await computeTransferHandoffFunnelDiagnostics(
      c.env,
      range.from,
      range.to,
      { isaIds: filterIsaIds },
    );
    return c.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("computeTransferHandoffFunnelDiagnostics failed", err);
    return c.json({ error: message }, 500);
  }
});

/**
 * `GET /api/admin/funnel-warnings` — anomaly detection feed used by the
 * funnel card's warnings pill + modal. Read-only; cookie-auth required.
 */
adminRoute.get("/funnel-warnings", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  try {
    const report = await computeFunnelWarnings(c.env, range.from, range.to, {
      isaIds: filterIsaIds,
    });
    return c.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("computeFunnelWarnings failed", err);
    return c.json({ error: message }, 500);
  }
});

/**
 * `GET /api/admin/funnel-maps` — read all three map tables for the manager
 * UI; `PUT /api/admin/funnel-maps/:kind` writes a single mapping. The
 * write is a small upsert so the UI can show a diff and we never bulk
 * overwrite human edits.
 */
adminRoute.get("/funnel-maps", async (c) => {
  const [pipeline, leadStage, apptOutcome] = await Promise.all([
    c.env.DB.prepare(
      `SELECT pipeline_stage_id, pipeline_id, stage_class, display_label, updated_at
       FROM pipeline_stage_map ORDER BY pipeline_id, display_label`,
    ).all<{
      pipeline_stage_id: number;
      pipeline_id: number | null;
      stage_class: string;
      display_label: string | null;
      updated_at: string;
    }>(),
    c.env.DB.prepare(
      `SELECT stage_name, stage_class, updated_at FROM lead_stage_map ORDER BY stage_name`,
    ).all<{
      stage_name: string;
      stage_class: string;
      updated_at: string;
    }>(),
    c.env.DB.prepare(
      `SELECT outcome_id, outcome_class, display_label, updated_at FROM appointment_outcome_map ORDER BY display_label`,
    ).all<{
      outcome_id: number;
      outcome_class: string;
      display_label: string | null;
      updated_at: string;
    }>(),
  ]);
  return c.json({
    pipeline_stage_map: pipeline.results ?? [],
    lead_stage_map: leadStage.results ?? [],
    appointment_outcome_map: apptOutcome.results ?? [],
  });
});

const VALID_PIPELINE_CLASSES = [
  "unmapped",
  "opportunity",
  "in_contract",
  "inspection_complete",
  "closed_won",
  "closed_lost",
  "reactivated",
];
const VALID_LEAD_CLASSES = [
  "unmapped",
  "in_contract",
  "closed_won",
  "closed_lost",
  "reactivated",
];
const VALID_OUTCOME_CLASSES = [
  "unmapped",
  "set",
  "held",
  "no_show",
  "cancelled",
];

adminRoute.put("/funnel-maps/pipeline-stage", async (c) => {
  let body: { pipeline_stage_id?: number; stage_class?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body.pipeline_stage_id !== "number") {
    return c.json({ error: "expected pipeline_stage_id (number)" }, 400);
  }
  if (typeof body.stage_class !== "string" || !VALID_PIPELINE_CLASSES.includes(body.stage_class)) {
    return c.json(
      { error: `expected stage_class in ${VALID_PIPELINE_CLASSES.join("|")}` },
      400,
    );
  }
  await c.env.DB.prepare(
    `INSERT INTO pipeline_stage_map (pipeline_stage_id, stage_class, updated_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(pipeline_stage_id) DO UPDATE SET
       stage_class = excluded.stage_class,
       updated_at  = excluded.updated_at`,
  )
    .bind(body.pipeline_stage_id, body.stage_class)
    .run();
  return c.json({ ok: true });
});

adminRoute.put("/funnel-maps/lead-stage", async (c) => {
  let body: { stage_name?: string; stage_class?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body.stage_name !== "string" || !body.stage_name.trim()) {
    return c.json({ error: "expected stage_name (non-empty string)" }, 400);
  }
  if (typeof body.stage_class !== "string" || !VALID_LEAD_CLASSES.includes(body.stage_class)) {
    return c.json(
      { error: `expected stage_class in ${VALID_LEAD_CLASSES.join("|")}` },
      400,
    );
  }
  await c.env.DB.prepare(
    `INSERT INTO lead_stage_map (stage_name, stage_class, updated_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(stage_name) DO UPDATE SET
       stage_class = excluded.stage_class,
       updated_at  = excluded.updated_at`,
  )
    .bind(body.stage_name, body.stage_class)
    .run();
  return c.json({ ok: true });
});

adminRoute.put("/funnel-maps/appointment-outcome", async (c) => {
  let body: { outcome_id?: number; outcome_class?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body.outcome_id !== "number") {
    return c.json({ error: "expected outcome_id (number)" }, 400);
  }
  if (typeof body.outcome_class !== "string" || !VALID_OUTCOME_CLASSES.includes(body.outcome_class)) {
    return c.json(
      { error: `expected outcome_class in ${VALID_OUTCOME_CLASSES.join("|")}` },
      400,
    );
  }
  await c.env.DB.prepare(
    `INSERT INTO appointment_outcome_map (outcome_id, outcome_class, updated_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(outcome_id) DO UPDATE SET
       outcome_class = excluded.outcome_class,
       updated_at    = excluded.updated_at`,
  )
    .bind(body.outcome_id, body.outcome_class)
    .run();
  return c.json({ ok: true });
});

/**
 * `POST /api/admin/backfill-transfer-events-from-log` — materialize `transfer_events`
 * rows for first-in-range `ISA_TRANSFER_SUCCESSFUL` tag_event_log rows that have no
 * matching `transfer_events` row in the same window (same cohort as
 * `reconciliation.taggedWithoutTransferEvent`). Inserted rows are `status=stale` with
 * `qa_status=pending` (defaults) so the Transfer detail table and QA summary align with KPIs.
 *
 * Query: `from`, `to`, optional `isaIds` / `isaId` (same as other stats).
 * JSON body: `{ "apply": true }` to insert; omit or `false` for dry-run counts only.
 */
adminRoute.post("/backfill-transfer-events-from-log", async (c) => {
  const url = new URL(c.req.url);
  const isaIdParam = url.searchParams.get("isaId");
  const isaIdsParam = url.searchParams.get("isaIds");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
    );
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  const filterIsaIds: number[] = [];
  if (isaIdsParam) {
    for (const part of isaIdsParam.split(",")) {
      const id = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(id)) filterIsaIds.push(id);
    }
  } else if (isaIdParam) {
    const id = Number.parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    filterIsaIds.push(id);
  }

  let apply = false;
  try {
    const body = (await c.req.json()) as { apply?: boolean };
    apply = body.apply === true;
  } catch {
    /* empty body → dry run */
  }

  if (apply) {
    const now = Date.now();
    if (now - lastBackfillTransferEventsApply < RECONCILE_MIN_INTERVAL_MS) {
      const waitSec = Math.max(
        1,
        Math.ceil(
          (RECONCILE_MIN_INTERVAL_MS - (now - lastBackfillTransferEventsApply)) / 1000,
        ),
      );
      return c.json(
        {
          ok: false,
          error: "backfill rate limited",
          retryAfterSeconds: waitSec,
        },
        429,
      );
    }
    lastBackfillTransferEventsApply = now;
  }

  try {
    const result = await backfillTransferEventsFromTagLog(c.env, {
      fromIso: range.from,
      toIso: range.to,
      isaIds: filterIsaIds,
      dryRun: !apply,
      restrictToActiveIsaRoster: true,
    });
    return c.json({ ok: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("backfillTransferEventsFromTagLog failed", err);
    return c.json({ ok: false, error: message }, 500);
  }
});
