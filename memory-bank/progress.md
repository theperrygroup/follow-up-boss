# Progress

**Codename:** Hephaestus

## Done

### Python SDK (Hephaestus)

- [x] README: Hephaestus vs GitHub remotes clarified; setup/contributing wording aligned
- [x] `.cursorrules`: stack and folder layout match Python client (`follow_up_boss`, `tests`)
- [x] `memory-bank/techContext.md`: Python stack table and layout (no Node/Prisma)
- [x] `memory-bank/activeContext.md` + `memory-bank/decisions.md`: canonical GitHub remote corrected to `theperrygroup/follow-up-boss`
- [x] Personal private GitHub repo `johnbarry-tpg/follow-up-boss` created; `git remote`: `origin` (personal), `upstream` (theperrygroup); `main` pushed and tracking `origin/main`
- [x] `memory-bank/projectBrief.md`: replaced template placeholders with concrete Python SDK project details

### ISA Live Transfer Dashboard (TypeScript / Cloudflare)

- [x] v1 dashboard built end-to-end: Hono Worker, D1 schema + migrations, FUB webhook
      handlers (`peopleTagsCreated` / `peopleUpdated` / `callsCreated`), `monitoring`
      cron sweep for post-transfer reassignment capture, Vite + React + Recharts UI
      with leaderboard, transfer chart (lazy-loaded), summary tiles, and live feed.
- [x] Hardening v1: `Promise.allSettled` per-person isolation, probabilistic
      `webhook_log` pruner, DST-safe day bucketing in TypeScript via
      `Intl.DateTimeFormat`, Recharts code-split, Vitest unit tests for
      `diffNewIsaTags`, `verifyFubSignature`, time helpers, `bucketKey` (29 tests
      passing).
- [x] Polyglot monorepo: dashboard merged into `apps/api`, `apps/web`,
      `packages/shared`; root npm workspaces, `tsconfig.base.json`, `DEPLOY.md`,
      consolidated `.env.example`, `.gitignore` updated (root-anchored Python
      `lib/` rule).
- [x] First Cloudflare deploy: Worker (`fub-isa-api.tpg-cloudflare.workers.dev`),
      D1 (`fub-isa`), Pages (`isa-web.theperry.group` primary +
      `fub-isa-web.pages.dev` fallback), CORS path for cross-zone
      Pages → Worker calls.
- [x] FUB webhook reconciliation: switched signing to FUB's actual scheme
      `HMAC-SHA256(X-System-Key, base64(rawBody))` with the `FUB-Signature`
      header; deprecated `FOLLOW_UP_BOSS_WEBHOOK_SECRET`.
- [x] Live event verification: 23 webhooks received with 100% signature_ok,
      2 ISA tag events persisted, all dashboard read endpoints returning live
      enriched data.
- [x] Per-transfer QA statusing landed end-to-end (D1 migration `0004`, API
      `PATCH /api/stats/transfer-events/:id/qa-status`, dashboard auto-saving
      `Quality review` selector, CORS allows `PATCH`). Migrations applied to
      remote and local D1 on 2026-04-26; both report no pending migrations and
      `qa_status` / `qa_status_at` columns confirmed on remote.
- [x] Added "Open in Follow Up Boss" external-link icon to each row in
      `LiveFeed` and `TransferTable`, alongside the existing source-URL
      anchor on the lead phone/email. Hardcoded base
      `https://theperry2.followupboss.com/2/people/view/{id}` via new
      `apps/web/src/lib/fub.ts` + `apps/web/src/components/FubLeadLink.tsx`
      (UI-only; typecheck clean).
- [x] Worker-side signed-cookie auth (Plan B) lands in code, replacing the
      briefly-considered Cloudflare Access path. New
      `apps/api/src/lib/cookieAuth.ts` (PBKDF2-SHA-256 hash + verify, HMAC-SHA-256
      cookie sign + verify, `cookieGuard` middleware mirroring the `accessGuard`
      kill-switch shape), wired in `apps/api/src/index.ts` so
      `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/auth/me` are
      public and `/api/*` is gated. Same-origin Worker route added in
      `apps/api/wrangler.toml` (`isa-web.theperry.group/api/*`); SPA shipped
      with `VITE_API_BASE_URL=` (empty) plus a new `<AuthGate>` + `<Login>` and
      a "Sign out" button in the dashboard header. New
      `apps/api/scripts/hash-password.mjs` mints PBKDF2 strings locally for
      `AUTH_USERS_JSON`. Vitest suite is now 52/52 passing (18 new
      `cookieAuth.test.ts` cases).

## In progress

- [ ] Set `AUTH_COOKIE_SECRET` and `AUTH_USERS_JSON` Worker secrets, redeploy
      the Worker (so the `isa-web.theperry.group/api/*` route attaches),
      redeploy Pages, and verify login + signed-cookie request flow in
      production. See **Immediate Next Step** in `activeContext.md` for the
      exact commands.
- [ ] Open PR for `feat/isa-dashboard-monorepo-deploy` against
      `johnbarry-tpg/follow-up-boss:main`.

## Up next

### Python SDK

- [ ] Continue user-priority SDK work (endpoint coverage, tests, docs, MCP as requested).

### Dashboard follow-ups (post-merge)

- [x] Pages custom domain `isa-web.theperry.group` attached to the
      `fub-isa-web` project (see 2026-04-26 decisions entry).
- [ ] Optional: add a Worker custom domain on `theperry.group` (e.g.
      `isa-api.theperry.group`) so `_redirects` can replace CORS with
      same-origin proxying and `PUBLIC_WEB_ORIGIN` can be tightened.
- [ ] AI UI (per-row "Summarize", per-ISA "Coach Notes") wired through Workers AI
      with AI Gateway fallback.
- [ ] Hardening v2: real-time SSE feed, additional Vitest coverage for stats
      route + cron, Sentry-style error reporting, retry semantics for
      `fetchPerson` enrichment.
- [ ] After transfer QA statusing is stable in production, add reporting powered by
      `transfer_events.qa_status` / `qa_status_at` (aggregations + charts + tables
      + exportable reports endpoints).
- [ ] Delete the unused `FOLLOW_UP_BOSS_WEBHOOK_SECRET` Worker secret.

## Blocked

(none)

## Backlog / phase 2

- [ ] Add future roadmap items only when explicitly requested
