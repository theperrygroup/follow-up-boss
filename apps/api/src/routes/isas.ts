/**
 * @file apps/api/src/routes/isas.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { FubClient } from "../services/fub.js";

export const isasRoute = new Hono<AppContext>();

isasRoute.get("/", async (c) => {
  const include = c.req.query("include");
  const includeAll = include === "all";
  const sql = includeAll
    ? `SELECT fub_user_id, name, email, active, created_at FROM isas ORDER BY name ASC`
    : `SELECT fub_user_id, name, email, active, created_at FROM isas WHERE active = 1 ORDER BY name ASC`;
  const rows = await c.env.DB.prepare(sql).all<{
    fub_user_id: number;
    name: string | null;
    email: string | null;
    active: 0 | 1;
    created_at: string;
  }>();
  return c.json({ rows: rows.results ?? [] });
});

isasRoute.put("/:id", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id)) return c.json({ error: "bad id" }, 400);
  const body = await c.req.json<{ name?: string; email?: string; active?: boolean }>();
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
