/**
 * @file apps/api/test/janus-admin.test.ts
 * @purpose Vitest coverage for `/api/janus/agents` admin handlers — create, rotate, revoke, list.
 * @connections apps/api/src/janus/agents-admin.ts, apps/api/src/janus/router.ts
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppContext } from "../src/env.js";
import { agentsAdminRoute } from "../src/janus/agents-admin.js";
import { janusRouter } from "../src/janus/router.js";
import { sha256Hex, tokenPrefix } from "../src/janus/tokens.js";
import {
  createJanusMockState,
  makeJanusMockEnv,
  type JanusMockState,
} from "./janus-mock-d1.js";

/**
 * Tests bypass the cookie-auth middleware (we exercise the handler
 * itself), then a separate test asserts that the public router rejects
 * Bearer-only access to `/agents/*` so the auth split contract holds.
 */
function adminApp(state: JanusMockState) {
  const app = new Hono<AppContext>();
  app.use("*", async (c, next) => {
    c.set("user", { email: "admin@test" });
    await next();
  });
  app.route("/", agentsAdminRoute);
  return { app, env: makeJanusMockEnv(state) };
}

describe("POST /api/janus/agents — create", () => {
  it("creates an agent + active key and returns plaintext token once", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const res = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane Doe", subdomain: "theperry2" }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      agent: { id: string; tokenPrefix: string; status: string };
      plaintextToken: string;
      instructions: string;
    };
    expect(body.ok).toBe(true);
    expect(body.agent.status).toBe("active");
    expect(body.plaintextToken.startsWith("janus_")).toBe(true);
    expect(body.agent.tokenPrefix).toBe(tokenPrefix(body.plaintextToken));
    expect(state.agents.size).toBe(1);
    expect(state.keys.size).toBe(1);

    const onlyKey = [...state.keys.values()][0]!;
    expect(onlyKey.token_hash).toBe(await sha256Hex(body.plaintextToken));
    expect(onlyKey.revoked_at).toBeNull();
  });

  it("400s when name is missing or empty", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const r1 = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(r1.status).toBe(400);
    const r2 = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "  " }),
      },
      env,
    );
    expect(r2.status).toBe(400);
    expect(state.agents.size).toBe(0);
  });
});

describe("GET /api/janus/agents — list", () => {
  it("returns agents with tokenPrefix but never plaintext", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const create = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane Doe" }),
      },
      env,
    );
    const created = (await create.json()) as { plaintextToken: string };
    const plaintext = created.plaintextToken;

    const list = await app.request("http://local/", {}, env);
    expect(list.status).toBe(200);
    const text = await list.text();
    expect(text).not.toContain(plaintext);
    const body = JSON.parse(text) as {
      ok: boolean;
      agents: Array<{ tokenPrefix: string; status: string; dialsToday: number | null }>;
    };
    expect(body.ok).toBe(true);
    expect(body.agents).toHaveLength(1);
    expect(body.agents[0]?.tokenPrefix).toBe(tokenPrefix(plaintext));
    expect(body.agents[0]?.status).toBe("active");
    expect(body.agents[0]?.dialsToday).toBe(0);
  });
});

describe("POST /api/janus/agents/:id/rotate", () => {
  it("revokes the old key, issues a new one, and returns plaintext once", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const create = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane Doe" }),
      },
      env,
    );
    const c1 = (await create.json()) as {
      agent: { id: string };
      plaintextToken: string;
    };

    const rotate = await app.request(
      `http://local/${c1.agent.id}/rotate`,
      { method: "POST" },
      env,
    );
    expect(rotate.status).toBe(200);
    const r = (await rotate.json()) as {
      ok: boolean;
      plaintextToken: string;
      agent: { tokenPrefix: string };
    };
    expect(r.plaintextToken).not.toBe(c1.plaintextToken);
    expect(r.agent.tokenPrefix).toBe(tokenPrefix(r.plaintextToken));

    const keys = [...state.keys.values()];
    expect(keys).toHaveLength(2);
    const oldKey = keys.find((k) => k.token_prefix === tokenPrefix(c1.plaintextToken))!;
    const newKey = keys.find((k) => k.token_prefix === tokenPrefix(r.plaintextToken))!;
    expect(oldKey.revoked_at).not.toBeNull();
    expect(newKey.revoked_at).toBeNull();
  });

  it("after rotate, the OLD key is rejected by `/sync` and the NEW key works", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);

    const create = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane Doe" }),
      },
      env,
    );
    const c1 = (await create.json()) as {
      agent: { id: string };
      plaintextToken: string;
    };

    const rotate = await app.request(
      `http://local/${c1.agent.id}/rotate`,
      { method: "POST" },
      env,
    );
    const r = (await rotate.json()) as { plaintextToken: string };

    const sample = JSON.stringify({
      subdomain: "theperry2",
      syncTimestamp: 1,
      status: "active",
      elapsedMs: 0,
      totalTouched: 0,
      dials: 0,
      transfers: 0,
      recycled: 0,
      agentBusy: 0,
      transferFailed: 0,
      connectRate: 0,
      transferRate: 0,
      dialsPerHour: 0,
      leads: {
        viewed: 0,
        working: 0,
        recycled: 0,
        transferOk: 0,
        agentBusy: 0,
        transferFailed: 0,
        handoff: 0,
      },
      log: [],
    });

    const oldRes = await janusRouter.fetch(
      new Request("http://local/sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${c1.plaintextToken}`,
          "Content-Type": "application/json",
        },
        body: sample,
      }),
      env,
    );
    expect(oldRes.status).toBe(401);

    const newRes = await janusRouter.fetch(
      new Request("http://local/sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${r.plaintextToken}`,
          "Content-Type": "application/json",
        },
        body: sample,
      }),
      env,
    );
    expect(newRes.status).toBe(200);
  });
});

describe("POST /api/janus/agents/:id/revoke", () => {
  it("sets agent status to revoked and revokes all keys", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const create = await app.request(
      "http://local/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane Doe" }),
      },
      env,
    );
    const c1 = (await create.json()) as { agent: { id: string } };

    const rev = await app.request(
      `http://local/${c1.agent.id}/revoke`,
      { method: "POST" },
      env,
    );
    expect(rev.status).toBe(200);
    const r = (await rev.json()) as { agent: { status: string } };
    expect(r.agent.status).toBe("revoked");
    expect(state.agents.get(c1.agent.id)?.status).toBe("revoked");
    for (const k of state.keys.values()) {
      if (k.agent_id === c1.agent.id) {
        expect(k.revoked_at).not.toBeNull();
      }
    }
  });

  it("404s on unknown agent id", async () => {
    const state = createJanusMockState();
    const { app, env } = adminApp(state);
    const res = await app.request("http://local/nope/revoke", { method: "POST" }, env);
    expect(res.status).toBe(404);
  });
});
