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
