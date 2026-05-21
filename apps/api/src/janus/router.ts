/**
 * @file apps/api/src/janus/router.ts
 * @purpose Hono sub-router for `/api/janus/*` — splits Bearer-authed `/sync` from cookie-authed `/agents/*`.
 * @connections apps/api/src/index.ts (mount), apps/api/src/janus/auth-bearer.ts, apps/api/src/janus/agents-admin.ts, apps/api/src/janus/sync.ts
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * Auth split rationale (see also memory-bank/decisions.md 2026-05-20):
 *   - `POST /api/janus/sync` MUST accept Bearer-only requests because the
 *     Janus extension is a Chrome MV3 service worker and cannot send the
 *     dashboard's HttpOnly cookie cross-origin. To prevent the global
 *     `cookieGuard` (mounted at `/api/*` in `index.ts`) from rejecting
 *     `/sync`, this router is mounted at `/api/janus` BEFORE the global
 *     `app.use("/api/*", cookieGuard)` in `index.ts`.
 *   - `GET/POST /api/janus/agents*` keeps the cookie auth that already
 *     guards every other `/api/*` admin path. We re-assert it here as a
 *     belt-and-suspenders safeguard so a future re-ordering in
 *     `index.ts` cannot accidentally open the admin endpoints.
 *
 * CORS: today the global `corsMiddleware` echoes wildcard
 * (`PUBLIC_WEB_ORIGIN="*"`) and already permits `Authorization` /
 * `Content-Type` headers, so the Chrome extension's preflight to
 * `chrome-extension://...` succeeds. If `PUBLIC_WEB_ORIGIN` is ever
 * narrowed to a specific cookie-auth origin, this route will need its
 * own pre-route CORS handler that always emits `*` for the Bearer
 * boundary; flag this in `decisions.md` before tightening that var.
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import { cookieGuard } from "../lib/cookieAuth.js";
import { agentsAdminRoute } from "./agents-admin.js";
import { requireJanusBearer } from "./auth-bearer.js";
import { janusSyncHandler } from "./sync.js";

export const janusRouter = new Hono<AppContext>();

janusRouter.post("/sync", requireJanusBearer, janusSyncHandler);

janusRouter.use("/agents/*", async (c, next) =>
  cookieGuard({
    secret: c.env.AUTH_COOKIE_SECRET,
    users: c.env.AUTH_USERS_JSON,
  })(c, next),
);
janusRouter.use("/agents", async (c, next) =>
  cookieGuard({
    secret: c.env.AUTH_COOKIE_SECRET,
    users: c.env.AUTH_USERS_JSON,
  })(c, next),
);

janusRouter.route("/agents", agentsAdminRoute);
