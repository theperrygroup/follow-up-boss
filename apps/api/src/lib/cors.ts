/**
 * @file apps/api/src/lib/cors.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Context, Next } from "hono";
import type { AppContext } from "../env.js";

export async function corsMiddleware(
  c: Context<AppContext>,
  next: Next,
): Promise<Response | void> {
  const allowed = c.env.PUBLIC_WEB_ORIGIN || "*";
  const origin = c.req.header("Origin") ?? "";
  const allow: string | null =
    allowed === "*" ? "*" : origin && origin === allowed ? origin : null;

  if (c.req.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type,Authorization,Cf-Access-Jwt-Assertion,FUB-Signature,X-FUB-Signature",
      "Access-Control-Max-Age": "86400",
    });
    if (allow !== null) {
      headers.set("Access-Control-Allow-Origin", allow);
      headers.set("Vary", "Origin");
    }
    return new Response(null, { status: 204, headers });
  }

  await next();
  if (allow !== null) {
    c.res.headers.set("Access-Control-Allow-Origin", allow);
    c.res.headers.set("Vary", "Origin");
  }
}
