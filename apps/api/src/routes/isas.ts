/**
 * @file apps/api/src/routes/isas.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-19
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";

export const isasRoute = new Hono<AppContext>();

const ISA_ROW_SELECT = `SELECT fub_user_id, name, email, active, departed_at, created_at FROM isas`;

type IsaDbRow = {
  fub_user_id: number;
  name: string | null;
  email: string | null;
  active: 0 | 1;
  departed_at: string | null;
  created_at: string;
};

/** Outbound call predicate (legacy rows use `is_incoming` only). */
const SQL_OUTBOUND_CALL =
  "(c.call_type = 'outbound' OR (c.call_type IS NULL AND c.is_incoming = 0))";

const SQL_CALL_TS = "COALESCE(c.created_at, c.called_at)";

isasRoute.get("/activation-hints", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT
       i.fub_user_id,
       i.name,
       CASE WHEN EXISTS (
         SELECT 1 FROM calls c
         WHERE CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) = i.fub_user_id
           AND ${SQL_OUTBOUND_CALL}
           AND datetime(${SQL_CALL_TS}) >= datetime('now', '-7 days')
       ) THEN 1 ELSE 0 END AS has_recent_calls_7d,
       CASE WHEN EXISTS (
         SELECT 1 FROM tag_events te
         WHERE te.isa_user_id = i.fub_user_id
           AND datetime(te.occurred_at) >= datetime('now', '-7 days')
       ) THEN 1 ELSE 0 END AS has_recent_tag_events_7d,
       (
         SELECT MAX(ts) FROM (
           SELECT datetime(${SQL_CALL_TS}) AS ts
           FROM calls c
           WHERE CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) = i.fub_user_id
             AND ${SQL_OUTBOUND_CALL}
             AND datetime(${SQL_CALL_TS}) >= datetime('now', '-7 days')
           UNION ALL
           SELECT datetime(te.occurred_at) AS ts
           FROM tag_events te
           WHERE te.isa_user_id = i.fub_user_id
             AND datetime(te.occurred_at) >= datetime('now', '-7 days')
         )
       ) AS last_activity_at
     FROM isas i
     WHERE i.active = 0
     ORDER BY (last_activity_at IS NULL), last_activity_at DESC, i.name ASC`,
  ).all<{
    fub_user_id: number;
    name: string | null;
    has_recent_calls_7d: 0 | 1;
    has_recent_tag_events_7d: 0 | 1;
    last_activity_at: string | null;
  }>();

  const hints = (rows.results ?? []).map((r) => ({
    fub_user_id: r.fub_user_id,
    name: r.name,
    has_recent_calls_7d: r.has_recent_calls_7d === 1,
    has_recent_tag_events_7d: r.has_recent_tag_events_7d === 1,
    last_activity_at: r.last_activity_at,
  }));

  return c.json({ rows: hints });
});

isasRoute.get("/", async (c) => {
  const include = c.req.query("include");
  const includeAll = include === "all";
  const sql = includeAll
    ? `${ISA_ROW_SELECT} ORDER BY name ASC`
    : `${ISA_ROW_SELECT} WHERE active = 1 AND departed_at IS NULL ORDER BY name ASC`;
  const rows = await c.env.DB.prepare(sql).all<IsaDbRow>();
  return c.json({ rows: rows.results ?? [] });
});

isasRoute.put("/:id", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "bad id" }, 400);
  const body = await c.req.json<{
    name?: string;
    email?: string;
    active?: boolean;
    departed_at?: string | null;
  }>();

  let departedAtBind: string | null | undefined;
  if (body.departed_at !== undefined) {
    if (body.departed_at === null) {
      departedAtBind = null;
    } else if (typeof body.departed_at === "string" && body.departed_at.length > 0) {
      departedAtBind = body.departed_at;
    } else {
      departedAtBind = new Date().toISOString();
    }
  }

  if (departedAtBind !== undefined) {
    await c.env.DB.prepare(
      `UPDATE isas SET
         name = COALESCE(?, name),
         email = COALESCE(?, email),
         active = COALESCE(?, active),
         departed_at = ?
       WHERE fub_user_id = ?`,
    )
      .bind(
        body.name ?? null,
        body.email ?? null,
        body.active === undefined ? null : body.active ? 1 : 0,
        departedAtBind,
        id,
      )
      .run();
  } else {
    await c.env.DB.prepare(
      `UPDATE isas SET
         name = COALESCE(?, name),
         email = COALESCE(?, email),
         active = COALESCE(?, active)
       WHERE fub_user_id = ?`,
    )
      .bind(
        body.name ?? null,
        body.email ?? null,
        body.active === undefined ? null : body.active ? 1 : 0,
        id,
      )
      .run();
  }
  return c.json({ ok: true });
});

isasRoute.post("/sync", async (c) => {
  const fub = new FubClient(c.env);
  const db = new Db(c.env);
  let imported = 0;
  let offset = 0;
  const limit = 100;

  for (;;) {
    const page = await fub.listUsers({ limit, offset });
    const users = page.users ?? [];
    if (users.length === 0) break;
    for (const u of users) {
      await db.upsertIsa({ id: u.id, name: u.name ?? null, email: u.email ?? null });
      imported++;
    }
    if (users.length < limit) break;
    offset += limit;
    if (offset > 1000) break;
  }

  return c.json({ ok: true, imported });
});
