import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { Db } from "../services/d1.js";
import { ISA_TAGS, isIsaTag } from "@fub-isa/shared/tags";
import type { IsaTag } from "@fub-isa/shared/tags";
import type {
  AgentReceiveLeaderboardRow,
  KpiSummary,
  LeaderboardRow,
  TransferQaStatus,
  TransferEventDetail,
  TransferStatBucket,
} from "@fub-isa/shared/types";
import { clampRange } from "../lib/time.js";
import { bucketKey } from "../lib/buckets.js";

export const statsRoute = new Hono<AppContext>();
const TRANSFER_QA_STATUSES: TransferQaStatus[] = ["pending", "approved", "rejected"];

statsRoute.get("/transfers", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const granularity =
    url.searchParams.get("granularity") === "hour" ? "hour" : "day";
  const isaIdParam = url.searchParams.get("isaId");
  const tagParam = url.searchParams.get("tag");

  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const tag: IsaTag =
    tagParam && isIsaTag(tagParam) ? tagParam : "ISA_TRANSFER_SUCCESSFUL";

  const params: (string | number)[] = [tag, range.from, range.to];
  let isaClause = "";
  if (isaIdParam) {
    const id = parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    isaClause = "AND te.isa_user_id = ?";
    params.push(id);
  }

  const sql = `
    SELECT te.occurred_at AS occurred_at,
           te.isa_user_id AS isa_user_id,
           i.name AS isa_name
    FROM tag_events te
    LEFT JOIN isas i ON i.fub_user_id = te.isa_user_id
    WHERE te.tag = ?
      AND te.occurred_at >= ?
      AND te.occurred_at < ?
      ${isaClause}
  `;
  const raw = await c.env.DB.prepare(sql)
    .bind(...params)
    .all<{
      occurred_at: string;
      isa_user_id: number | null;
      isa_name: string | null;
    }>();

  const tz = c.env.APP_TZ || "UTC";
  const agg = new Map<string, TransferStatBucket>();
  for (const row of raw.results ?? []) {
    const bucket = bucketKey(row.occurred_at, granularity, tz);
    const key = `${bucket}|${row.isa_user_id ?? "null"}|${row.isa_name ?? ""}`;
    const existing = agg.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      agg.set(key, {
        bucket,
        isa_user_id: row.isa_user_id,
        isa_name: row.isa_name,
        count: 1,
      });
    }
  }

  const rows = [...agg.values()].sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket < b.bucket ? -1 : 1;
    return b.count - a.count;
  });

  return c.json({ from: range.from, to: range.to, granularity, tag, rows });
});

statsRoute.get("/leaderboard", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  const isaIdParam = url.searchParams.get("isaId");
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const params: (string | number)[] = [range.from, range.to];
  let isaClause = "";
  if (isaIdParam) {
    const id = parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    isaClause = "AND te.isa_user_id = ?";
    params.push(id);
  }

  const isaSql = `
    SELECT te.isa_user_id AS isa_user_id,
           i.name AS isa_name,
           SUM(CASE WHEN te.tag = 'ISA_TRANSFER_SUCCESSFUL' THEN 1 ELSE 0 END) AS successful,
           SUM(CASE WHEN te.tag = 'ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE' THEN 1 ELSE 0 END) AS attempted_unavailable,
           SUM(CASE WHEN te.tag = 'ISA_TRANSFER_UNSUCCESSFUL' THEN 1 ELSE 0 END) AS unsuccessful,
           SUM(CASE WHEN te.tag = 'ISA-Working' THEN 1 ELSE 0 END) AS working,
           SUM(CASE WHEN te.tag = 'ISA-Recycle' THEN 1 ELSE 0 END) AS recycled,
           SUM(CASE WHEN te.tag = 'ISA-Viewed' THEN 1 ELSE 0 END) AS viewed,
           COUNT(*) AS total_touches
    FROM tag_events te
    INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
    WHERE te.occurred_at >= ?
      AND te.occurred_at < ?
      AND te.isa_user_id IS NOT NULL
      ${isaClause}
    GROUP BY te.isa_user_id, i.name
    ORDER BY successful DESC, total_touches DESC
  `;
  const rows = await c.env.DB.prepare(isaSql)
    .bind(...params)
    .all<LeaderboardRow>();

  const agentSql = `
    SELECT te.transferred_to_agent_id AS agent_user_id,
           ag.name AS agent_name,
           COUNT(*) AS transfers_received
    FROM transfer_events te
    INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1
    LEFT JOIN isas ag ON ag.fub_user_id = te.transferred_to_agent_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      AND te.transferred_to_agent_id IS NOT NULL
      ${isaClause}
    GROUP BY te.transferred_to_agent_id, ag.name
    ORDER BY transfers_received DESC
  `;
  const agentRows = await c.env.DB.prepare(agentSql)
    .bind(...params)
    .all<AgentReceiveLeaderboardRow>();

  return c.json({
    from: range.from,
    to: range.to,
    rows: rows.results ?? [],
    agent_rows: agentRows.results ?? [],
  });
});

statsRoute.get("/summary", async (c) => {
  const url = new URL(c.req.url);
  const fromParam = url.searchParams.get("from") ?? undefined;
  const toParam = url.searchParams.get("to") ?? undefined;
  let range: { from: string; to: string };
  try {
    range = clampRange(fromParam, toParam);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const sql = `
    SELECT
      SUM(CASE WHEN tag = 'ISA_TRANSFER_SUCCESSFUL' THEN 1 ELSE 0 END) AS successful,
      SUM(CASE WHEN tag = 'ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE' THEN 1 ELSE 0 END) AS attempted_unavailable,
      SUM(CASE WHEN tag = 'ISA_TRANSFER_UNSUCCESSFUL' THEN 1 ELSE 0 END) AS unsuccessful,
      SUM(CASE WHEN tag = 'ISA-Working' THEN 1 ELSE 0 END) AS working,
      SUM(CASE WHEN tag = 'ISA-Recycle' THEN 1 ELSE 0 END) AS recycled,
      SUM(CASE WHEN tag = 'ISA-Viewed' THEN 1 ELSE 0 END) AS viewed,
      COUNT(DISTINCT fub_person_id) AS unique_leads_touched,
      COUNT(DISTINCT isa_user_id) AS active_isas
    FROM tag_events
    WHERE occurred_at >= ? AND occurred_at < ?
  `;
  const row = await c.env.DB.prepare(sql)
    .bind(range.from, range.to)
    .first<Omit<KpiSummary, "from" | "to">>();
  const summary: KpiSummary = {
    from: range.from,
    to: range.to,
    successful: row?.successful ?? 0,
    attempted_unavailable: row?.attempted_unavailable ?? 0,
    unsuccessful: row?.unsuccessful ?? 0,
    working: row?.working ?? 0,
    recycled: row?.recycled ?? 0,
    viewed: row?.viewed ?? 0,
    unique_leads_touched: row?.unique_leads_touched ?? 0,
    active_isas: row?.active_isas ?? 0,
  };
  return c.json(summary);
});

statsRoute.get("/transfer-events", async (c) => {
  const url = new URL(c.req.url);
  const status = url.searchParams.get("status");
  const isaIdParam = url.searchParams.get("isaId");
  let range: { from: string; to: string };
  try {
    range = clampRange(
      url.searchParams.get("from") ?? undefined,
      url.searchParams.get("to") ?? undefined,
      7,
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const params: (string | number)[] = [range.from, range.to];
  let extra = "";
  if (status && ["monitoring", "resolved", "stale"].includes(status)) {
    extra += " AND te.status = ?";
    params.push(status);
  }
  if (isaIdParam) {
    const id = parseInt(isaIdParam, 10);
    if (!Number.isFinite(id)) return c.json({ error: "bad isaId" }, 400);
    extra += " AND te.isa_user_id = ?";
    params.push(id);
  }

  const sql = `
    SELECT te.*,
           i.name AS isa_name,
           ag.name AS transferred_to_agent_name,
           l.phone AS lead_phone, l.email AS lead_email,
           l.source AS lead_source, l.lead_url AS lead_url
    FROM transfer_events te
    LEFT JOIN isas i ON i.fub_user_id = te.isa_user_id
    LEFT JOIN isas ag ON ag.fub_user_id = te.transferred_to_agent_id
    LEFT JOIN leads l ON l.fub_person_id = te.fub_person_id
    WHERE te.transferred_at >= ?
      AND te.transferred_at < ?
      ${extra}
    ORDER BY te.transferred_at DESC
    LIMIT 200
  `;

  const rows = await c.env.DB.prepare(sql).bind(...params).all<{
    id: number;
    fub_person_id: number;
    isa_user_id: number | null;
    isa_name: string | null;
    transferred_at: string;
    status: "monitoring" | "resolved" | "stale";
    transferred_to_agent_id: number | null;
    transferred_to_agent_name: string | null;
    agent_assigned_at: string | null;
    monitor_until: string;
    qa_status: TransferQaStatus;
    qa_status_at: string | null;
    lead_phone: string | null;
    lead_email: string | null;
    lead_source: string | null;
    lead_url: string | null;
  }>();

  const ids = (rows.results ?? []).map((r) => r.id);
  const callsByTransfer = new Map<number, TransferEventDetail["calls"]>();
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    const callRows = await c.env.DB.prepare(
      `SELECT fub_call_id, transfer_event_id, called_at, duration_seconds, outcome, is_incoming, recording_url
       FROM calls WHERE transfer_event_id IN (${placeholders}) ORDER BY called_at ASC`,
    )
      .bind(...ids)
      .all<{
        fub_call_id: number;
        transfer_event_id: number;
        called_at: string;
        duration_seconds: number;
        outcome: string | null;
        is_incoming: 0 | 1;
        recording_url: string | null;
      }>();
    for (const cr of callRows.results ?? []) {
      const list = callsByTransfer.get(cr.transfer_event_id) ?? [];
      list.push({
        fub_call_id: cr.fub_call_id,
        called_at: cr.called_at,
        duration_seconds: cr.duration_seconds,
        outcome: cr.outcome,
        is_incoming: cr.is_incoming,
        recording_url: cr.recording_url,
      });
      callsByTransfer.set(cr.transfer_event_id, list);
    }
  }

  const detail: TransferEventDetail[] = (rows.results ?? []).map((r) => ({
    id: r.id,
    fub_person_id: r.fub_person_id,
    isa_user_id: r.isa_user_id,
    isa_name: r.isa_name,
    transferred_at: r.transferred_at,
    status: r.status,
    transferred_to_agent_id: r.transferred_to_agent_id,
    transferred_to_agent_name: r.transferred_to_agent_name,
    agent_assigned_at: r.agent_assigned_at,
    monitor_until: r.monitor_until,
    qa_status: r.qa_status,
    qa_status_at: r.qa_status_at,
    lead: {
      phone: r.lead_phone,
      email: r.lead_email,
      source: r.lead_source,
      lead_url: r.lead_url,
    },
    calls: callsByTransfer.get(r.id) ?? [],
  }));

  return c.json({ from: range.from, to: range.to, rows: detail });
});

statsRoute.patch("/transfer-events/:id/qa-status", async (c) => {
  const transferId = parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(transferId)) return c.json({ error: "bad transfer id" }, 400);

  const body = await c.req.json<{ qaStatus?: string }>();
  const qaStatus = body.qaStatus;
  if (!qaStatus || !TRANSFER_QA_STATUSES.includes(qaStatus as TransferQaStatus)) {
    return c.json({ error: "bad qaStatus" }, 400);
  }

  const db = new Db(c.env);
  const updated = await db.updateTransferQaStatus({
    transferId,
    qaStatus: qaStatus as TransferQaStatus,
  });
  if (!updated) return c.json({ error: "transfer not found" }, 404);

  return c.json(updated);
});

statsRoute.get("/tags", (c) => c.json({ tags: ISA_TAGS }));
