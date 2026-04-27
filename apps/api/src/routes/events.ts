import { Hono } from "hono";
import type { AppContext } from "../env.js";

export const eventsRoute = new Hono<AppContext>();

eventsRoute.get("/recent", async (c) => {
  const url = new URL(c.req.url);
  const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 200);

  const rows = await c.env.DB.prepare(
    `SELECT te.id, te.tag, te.fub_person_id, te.isa_user_id, te.occurred_at,
            i.name AS isa_name,
            l.phone AS lead_phone, l.email AS lead_email, l.source AS lead_source, l.lead_url AS lead_url
     FROM tag_events te
     LEFT JOIN isas i ON i.fub_user_id = te.isa_user_id
     LEFT JOIN leads l ON l.fub_person_id = te.fub_person_id
     ORDER BY te.occurred_at DESC, te.id DESC
     LIMIT ?`,
  )
    .bind(limit)
    .all();

  return c.json({ rows: rows.results ?? [] });
});
