/**
 * @file apps/api/src/routes/ai.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * `/api/ai/*` — EXPERIMENTAL. These endpoints exercise the Workers AI binding
 * and the Cloudflare AI Gateway unified-API; they are not consumed by the
 * production dashboard SPA. Mounted under `/api/*` so `cookieGuard` already
 * gates them. Do not promote to a user-facing surface without first deciding
 * on a rate-limit story (Workers AI calls are billed per-token).
 *
 * Audit AUD-2026-05-04 §B1: kept-but-marked-experimental rather than removed
 * so AI fallbacks remain reachable for ad-hoc operator diagnostics.
 */
import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { messageFromUnknown } from "../lib/errors.js";
import { AiClient } from "../services/ai.js";

export const aiRoute = new Hono<AppContext>();

aiRoute.get("/health", (c) =>
  c.json({
    edge: true,
    gateway: Boolean(c.env.CF_AI_GATEWAY_ACCOUNT_ID && c.env.CF_AI_GATEWAY_ID),
    providers: {
      anthropic: Boolean(c.env.ANTHROPIC_API_KEY),
      openai: Boolean(c.env.OPENAI_API_KEY),
      deepseek: Boolean(c.env.DEEPSEEK_API_KEY),
      moonshot: Boolean(c.env.MOONSHOT_API_KEY),
    },
  }),
);

aiRoute.post("/edge/chat", async (c) => {
  const body = await c.req.json<{ prompt: string; model?: string }>();
  if (!body.prompt) return c.json({ error: "prompt required" }, 400);
  const ai = new AiClient(c.env);
  try {
    const r = await ai.runEdge({ prompt: body.prompt, model: body.model });
    return c.json({ text: r.text });
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

aiRoute.post("/gateway/chat", async (c) => {
  const body = await c.req.json<{
    provider: "anthropic" | "openai" | "deepseek" | "moonshot";
    model: string;
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    maxTokens?: number;
    temperature?: number;
  }>();
  if (!body?.provider || !body?.model || !Array.isArray(body?.messages)) {
    return c.json({ error: "provider, model, messages required" }, 400);
  }
  const ai = new AiClient(c.env);
  try {
    const r = await ai.runGateway(body);
    return c.json({ text: r.text });
  } catch (err) {
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});
