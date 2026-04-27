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
- [x] **`tag_events` matches FUB exactly (2026-04-26 PM).** Migration
      `0005_tag_events_unique.sql` deduped 3 race-condition rows on test lead
      `301635` (concurrent `peopleTagsCreated` deliveries that both saw an
      empty `tag_state_json` baseline) and added `idx_tag_events_tag_person` as
      a `UNIQUE INDEX (tag, fub_person_id)`. `Db.insertTagEvent` now does
      `INSERT … ON CONFLICT(tag, fub_person_id) DO UPDATE SET … WHERE excluded.occurred_at > tag_events.occurred_at` so
      future webhook double-fires upgrade `occurred_at` monotonically forward
      but a backfill's `lastActivity` proxy can never overwrite a real
      webhook `eventCreated`. New `apps/api/scripts/backfill-tag-events.mjs`
      (npm script `backfill:tags`) is a true reconcile — inserts missing
      `(tag, person)` pairs from FUB into D1 with `ON CONFLICT DO NOTHING`,
      AND deletes "ghost" rows where D1 has the pair but FUB no longer
      reports it (one such row was found and removed:
      `(ISA-Viewed, 217300)`). Verified post-reconcile: `tag` row counts
      and `COUNT(DISTINCT fub_person_id)` are equal for every tag and match
      FUB exactly — `1339` ISA-Working, `592` ISA-Recycle, `455` ISA-Viewed,
      `33` ISA_TRANSFER_SUCCESSFUL, `12` ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE,
      `24` ISA_TRANSFER_UNSUCCESSFUL. A second dry-run reports `0` inserts
      and `0` ghosts, so the script is now safe to re-run periodically as a
      self-healing reconciliation. Worker re-deployed (version
      `2485dfe4-d652-4fef-9a87-685ec1517173`); 52/52 Vitest suite still
      passing. Generated SQL file is `.gitignore`d (lead PII).
- [x] **Real-time tag-removal handling + dashboard reconcile button (2026-04-26 PM).**
      Closes the two remaining gaps from the `tag_events` alignment work
      below: silent removal drift (FUB does not publish a `peopleTagsRemoved`
      webhook; per the [Webhooks Guide](https://docs.followupboss.com/reference/webhooks-guide)
      removals propagate via `peopleUpdated`) and the absence of a
      self-service reconcile lever for non-developer operators. New
      `Db.readStoredTags` + `Db.applyTagRemovals` (single D1 batch:
      `UPDATE leads.tag_state_json` + per-tag
      `DELETE FROM tag_events WHERE tag = ? AND fub_person_id = ?`); new
      `applyTagRemovalDiff` helper inside `handlePeopleUpdated` runs a
      strictly-subtractive diff that **never adds** to `tag_state_json`,
      preserving the 2026-04-26 race-protection invariant against
      `peopleTagsCreated`. New `FubClient.paginatePeopleByTag(tag, fields)`,
      `services/reconcile.ts` (in-Worker port of `backfill-tag-events.mjs`
      that uses chunked ≤50-statement D1 batches to stay inside the 30s
      Worker CPU budget), and `routes/admin.ts` exposing
      `POST /api/admin/reconcile-tags` mounted after `cookieGuard`. SPA
      gained `api.reconcileTags()` and a new `<ReconcileButton />` wired
      into the dashboard header next to "Manage ISAs", with a modal panel
      that mirrors the CLI's stdout report (`tagEventsInserted`,
      `tagEventsGhostsDeleted`, `tagEventsAlreadyPresent`,
      `leadsInserted` / `seeded` / `preserved`, `isasInserted`,
      `proxyHistogram`, per-tag ghost breakdown). Shared `ReconcileResult`
      type added to `packages/shared/src/types.ts`. **22 new vitest cases**
      bring the suite to **74/74**: `handlers-tags-removed.test.ts`
      (subtractive-only invariant, race-with-`peopleTagsCreated` no-op,
      D1 batch shape, `Db.readStoredTags` malformed-input handling) and
      `reconcile.test.ts` (insert-missing, ghost-deletion, no-op-when-in-sync,
      back-to-back idempotency, proxy-histogram accounting). Two earlier
      optional follow-ups remain deliberately deferred with explicit
      revisit criteria in the new decisions entry: an auto-reconcile cron
      (would burn ~28 FUB API calls/hour at 100% `signature_ok`) and
      historical `transfer_events` reconstruction for the 33 pre-webhook
      `ISA_TRANSFER_SUCCESSFUL` events.
- [x] **v1 cookie auth is live in production (2026-04-26 PM).**
      `AUTH_COOKIE_SECRET` (32-byte hex from `openssl rand`) and
      `AUTH_USERS_JSON` (two distinct PBKDF2 hashes for `john@theperry.group`
      and `john.barry@theperry.group`) set via `wrangler secret put`. Worker
      redeployed (version `4c506e66`, route binding for
      `isa-web.theperry.group/api/*` attached). Pages redeployed to
      Production / branch `main` from commit `fb33a0a`. Verified:
      `GET /api/auth/me` and `GET /api/isas` return `401 auth_required` on
      both `isa-web.theperry.group` and `fub-isa-api.tpg-cloudflare.workers.dev`;
      `POST /api/auth/login` with bad creds returns
      `401 invalid_credentials` byte-identically for known-but-wrong-password
      vs. unknown-email (no enumeration); `wrangler tail` shows zero
      `Cookie auth disabled` / `Access guard disabled` warnings and zero
      exceptions.
- [x] **ISA Dashboard audit + enhance pass landed in code (2026-04-26
      evening, not yet deployed).** Single canonical "successful live
      transfer" definition is now `tag_events.tag = 'ISA_TRANSFER_SUCCESSFUL'`
      for ISA-side metrics; agent-side metrics use resolved
      `transfer_events`; the gap is reconciled and surfaced explicitly via
      `GET /api/stats/reconciliation`. New shared services
      `services/pace.ts::computeIsaPace`,
      `services/agent-pace.ts::computeAgentPace` /
      `computeAgentAcceptanceRates`, and `services/heatmap.ts::computeHourlyHeatmap`
      are the single source for pace, smoothed pace, OLS trend, and
      sparklines — chart, leaderboard, and validation panel all consume
      the same numbers. New shared settings layer (D1 `settings` table,
      `0006_settings.sql`, `GET`/`PUT /api/settings`,
      `packages/shared/src/dashboard-config.ts` defaults, `useSettings()`
      hook, `<SettingsModal />` in dashboard header) drives every threshold
      band, `% of target`, qualifying-call duration, and rolling-mean
      window without a deploy. Five charts: pace chart
      (`<TransferPaceChart />`, replaces `<TransferChart />`) with red/yellow/green
      bands, P25-P75 percentile band, raw + smoothed + trend per ISA + team
      median + team trend; ISA leaderboard (`<Leaderboard />` with
      `Pace/day`, `% of target`, trend arrow + sparkline columns); agent
      leaderboard (`<AgentReceiveLeaderboard />` with `Per day`,
      `Acceptance`, `Trend` columns + reconciliation footer); hourly
      heatmap (`<HourlyHeatmap />`, rows = ISAs, cols = hour-of-day in
      `America/Denver`, per-cell trend triangle, metric toggle); quality
      funnel (`<QualityFunnel />`, 12-stage catalog seeded by
      `0007_quality_stage_catalog.sql`, 4 verified stages compute live
      counts + per-day OLS trend, 8 pending stages render explicit
      `Pending FUB ingestion` badge with per-stage `hint`/`source`).
      Multi-ISA filter chips in `<RangeControls />`. New collapsed
      `<ValidationPanel />` footer pulling `GET /api/admin/validation` —
      same data exported to
      [memory-bank/validation-report.md](memory-bank/validation-report.md).
      Vitest suite is now **138/138** (24 new cases:
      `series.test.ts`, `normalization.test.ts`, `reconcile-transfers.test.ts`,
      `heatmap.test.ts`, `quality-funnel.test.ts`, `settings.test.ts`,
      `validation.test.ts`). `npm run typecheck` + `npm run lint` clean
      across the monorepo. Decisions log gained three new entries
      (canonical-definition, settings layer, honest-funnel scaffolding).
      Production is still on commit `902ed5d` — deploy is the next
      explicit ask.

- [x] **Reconcile button + tag-removal handling are live in production
      (2026-04-26 evening, commit `902ed5d`).** Pre-flight clean
      (`git status` clean, both typechecks green, 74/74 vitest, web build
      OK), `migrate:remote` returned "No migrations to apply!" (schema
      unchanged — `applyTagRemovals` and `reconcileTagEvents` use only
      pre-existing columns, `0005_tag_events_unique.sql` was already
      applied). Worker deployed: version
      `b323f5f8-158d-4a04-a403-62b6361fdffe` (rollback target
      `2485dfe4-d652-4fef-9a87-685ec1517173`), routes still bound on
      `*.workers.dev` and `isa-web.theperry.group/api/*`, cron
      `* * * * *` preserved. Pages deployed to `--branch main` (alias
      `https://31e802ef.fub-isa-web.pages.dev`); custom domain serves
      `index-D58QmMjT.js`, and the bundle confirmed to contain
      `Reconcile with FUB`, `reconcile-tags`, and `reconcileTags`. CLI
      smoke green: `/healthz` returns `{"ok":true}` on both hostnames,
      `POST /api/admin/reconcile-tags` without cookie returns
      `401 auth_required` (new endpoint inherits `cookieGuard`), and the
      Pages root returns `HTTP/2 200`. Browser click of the reconcile
      button and the live tag-removal smoke are non-blocking manual
      confirmations.

## In progress

- [ ] Open PR for `feat/isa-dashboard-monorepo-deploy` against
      `johnbarry-tpg/follow-up-boss:main`. Production is already running this
      branch's tip (Pages direct-deploy with `--branch main`); the PR is for
      review hygiene rather than a deploy gate.

## Up next

### Python SDK

- [ ] Continue user-priority SDK work (endpoint coverage, tests, docs, MCP as requested).

### Dashboard follow-ups (post-merge)

- [ ] **Deploy the 2026-04-26 evening dashboard audit + enhance pass.**
      Migrations to push: `0006_settings.sql` (creates `settings` table) and
      `0007_quality_stage_catalog.sql` (creates + seeds `quality_stages`).
      Run `npm --workspace apps/api run migrate:remote` first; then
      `npm --workspace apps/api run deploy` (Worker) and a Pages deploy of
      `apps/web/dist` on `--branch main`. Smoke-test the new
      `GET /api/settings`, `PUT /api/settings`,
      `GET /api/stats/pace`, `GET /api/stats/hourly-heatmap`,
      `GET /api/stats/quality-funnel`,
      `GET /api/stats/reconciliation`, and `GET /api/admin/validation`
      endpoints behind cookie auth. Rollback target if a regression
      lands: Worker version `b323f5f8-158d-4a04-a403-62b6361fdffe`
      (commit `902ed5d`).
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

- [ ] **Auth v2 — self-service password reset.** Deferred 2026-04-26 (see
      decisions log). Full plan lives in
      [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md):
      promote users from `AUTH_USERS_JSON` to a D1 `users` table, add
      `password_resets` + `password_version`, ship `/api/auth/reset-request` /
      `/api/auth/reset/check` / `/api/auth/reset` endpoints, send mail via the
      Cloudflare Email Routing `[[send_email]]` binding (verified
      destinations), CLI-only admin escape hatch for recovery and new-user
      provisioning. ~11-13 hours. Re-read the plan file before starting.
- [ ] Add future roadmap items only when explicitly requested
- [ ] **Post–v1-stable — FUB webhook health check (Option B):** After the v1 ISA
      dashboard is working and stable in production, run
      `WORKER_URL=<live *.workers.dev base> npm run register:webhooks` once
      (see `DEPLOY.md`) as an idempotent check that FUB subscriptions still
      match the Worker for `peopleTagsCreated`, `peopleUpdated`, and
      `callsCreated`. We skipped this at Worker deploy when adding only
      `isa-web.theperry.group/api/*` (existing webhook IDs 250/251/252 remain
      on `*.workers.dev` — no URL change required). Keep `WORKER_URL` aligned
      with how webhooks are actually delivered unless routes for `/webhooks/*`
      on another host are added first.
