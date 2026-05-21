/**
 * @file apps/api/src/index.ts
 * @purpose Cloudflare Worker entry: Hono app wiring `/api/*`, `/webhooks/*`, cron, health, and middleware.
 * @connections apps/api/src/routes/*, apps/api/src/webhooks/*, apps/api/src/cron/*, wrangler.toml routes
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext, Env } from "./env.js";
import { corsMiddleware } from "./lib/cors.js";
import { statsRoute } from "./routes/stats.js";
import { isasRoute } from "./routes/isas.js";
import { eventsRoute } from "./routes/events.js";
import { callAuditsRoute } from "./routes/call-audits.js";
import { aiRoute } from "./routes/ai.js";
import { adminRoute } from "./routes/admin.js";
import { settingsRoute } from "./routes/settings.js";
import { managerRoute } from "./routes/manager.js";
import {
  handleCallsCreated,
  handlePeopleTagsCreated,
  handlePeopleUpdated,
} from "./webhooks/handlers.js";
import { handleEmailsCreated, handleTextMessagesCreated } from "./webhooks/handlers-comms.js";
import {
  handleAppointmentsCreated,
  handleAppointmentsUpdated,
  handleDealsCreated,
  handleDealsUpdated,
  handlePeopleStageUpdated,
} from "./webhooks/handlers-outcomes.js";
import {
  CRON_TE_BACKFILL_DAILY,
  runScheduledTeBackfill,
} from "./cron/backfillTransferEventsScheduled.js";
import { sweepMonitoring } from "./cron/sweepMonitoring.js";
import { sweepFunnelOutcomes } from "./cron/sweepFunnelOutcomes.js";
import {
  shouldRunSpeedLeadsSync,
  syncSpeedLeadsList,
} from "./cron/syncSpeedLeadsList.js";
import { runJanusRetention } from "./cron/janusRetention.js";
import { janusRouter } from "./janus/router.js";
import { agentsReadRoute } from "./janus/agents-read.js";
import { accessGuard } from "./lib/access.js";
import {
  cookieGuard,
  loginHandler,
  logoutHandler,
  meHandler,
} from "./lib/cookieAuth.js";
import { messageFromUnknown } from "./lib/errors.js";

const app = new Hono<AppContext>();

app.use("*", corsMiddleware);

app.get("/", (c) =>
  c.json({
    service: "fub-isa-api",
    version: "0.1.0",
    env: c.env.ENVIRONMENT,
    time: new Date().toISOString(),
  }),
);

app.get("/healthz", async (c) => {
  try {
    const r = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({ ok: r?.ok === 1 });
  } catch (err) {
    return c.json({ ok: false, error: messageFromUnknown(err) }, 500);
  }
});

app.post("/webhooks/peopleTagsCreated", handlePeopleTagsCreated);
app.post("/webhooks/peopleUpdated", handlePeopleUpdated);
app.post("/webhooks/callsCreated", handleCallsCreated);
app.post("/webhooks/emailsCreated", handleEmailsCreated);
app.post("/webhooks/textMessagesCreated", handleTextMessagesCreated);
app.post("/webhooks/appointmentsCreated", handleAppointmentsCreated);
app.post("/webhooks/appointmentsUpdated", handleAppointmentsUpdated);
app.post("/webhooks/dealsCreated", handleDealsCreated);
app.post("/webhooks/dealsUpdated", handleDealsUpdated);
app.post("/webhooks/peopleStageUpdated", handlePeopleStageUpdated);

app.post("/api/auth/login", loginHandler);
app.post("/api/auth/logout", logoutHandler);
app.get("/api/auth/me", meHandler);

// Janus ingest is mounted BEFORE the global cookieGuard so `POST /api/janus/sync`
// can authenticate via per-ISA Bearer (the Chrome MV3 extension cannot send
// the dashboard's HttpOnly cookie cross-origin). The router itself re-applies
// `cookieGuard` to `/api/janus/agents*` so the admin endpoints still require
// the dashboard cookie. See memory-bank/decisions.md (2026-05-20 entry).
app.route("/api/janus", janusRouter);

let warnedAccessDisabled = false;
let warnedCookieAuthDisabled = false;
// Per-isolate counter incremented for every `/api/*` request that succeeds
// while `cookieGuard` is in self-disabled mode in production. We log the
// running count on every request so a wide-open production deploy is loud
// and durable in `wrangler tail` (not just a one-shot warning at boot).
let wideOpenRequestCount = 0;
app.use("/api/*", async (c, next) => {
  const isProd = c.env.ENVIRONMENT === "production";
  const cookieAuthDisabled =
    !c.env.AUTH_COOKIE_SECRET || !c.env.AUTH_USERS_JSON;
  if (isProd) {
    if (
      !warnedAccessDisabled &&
      (!c.env.CF_ACCESS_TEAM_DOMAIN || !c.env.CF_ACCESS_AUD)
    ) {
      warnedAccessDisabled = true;
      console.warn(
        "accessGuard self-disabled: CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD not set (intentional kill-switch shape; see DEPLOY.md §9).",
      );
    }
    if (!warnedCookieAuthDisabled && cookieAuthDisabled) {
      warnedCookieAuthDisabled = true;
      // console.error so the line shows up under any tail format and any
      // alerting rule keyed on level=error fires on accidental wide-open.
      console.error(
        "cookieGuard self-disabled in production: AUTH_COOKIE_SECRET / AUTH_USERS_JSON not set. /api/* IS WIDE OPEN. Set both via `wrangler secret put` and redeploy. See DEPLOY.md §9a-§9b.",
      );
    }
    if (cookieAuthDisabled) {
      wideOpenRequestCount += 1;
      console.error(
        `cookieGuard self-disabled: serving ${c.req.method} ${c.req.path} unauthenticated (count=${wideOpenRequestCount}).`,
      );
    }
  }
  // accessGuard is retained as a future kill-switch per the 2026-04-26
  // decisions entry. It self-disables when CF_ACCESS_* are empty.
  return accessGuard({
    teamDomain: c.env.CF_ACCESS_TEAM_DOMAIN,
    audience: c.env.CF_ACCESS_AUD,
  })(c, next);
});
app.use("/api/*", async (c, next) =>
  cookieGuard({
    secret: c.env.AUTH_COOKIE_SECRET,
    users: c.env.AUTH_USERS_JSON,
  })(c, next),
);
app.route("/api/stats", statsRoute);
app.route("/api/isas", isasRoute);
app.route("/api/events", eventsRoute);
app.route("/api/call-audits", callAuditsRoute);
app.route("/api/ai", aiRoute);
app.route("/api/admin", adminRoute);
app.route("/api/settings", settingsRoute);
app.route("/api/manager", managerRoute);
app.route("/api/agents", agentsReadRoute);

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === CRON_TE_BACKFILL_DAILY) {
      ctx.waitUntil(
        runScheduledTeBackfill(env).catch((err) =>
          console.error("runScheduledTeBackfill failed", err),
        ),
      );
      // Same daily slot as the TE backfill: prune Janus audit log + history
      // beyond the 30-day retention window. Independent of the TE backfill
      // result; runs even if the TE backfill is gated off via env vars.
      ctx.waitUntil(
        runJanusRetention(env)
          .then((r) =>
            console.log(
              JSON.stringify({
                job: "runJanusRetention",
                scheduledTime: event.scheduledTime,
                ...r,
              }),
            ),
          )
          .catch((err) => console.error("runJanusRetention failed", err)),
      );
      return;
    }

    ctx.waitUntil(
      sweepMonitoring(env)
        .then((r) =>
          console.log(
            JSON.stringify({
              job: "sweepMonitoring",
              scheduledTime: event.scheduledTime,
              ...r,
            }),
          ),
        )
        .catch((err) => console.error("sweepMonitoring failed", err)),
    );

    if (shouldRunSpeedLeadsSync(env, event.scheduledTime)) {
      ctx.waitUntil(
        syncSpeedLeadsList(env)
          .then((r) =>
            console.log(
              JSON.stringify({
                job: "syncSpeedLeadsList",
                scheduledTime: event.scheduledTime,
                ...r,
              }),
            ),
          )
          .catch((err) => console.error("syncSpeedLeadsList failed", err)),
      );
    }

    // Hourly funnel-outcome safety-net delta. The Worker cron runs every
    // minute (* * * * *); we gate on minute === 7 so this fires once per
    // hour without piling on top of the per-minute monitoring sweep. The
    // sweep itself is bounded (max 500 appts + 500 deals) so a missed
    // hour will simply roll forward into the next slot.
    if (new Date(event.scheduledTime).getUTCMinutes() === 7) {
      ctx.waitUntil(
        sweepFunnelOutcomes(env)
          .then((r) =>
            console.log(
              JSON.stringify({
                job: "sweepFunnelOutcomes",
                scheduledTime: event.scheduledTime,
                ...r,
              }),
            ),
          )
          .catch((err) => console.error("sweepFunnelOutcomes failed", err)),
      );
    }
  },
};
