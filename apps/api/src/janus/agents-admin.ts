/**
 * @file apps/api/src/janus/agents-admin.ts
 * @purpose Cookie-authed admin handlers — create / rotate / revoke / list Janus agents and Bearer keys.
 * @connections apps/api/src/janus/router.ts (mount under `/api/janus/agents`), apps/api/src/janus/repo.ts, apps/api/src/janus/tokens.ts
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * The plaintext Bearer token is **only** returned by `create` and `rotate`.
 * After that the operator has the prefix (first 12 chars) and the agent
 * record; the full plaintext is unrecoverable from D1. Admin role is not
 * yet a project concept — these handlers gate on the existing cookie
 * auth (already applied at `/api/*` in `apps/api/src/index.ts`); see the
 * 2026-05-20 decisions entry for the future role-gate plan.
 *
 * TODO[Hephaestus-janus-admin]: add an explicit admin-role check once the
 * project introduces a roles concept (currently any cookie-authed user is
 * implicitly an admin per the prompt's escape hatch).
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import {
  JanusRepo,
  projectAgentPublic,
  utcStartOfTodayMs,
} from "./repo.js";
import {
  generateAgentId,
  generateKeyId,
  generatePlaintextToken,
  sha256Hex,
  tokenPrefix,
} from "./tokens.js";

interface CreateAgentBody {
  name?: unknown;
  subdomain?: unknown;
}

function readString(v: unknown, max = 200): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (trimmed.length === 0 || trimmed.length > max) return null;
  return trimmed;
}

const CREATE_INSTRUCTIONS =
  'Paste plaintextToken into the Janus extension Settings → "Dashboard Sync Key". Will not be shown again.';

export const agentsAdminRoute = new Hono<AppContext>();

agentsAdminRoute.get("/", async (c) => {
  const repo = new JanusRepo(c.env.DB);
  const [rows, dialsToday] = await Promise.all([
    repo.listAgentsWithSummary(),
    repo.sumDialsTodayPerAgent(utcStartOfTodayMs()),
  ]);
  const agents = rows.map((r) => projectAgentPublic(r, dialsToday.get(r.id) ?? 0));
  return c.json({ ok: true, agents });
});

agentsAdminRoute.post("/", async (c) => {
  let body: CreateAgentBody;
  try {
    body = (await c.req.json()) as CreateAgentBody;
  } catch {
    return c.json({ ok: false, error: "invalid_body" }, 400);
  }
  const name = readString(body.name);
  if (!name) {
    return c.json({ ok: false, error: "invalid_name" }, 400);
  }
  const subdomain = readString(body.subdomain) ?? null;

  const repo = new JanusRepo(c.env.DB);
  const now = Date.now();

  const agentId = generateAgentId();
  const keyId = generateKeyId();
  const plaintext = generatePlaintextToken();
  const prefix = tokenPrefix(plaintext);
  const hash = await sha256Hex(plaintext);

  await repo.insertAgent({ id: agentId, name, subdomain, createdAtMs: now });
  await repo.insertKey({
    id: keyId,
    agentId,
    tokenHash: hash,
    tokenPrefix: prefix,
    createdAtMs: now,
  });

  return c.json({
    ok: true,
    agent: projectAgentPublic(
      {
        id: agentId,
        name,
        subdomain,
        status: "active",
        created_at: now,
        last_seen_at: null,
        token_prefix: prefix,
        latest_sync_timestamp: null,
        latest_dials: null,
        latest_received_at: null,
      },
      0,
    ),
    plaintextToken: plaintext,
    instructions: CREATE_INSTRUCTIONS,
  });
});

agentsAdminRoute.post("/:id/rotate", async (c) => {
  const id = c.req.param("id");
  if (!id) return c.json({ ok: false, error: "missing_agent_id" }, 400);

  const repo = new JanusRepo(c.env.DB);
  const agent = await repo.getAgent(id);
  if (!agent) {
    return c.json({ ok: false, error: "agent_not_found" }, 404);
  }
  if (agent.status !== "active") {
    return c.json({ ok: false, error: "agent_revoked" }, 409);
  }

  const now = Date.now();
  await repo.revokeAllKeysForAgent(id, now);

  const keyId = generateKeyId();
  const plaintext = generatePlaintextToken();
  const prefix = tokenPrefix(plaintext);
  const hash = await sha256Hex(plaintext);

  await repo.insertKey({
    id: keyId,
    agentId: id,
    tokenHash: hash,
    tokenPrefix: prefix,
    createdAtMs: now,
  });

  return c.json({
    ok: true,
    agent: projectAgentPublic(
      {
        id: agent.id,
        name: agent.name,
        subdomain: agent.subdomain,
        status: agent.status,
        created_at: agent.created_at,
        last_seen_at: agent.last_seen_at,
        token_prefix: prefix,
        latest_sync_timestamp: null,
        latest_dials: null,
        latest_received_at: null,
      },
      null,
    ),
    plaintextToken: plaintext,
    instructions: CREATE_INSTRUCTIONS,
  });
});

agentsAdminRoute.post("/:id/revoke", async (c) => {
  const id = c.req.param("id");
  if (!id) return c.json({ ok: false, error: "missing_agent_id" }, 400);

  const repo = new JanusRepo(c.env.DB);
  const agent = await repo.getAgent(id);
  if (!agent) {
    return c.json({ ok: false, error: "agent_not_found" }, 404);
  }

  const now = Date.now();
  await repo.setAgentStatus(id, "revoked");
  await repo.revokeAllKeysForAgent(id, now);

  return c.json({
    ok: true,
    agent: projectAgentPublic(
      {
        id: agent.id,
        name: agent.name,
        subdomain: agent.subdomain,
        status: "revoked",
        created_at: agent.created_at,
        last_seen_at: agent.last_seen_at,
        token_prefix: null,
        latest_sync_timestamp: null,
        latest_dials: null,
        latest_received_at: null,
      },
      null,
    ),
  });
});
