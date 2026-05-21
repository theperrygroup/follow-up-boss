/**
 * @file apps/api/test/janus-sync.test.ts
 * @purpose Vitest coverage for `POST /api/janus/sync` — Bearer auth, idempotency, latest upsert, audit log.
 * @connections apps/api/src/janus/router.ts, apps/api/src/janus/sync.ts, apps/api/src/janus/auth-bearer.ts
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { janusRouter } from "../src/janus/router.js";
import { sha256Hex, tokenPrefix } from "../src/janus/tokens.js";
import {
  createJanusMockState,
  makeJanusMockEnv,
  type JanusMockState,
} from "./janus-mock-d1.js";

const SAMPLE_PATH = fileURLToPath(
  new URL("../src/janus/__fixtures__/sample-payload.json", import.meta.url),
);
const SAMPLE_TEXT = readFileSync(SAMPLE_PATH, "utf8");

interface Seeded {
  state: JanusMockState;
  plaintext: string;
  agentId: string;
}

async function seedAgentWithKey(opts?: {
  agentStatus?: "active" | "revoked";
  keyRevoked?: boolean;
  plaintext?: string;
}): Promise<Seeded> {
  const state = createJanusMockState();
  const agentId = "agent_test_001";
  const plaintext = opts?.plaintext ?? "janus_unit_test_plaintext_value_AAAA";
  const prefix = tokenPrefix(plaintext);
  const hash = await sha256Hex(plaintext);
  state.agents.set(agentId, {
    id: agentId,
    name: "Unit Tester",
    subdomain: "theperry2",
    status: opts?.agentStatus ?? "active",
    created_at: 1_700_000_000_000,
    last_seen_at: null,
  });
  state.keys.set("key_001", {
    id: "key_001",
    agent_id: agentId,
    token_hash: hash,
    token_prefix: prefix,
    created_at: 1_700_000_000_000,
    revoked_at: opts?.keyRevoked ? 1_700_000_001_000 : null,
  });
  return { state, plaintext, agentId };
}

function syncRequest(plaintext: string | null, body: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (plaintext != null) headers.Authorization = `Bearer ${plaintext}`;
  return new Request("http://local/sync", {
    method: "POST",
    headers,
    body,
  });
}

describe("POST /api/janus/sync — auth", () => {
  it("rejects with 401 when Authorization header missing", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(syncRequest(null, SAMPLE_TEXT), env);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body).toEqual({ ok: false, error: "unauthorized" });
  });

  it("rejects with 401 when scheme is not Bearer", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const req = new Request("http://local/sync", {
      method: "POST",
      headers: {
        Authorization: `Token ${seeded.plaintext}`,
        "Content-Type": "application/json",
      },
      body: SAMPLE_TEXT,
    });
    const res = await janusRouter.fetch(req, env);
    expect(res.status).toBe(401);
  });

  it("rejects plaintext shorter than the lookup prefix length", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(syncRequest("short", SAMPLE_TEXT), env);
    expect(res.status).toBe(401);
  });

  it("rejects valid prefix but wrong hash", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const sameLengthDifferentValue =
      seeded.plaintext.slice(0, -4) + "ZZZZ";
    const res = await janusRouter.fetch(
      syncRequest(sameLengthDifferentValue, SAMPLE_TEXT),
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects revoked key", async () => {
    const seeded = await seedAgentWithKey({ keyRevoked: true });
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(
      syncRequest(seeded.plaintext, SAMPLE_TEXT),
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects revoked agent", async () => {
    const seeded = await seedAgentWithKey({ agentStatus: "revoked" });
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(
      syncRequest(seeded.plaintext, SAMPLE_TEXT),
      env,
    );
    expect(res.status).toBe(401);
  });
});

describe("POST /api/janus/sync — happy path + idempotency", () => {
  it("accepts the sample payload and returns 200 with agentId + syncTimestamp", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(
      syncRequest(seeded.plaintext, SAMPLE_TEXT),
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      agentId: string;
      syncTimestamp: number;
    };
    expect(body.ok).toBe(true);
    expect(body.agentId).toBe(seeded.agentId);
    expect(body.syncTimestamp).toBe(1747776123456);

    // upsert hit + audit log + history all present
    expect(seeded.state.snapshotsLatest.get(seeded.agentId)).toBeDefined();
    expect(seeded.state.history.size).toBe(1);
    expect(seeded.state.syncLog.length).toBe(1);
    expect(seeded.state.syncLog[0]?.status_code).toBe(200);
  });

  it("posting the same body twice yields exactly one history row (idempotent)", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);

    const r1 = await janusRouter.fetch(
      syncRequest(seeded.plaintext, SAMPLE_TEXT),
      env,
    );
    expect(r1.status).toBe(200);
    const r2 = await janusRouter.fetch(
      syncRequest(seeded.plaintext, SAMPLE_TEXT),
      env,
    );
    expect(r2.status).toBe(200);

    expect(seeded.state.history.size).toBe(1);
    expect(
      [...seeded.state.history.values()][0]?.sync_timestamp,
    ).toBe(1747776123456);
    expect(seeded.state.syncLog.length).toBe(2);
  });

  it("a newer sync_timestamp replaces the latest snapshot", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);

    await janusRouter.fetch(syncRequest(seeded.plaintext, SAMPLE_TEXT), env);
    const first = seeded.state.snapshotsLatest.get(seeded.agentId);
    expect(first?.dials).toBe(38);

    const newer = JSON.parse(SAMPLE_TEXT) as Record<string, unknown>;
    newer.syncTimestamp = 1747776999999;
    newer.dials = 50;
    const r2 = await janusRouter.fetch(
      syncRequest(seeded.plaintext, JSON.stringify(newer)),
      env,
    );
    expect(r2.status).toBe(200);

    const latest = seeded.state.snapshotsLatest.get(seeded.agentId);
    expect(latest?.dials).toBe(50);
    expect(latest?.sync_timestamp).toBe(1747776999999);
    expect(seeded.state.history.size).toBe(2);
  });

  it("validation failure returns 400 with details and writes a 400 sync_log row", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const bad = JSON.parse(SAMPLE_TEXT) as Record<string, unknown>;
    bad.connectRate = 101;
    const res = await janusRouter.fetch(
      syncRequest(seeded.plaintext, JSON.stringify(bad)),
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      ok: boolean;
      error: string;
      details: string[];
    };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("validation_failed");
    expect(body.details.some((d) => /connectRate/i.test(d))).toBe(true);

    expect(seeded.state.snapshotsLatest.size).toBe(0);
    expect(seeded.state.history.size).toBe(0);
    expect(seeded.state.syncLog.length).toBe(1);
    expect(seeded.state.syncLog[0]?.status_code).toBe(400);
    expect(seeded.state.syncLog[0]?.error).toMatch(/connectRate/i);
  });

  it("invalid JSON body returns 400 invalid_json without crashing", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const res = await janusRouter.fetch(
      syncRequest(seeded.plaintext, "{not json"),
      env,
    );
    expect(res.status).toBe(400);
    expect(seeded.state.syncLog.length).toBe(1);
    expect(seeded.state.syncLog[0]?.error).toBe("invalid_json");
  });
});

describe("auth split — Bearer routes vs cookie routes", () => {
  it("`/sync` does not accept a cookie-only request", async () => {
    const seeded = await seedAgentWithKey();
    const env = makeJanusMockEnv(seeded.state);
    const req = new Request("http://local/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "auth=fake.cookie",
      },
      body: SAMPLE_TEXT,
    });
    const res = await janusRouter.fetch(req, env);
    expect(res.status).toBe(401);
  });

  it("under production env + cookie secrets set, /api/janus/sync still accepts Bearer (proves mount order)", async () => {
    const { default: workerModule } = await import("../src/index.js");
    const seeded = await seedAgentWithKey();
    const baseEnv = makeJanusMockEnv(seeded.state);
    const prodEnv = {
      ...baseEnv,
      ENVIRONMENT: "production",
      AUTH_COOKIE_SECRET: "x".repeat(32),
      AUTH_USERS_JSON: JSON.stringify([
        { email: "a@b.co", passwordHash: `pbkdf2$100000$${"00".repeat(16)}$${"00".repeat(32)}` },
      ]),
      PUBLIC_WEB_ORIGIN: "*",
    };

    const req = new Request("http://local/api/janus/sync", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${seeded.plaintext}`,
        "Content-Type": "application/json",
      },
      body: SAMPLE_TEXT,
    });
    const res = await workerModule.fetch(req, prodEnv as unknown as Parameters<typeof workerModule.fetch>[1], {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; agentId: string };
    expect(body.ok).toBe(true);
    expect(body.agentId).toBe(seeded.agentId);
  });

  it("under production env + cookie secrets set, /api/janus/agents (admin) is rejected without cookie", async () => {
    const { default: workerModule } = await import("../src/index.js");
    const seeded = await seedAgentWithKey();
    const baseEnv = makeJanusMockEnv(seeded.state);
    const prodEnv = {
      ...baseEnv,
      ENVIRONMENT: "production",
      AUTH_COOKIE_SECRET: "x".repeat(32),
      AUTH_USERS_JSON: JSON.stringify([
        { email: "a@b.co", passwordHash: `pbkdf2$100000$${"00".repeat(16)}$${"00".repeat(32)}` },
      ]),
      PUBLIC_WEB_ORIGIN: "*",
    };

    // No Authorization, no Cookie — the router-local cookieGuard must 401.
    const req = new Request("http://local/api/janus/agents", { method: "GET" });
    const res = await workerModule.fetch(req, prodEnv as unknown as Parameters<typeof workerModule.fetch>[1], {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext);
    expect(res.status).toBe(401);
  });
});
