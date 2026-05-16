/**
 * @file apps/api/src/services/ai.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  provider: "anthropic" | "openai" | "deepseek" | "moonshot";
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
}

export interface ChatResponse {
  text: string;
  raw: unknown;
}

export class AiClient {
  constructor(private readonly env: Env) {}

  async runEdge(opts: {
    prompt?: string;
    messages?: ChatMessage[];
    model?: string;
  }): Promise<ChatResponse> {
    const model = opts.model ?? "@cf/meta/llama-3.1-8b-instruct";
    const input = opts.messages ?? [
      { role: "user", content: opts.prompt ?? "" },
    ];
    const result = (await (this.env.AI as unknown as {
      run: (model: string, opts: unknown) => Promise<unknown>;
    }).run(model, { messages: input })) as {
      response?: string;
      result?: { response?: string };
    };
    const text = result.response ?? result.result?.response ?? "";
    return { text, raw: result };
  }

  async runGateway(req: ChatRequest): Promise<ChatResponse> {
    const accountId = this.env.CF_AI_GATEWAY_ACCOUNT_ID;
    const gatewayId = this.env.CF_AI_GATEWAY_ID;

    if (!accountId || !gatewayId) {
      throw new Error("AI Gateway is not configured (CF_AI_GATEWAY_ACCOUNT_ID/CF_AI_GATEWAY_ID).");
    }

    if (req.provider === "moonshot") {
      return this.runMoonshotDirect(req);
    }

    const url = `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}/compat/chat/completions`;
    const apiKey = this.providerKey(req.provider);
    if (!apiKey) {
      throw new Error(`Missing API key for provider ${req.provider}.`);
    }
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: `${req.provider}/${req.model}`,
        messages: req.messages,
        max_tokens: req.maxTokens ?? 1024,
        temperature: req.temperature ?? 0.2,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`AI Gateway ${req.provider}/${req.model} -> ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    return { text, raw: json };
  }

  private providerKey(provider: ChatRequest["provider"]): string | undefined {
    switch (provider) {
      case "anthropic":
        return this.env.ANTHROPIC_API_KEY;
      case "openai":
        return this.env.OPENAI_API_KEY;
      case "deepseek":
        return this.env.DEEPSEEK_API_KEY;
      case "moonshot":
        return this.env.MOONSHOT_API_KEY;
    }
  }

  private async runMoonshotDirect(req: ChatRequest): Promise<ChatResponse> {
    const apiKey = this.env.MOONSHOT_API_KEY;
    if (!apiKey) throw new Error("Missing MOONSHOT_API_KEY");
    const res = await fetch("https://api.moonshot.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        max_tokens: req.maxTokens ?? 1024,
        temperature: req.temperature ?? 0.2,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Moonshot ${req.model} -> ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    return { text, raw: json };
  }
}
