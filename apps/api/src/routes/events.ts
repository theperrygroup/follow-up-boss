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
     ORDER BY te.occurred_at DESC
     LIMIT ?`,
  )
    .bind(limit)
    .all();

  return c.json({ rows: rows.results ?? [] });
});

eventsRoute.get("/stream", async (c) => {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };
      send("hello", { ts: new Date().toISOString() });
      let lastSeenId = 0;
      const seed = await c.env.DB.prepare(`SELECT MAX(id) AS m FROM tag_events`).first<{ m: number | null }>();
      lastSeenId = seed?.m ?? 0;

      const POLL_MS = 5000;
      let pollTimeout: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;

      const schedulePoll = () => {
        if (stopped) return;
        pollTimeout = setTimeout(() => {
          void (async () => {
            if (stopped) return;
            try {
              const rows = await c.env.DB.prepare(
                `SELECT te.id, te.tag, te.fub_person_id, te.isa_user_id, te.occurred_at,
                        i.name AS isa_name
                 FROM tag_events te
                 LEFT JOIN isas i ON i.fub_user_id = te.isa_user_id
                 WHERE te.id > ?
                 ORDER BY te.id ASC
                 LIMIT 50`,
              )
                .bind(lastSeenId)
                .all<{
                  id: number;
                  tag: string;
                  fub_person_id: number;
                  isa_user_id: number | null;
                  occurred_at: string;
                  isa_name: string | null;
                }>();
              for (const r of rows.results ?? []) {
                send("tag_event", r);
                lastSeenId = r.id;
              }
              send("ping", { ts: new Date().toISOString() });
            } catch (err) {
              console.error("SSE poll error", err);
            } finally {
              if (!stopped) schedulePoll();
            }
          })();
        }, POLL_MS);
      };

      schedulePoll();

      c.req.raw.signal.addEventListener("abort", () => {
        stopped = true;
        if (pollTimeout !== undefined) clearTimeout(pollTimeout);
        controller.close();
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
});
