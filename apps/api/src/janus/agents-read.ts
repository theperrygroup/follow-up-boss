/**
 * @file apps/api/src/janus/agents-read.ts
 * @purpose Cookie-authed read endpoints — `GET /api/agents/live` and `GET /api/agents/:agentId`.
 * @connections apps/api/src/index.ts (mount under `/api/agents`), apps/api/src/janus/repo.ts
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * `live` returns one row per **active** agent that has at least one
 * snapshot for the current calendar day (server UTC). Agents with no
 * snapshots that day are intentionally omitted so the SPA tile grid is
 * clean. Numeric fields are kept numeric for Recharts compatibility —
 * never coerced to strings here.
 *
 * `:agentId` returns the latest snapshot plus the last 30 history rows
 * (newest first) regardless of agent status, so audit / debug flows can
 * still see snapshots from a recently revoked agent.
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import {
  JanusRepo,
  projectAgentLive,
  projectSnapshotLatest,
  utcStartOfTodayMs,
} from "./repo.js";

const HISTORY_LIMIT = 30;

export const agentsReadRoute = new Hono<AppContext>();

agentsReadRoute.get("/live", async (c) => {
  const repo = new JanusRepo(c.env.DB);
  const todayStart = utcStartOfTodayMs();
  const rows = await repo.listLiveAgents(todayStart);

  const agents = rows.map((row) => {
    const lastSeen = (row as unknown as { last_seen_at_join: number | null })
      .last_seen_at_join;
    return projectAgentLive(row, lastSeen ?? null);
  });

  return c.json({
    ok: true,
    asOf: new Date().toISOString(),
    agents,
  });
});

agentsReadRoute.get("/:agentId", async (c) => {
  const agentId = c.req.param("agentId");
  if (!agentId) {
    return c.json({ ok: false, error: "missing_agent_id" }, 400);
  }

  const repo = new JanusRepo(c.env.DB);
  const agent = await repo.getAgent(agentId);
  if (!agent) {
    return c.json({ ok: false, error: "agent_not_found" }, 404);
  }

  const [latestRow, historyRows] = await Promise.all([
    repo.getLatestSnapshot(agentId),
    repo.listHistoryForAgent(agentId, HISTORY_LIMIT),
  ]);

  const latest = latestRow ? projectSnapshotLatest(latestRow) : null;

  const history = historyRows.map((row) => {
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
    return {
      syncTimestamp: row.sync_timestamp,
      receivedAt: new Date(row.received_at).toISOString(),
      payload,
    };
  });

  return c.json({
    ok: true,
    agent: {
      id: agent.id,
      name: agent.name,
      subdomain: agent.subdomain,
      status: agent.status,
      createdAt: new Date(agent.created_at).toISOString(),
      lastSeenAt:
        agent.last_seen_at == null
          ? null
          : new Date(agent.last_seen_at).toISOString(),
    },
    latest,
    history,
  });
});
