import type { Context, Next } from "hono";
import type { AppContext } from "../env.js";

export async function corsMiddleware(
  c: Context<AppContext>,
  next: Next,
): Promise<Response | void> {
  const allowed = c.env.PUBLIC_WEB_ORIGIN || "*";
  const origin = c.req.header("Origin") ?? "";
  const allow = allowed === "*" ? "*" : origin && origin === allowed ? origin : allowed;

  if (c.req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": allow,
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type,Authorization,Cf-Access-Jwt-Assertion,X-FUB-Signature",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      },
    });
  }

  await next();
  c.res.headers.set("Access-Control-Allow-Origin", allow);
  c.res.headers.set("Vary", "Origin");
}
