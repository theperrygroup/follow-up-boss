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
      D1 (`fub-isa`), Pages (`fub-isa-web.pages.dev`), CORS path for cross-zone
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

## In progress

- [ ] Open PR for `feat/isa-dashboard-monorepo-deploy` against
      `johnbarry-tpg/follow-up-boss:main`.

## Up next

### Python SDK

- [ ] Continue user-priority SDK work (endpoint coverage, tests, docs, MCP as requested).

### Dashboard follow-ups (post-merge)

- [ ] Lock the dashboard behind Cloudflare Access (Zero Trust) — set
      `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` and create the Access app.
- [ ] Custom domain in front of Pages + Worker (so `_redirects` can replace CORS
      with same-origin proxying).
- [ ] AI UI (per-row "Summarize", per-ISA "Coach Notes") wired through Workers AI
      with AI Gateway fallback.
- [ ] Hardening v2: real-time SSE feed (only when behind Access), additional
      Vitest coverage for stats route + cron, Sentry-style error reporting, retry
      semantics for `fetchPerson` enrichment.
- [ ] After transfer QA statusing is stable in production, add reporting powered by
      `transfer_events.qa_status` / `qa_status_at` (aggregations + charts + tables
      + exportable reports endpoints).
- [ ] Delete the unused `FOLLOW_UP_BOSS_WEBHOOK_SECRET` Worker secret.

## Blocked

(none)

## Backlog / phase 2

- [ ] Add future roadmap items only when explicitly requested
