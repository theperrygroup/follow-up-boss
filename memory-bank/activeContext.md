# Active Context

**Codename:** Hephaestus (Python SDK) + ISA Live Transfer Dashboard (TypeScript / Cloudflare)

## Note (2026-05-25 — Git / GitHub sync)

- **Git:** **`f99f2ea`** on **`main`**; **`origin`** → [johnbarry-tpg/Project_Hephaestus](https://github.com/johnbarry-tpg/Project_Hephaestus); **`upstream`** → [theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss). Working tree clean; **`git fetch origin`** succeeds.
- **Fork PR head:** Recreated **`johnbarry-tpg/follow-up-boss`** (GitHub fork of org repo) and force-pushed **`main`** to **`f99f2ea`** for cross-repo PR ( **`Project_Hephaestus`** is not a fork parent).
- **Org sync:** Open PR [#1](https://github.com/theperrygroup/follow-up-boss/pull/1) — **207+ commits** vs org **`e0bf545`**; awaits org admin merge. README/pyproject URLs unchanged until merge.

## Note (2026-05-21 — Full Cloudflare production deploy + verification)

- **Git:** **`52524b2`** on **`main`** (Janus ingest + Manage Janus SPA + departed ISAs + tag re-attribution stack).
- **Preflight:** **`npm ci`**; **`npm run typecheck`**; API Vitest **490**; web Vitest **52**; **`python3 -m pytest -q`** **183** passed (**165** deselected).
- **D1:** **`npm run migrate:remote`** — no pending migrations ( **`0020_janus_ingest.sql`** already applied); verified five **`janus_*`** tables on remote **`fub-isa`**; **`d1_migrations`** top = **`0020_janus_ingest.sql`**.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`9afddaaa-e170-4aad-ad92-72b86c955ba4`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** (bundle **`index-H7itY-fW.js`**, includes **`manage-janus`**) + **`npm run deploy:web`** with **`CLOUDFLARE_*`** exported from **`apps/api/.env`** → preview **`https://19eda46e.fub-isa-web.pages.dev`**; custom domain **`https://isa-web.theperry.group`**.
- **Backfill:** **`backfill:tag-events-reattribute`** dry-run **0** candidates (skip **`--apply`**).
- **Smoke (curl):** Worker **`/healthz`** **200** `{"ok":true}`; unauthenticated **`/api/*`** and Janus admin **401**; authenticated **`/api/auth/me`** **200** (`john.barry@theperry.group`); **`/api/isas`**, **`/api/events/recent`**, **`/api/events/recent?isaUserIds=428`**, **`/api/isas/activation-hints`**, **`/api/janus/agents`**, **`/api/agents/live`**, **`/api/stats/handoff-agent-workback`**, **`/api/stats/isa-coaching-summaries`**, **`/api/manager/overview`** all **200** with session cookie; Janus **`POST /api/janus/sync`** no/bad Bearer **401**; SPA roots **200** on custom domain, **`fub-isa-web.pages.dev`**, and preview host.
- **Operator (browser, pending):** Logged-in pass on **`/live-activity`** (ISA chips + **`?isa=`**), **Manage ISAs** (departed/restore), **`/manage-janus`**, **`/handoff-workback`**.
- **Outstanding (extension, out of repo):** Janus Chrome manifest **`host_permissions`** must whitelist prod Worker/SPA hosts before extension sync hits prod.

## Note (2026-05-20 — Manage Janus admin page SPA)

- **Web:** [`ManageJanusPage.tsx`](apps/web/src/pages/ManageJanusPage.tsx) at **`/manage-janus`** — setup card (webhook URL copy via [`janusSetup.ts`](apps/web/src/lib/janusSetup.ts)), create agent form, “Syncing today” strip (`api.janus.live`), roster table with Active/Revoked/All + rotate/revoke/details. [`JanusTokenRevealDialog.tsx`](apps/web/src/components/janus/JanusTokenRevealDialog.tsx) shows plaintext key once (ack required). Nav link in [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx). API client: `api.janus.*` in [`api.ts`](apps/web/src/lib/api.ts). Vitest [`ManageJanusPage.test.tsx`](apps/web/src/pages/ManageJanusPage.test.tsx) (**5**). Cookie auth only — no ISA self-service.
- **Docs:** [`docs/manage-janus-user-guide.md`](../docs/manage-janus-user-guide.md) (operators); [`docs/webhook-and-janus-integration-guide.md`](../docs/webhook-and-janus-integration-guide.md) (canonical FUB webhooks + Janus sync API reference).
- **Preflight:** `npm run typecheck`; `npm --workspace apps/web run test -- ManageJanusPage`.

## Note (2026-05-20 — Janus extension ingest backend)

- **New surface:** Backend-only — mounts a Hono sub-router [`janusRouter`](../apps/api/src/janus/router.ts) at **`/api/janus`** for the Janus Chrome extension (Project_Janus, locked at **v1.12.1**) plus cookie-authed read endpoints [`agentsReadRoute`](../apps/api/src/janus/agents-read.ts) at **`/api/agents`**. No `apps/web/` changes; no edits to `apps/api/src/webhooks/*`.
- **Endpoints:**
  - **`POST /api/janus/sync`** (per-ISA Bearer) → synchronously upserts [`janus_snapshots_latest`](../apps/api/migrations/0020_janus_ingest.sql), defers history `INSERT OR IGNORE` + `last_seen_at` touch + audit log via `c.executionCtx.waitUntil(...)`; returns `200 { ok, agentId, syncTimestamp }`.
  - **`POST /api/janus/agents`** (cookie) → creates agent + first key, returns plaintext token **once**.
  - **`POST /api/janus/agents/:id/rotate`** (cookie) → revokes existing keys, issues new plaintext.
  - **`POST /api/janus/agents/:id/revoke`** (cookie) → flips agent to `revoked`, revokes all keys.
  - **`GET /api/janus/agents`** (cookie) → list with `tokenPrefix` only (never plaintext) + `dialsToday`.
  - **`GET /api/agents/live`** (cookie) → active agents with snapshots from today (UTC), sorted by `dials` desc.
  - **`GET /api/agents/:agentId`** (cookie) → latest snapshot + last 30 history rows.
- **D1:** new migration [`0020_janus_ingest.sql`](../apps/api/migrations/0020_janus_ingest.sql) — `janus_agents`, `janus_agent_keys` (SHA-256 hash + 12-char prefix), `janus_snapshots_latest`, `janus_snapshots_history` (PK `(agent_id, sync_timestamp)`), `janus_sync_log`. **Times stored as INTEGER unix ms** (matches the extension's `syncTimestamp`).
- **Auth split:** `janusRouter` mounted **before** the global `cookieGuard` in [`apps/api/src/index.ts`](../apps/api/src/index.ts) so the Bearer-only `/sync` endpoint is reachable; the router re-applies `cookieGuard` to `/agents/*` so admin endpoints stay cookie-protected. Read endpoints sit after the global guard. See [`decisions.md`](decisions.md) (2026-05-20).
- **Shared types:** [`packages/shared/src/janus.ts`](../packages/shared/src/janus.ts) exports **`JanusSyncPayload`**, **`JanusAgentPublic`**, **`JanusAgentLive`**, **`JANUS_LOG_ACTIONS`**, **`JANUS_SESSION_STATUSES`**. Re-exported from `@fub-isa/shared` and `@fub-isa/shared/janus`.
- **Cron retention:** [`runJanusRetention`](../apps/api/src/cron/janusRetention.ts) — 30-day window, prunes `janus_sync_log` + `janus_snapshots_history` only; piggybacks on the existing `0 12 * * *` cron slot in [`wrangler.toml`](../apps/api/wrangler.toml) — no new triggers entry.
- **Tests:** **42** new Vitest cases under `apps/api/test/janus-*.test.ts` + helper [`janus-mock-d1.ts`](../apps/api/test/janus-mock-d1.ts). Coverage: validator happy + 11 negatives, auth (missing / wrong-scheme / short / hash mismatch / revoked key / revoked agent), idempotency (1 history row after duplicate POST), latest upsert (newer `syncTimestamp` replaces), audit log on validation failure, admin create/rotate/revoke/list (plaintext-once + post-rotate `/sync` rejects old key), read endpoints (live sort + 30-row history + 404), retention (preserves agents/keys/latest), and **two full-Worker integration cases under `ENVIRONMENT=production`** that prove the `/api/janus/sync` Bearer route survives the global `cookieGuard` (mount-order invariant) and that `/api/janus/agents` correctly 401s without a cookie.
- **Preflight:** **`npm --workspace apps/api run typecheck`** clean; **`npm run typecheck`** (api + web) clean; **`npm --workspace apps/api run test`** **489** total (54 files) — **+42** Janus, **0** regressions.
- **Deploy (2026-05-20):** **`npm run migrate:remote`** applied **`0020_janus_ingest.sql`**; **`npm run deploy:api`** → version **`4c775842-8b05-4bf0-91e3-e76cd8d22071`**. Extension **`host_permissions`** bump still required before prod extension sync (out of repo).

## Note (2026-05-19 — Live ISA filter + departed roster retention)

- **Live activity ISA filter:** `GET /api/events/recent` accepts optional `?isaUserIds=428,335` (max 25, validated). [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) renders multi-select ISA chips (active roster only), syncs selection to shareable `?isa=` URL param, and passes `isaUserIds` through live poll, historical range, and infinite-scroll pagination.
- **Departed ISA semantics:** D1 migration [`0019_isas_departed.sql`](apps/api/migrations/0019_isas_departed.sql) adds `isas.departed_at`. `active=1` + `departed_at IS NULL` = current ISA (Live activity + default `GET /api/isas`). `active=1` + `departed_at` set = departed (hidden from current-work feeds, **kept** in historical KPIs/leaderboards that only gate `active=1`). `active=0` = hidden/non-ISA (unchanged 2026-04-27 default for auto-upserts).
- **Manage ISAs:** [`ManageIsasModal.tsx`](apps/web/src/components/ManageIsasModal.tsx) — segment tabs Current / Departed / Hidden / All; **Mark departed** / **Restore**; activation-hints badge + post-sync toast via `GET /api/isas/activation-hints`.
- **Preflight:** `npm ci`; `npm run typecheck`; API Vitest **447**; web Vitest **47**.
- **Deploy (2026-05-19 re-verify):** `npm run migrate:remote` — no pending migrations (**0019** already applied). **`npm run deploy:api`** → `fub-isa-api` version **`895b34a0-ef5a-4e69-ac42-e8042a12ab38`**. Re-attribution backfill dry-run **0** candidates (skip `--apply`). **`npm run build:web`** + **`npm run deploy:web`** → **`https://32b2dc13.fub-isa-web.pages.dev`** / **`https://isa-web.theperry.group`**. Smoke: `/healthz` **200** `{"ok":true}`; SPA **200**; `/api/auth/me`, `/api/events/recent?isaUserIds=428`, `/api/isas/activation-hints` **401** without cookie. **Operator:** logged-in pass on Live activity ISA chips + Manage ISAs departed/restore + Roland Live activity rows (post re-attribution).

## Note (2026-05-19 — Live activity tag_events re-attribution fix)

- **Symptom:** New ISA Roland Mapalad (FUB user **428**, `isas.active = 1` since **2026-05-15**) had **0 rows** on the Live activity feed despite **368** outbound calls and **3** `tag_event_log` rows in the prior 48h. Lead **288657** he was working carried `ISA-VIEWED` since **2026-04-30** under FUB user **1**, so the `tag_events.isa_user_id` for that pair never updated.
- **Root cause:** [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts) only called `Db.insertTagEvent` for `addedIsaTags` (newly added in the webhook payload). Snapshot-only observations — where the lead already carried the tag from a previous ISA — were appended to `tag_event_log` but never refreshed the `tag_events` state row, so the Live activity `INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1` kept attributing the lead to the original ISA forever.
- **Fix:** Handler now upserts `tag_events` for **every current ISA tag** on the snapshot, credited via `creditIsaUserIdForTag`. The existing ON CONFLICT guard (`WHERE excluded.occurred_at > tag_events.occurred_at`) protects against stale/out-of-order replays. `openTransferEvent` stays gated on `addedIsaTags` so re-applies of `ISA_TRANSFER_SUCCESSFUL` do not open duplicate monitors. One-time backfill script [`apps/api/scripts/backfill-tag-events-reattribute.mjs`](apps/api/scripts/backfill-tag-events-reattribute.mjs) (`npm --workspace apps/api run backfill:tag-events-reattribute`) picks the latest `tag_event_log` row per `(tag, fub_person_id)` and re-stamps `tag_events.isa_user_id` / `occurred_at` / `raw_json` when (a) latest log row is strictly newer than current `tag_events.occurred_at`, (b) credits a non-null ISA, and (c) that ISA is in `isas.active = 1`.
- **Preflight:** **`npm run typecheck`**; API Vitest **438** (new: `handlers-tags-reattribute` **6**, `backfill-tag-events-reattribute` **7**); web Vitest **43**.
- **Deploy:** **`npm run migrate:remote`** — no pending migrations. **`npm run deploy:api`** → `fub-isa-api` Current Version ID **`6b16b785-864e-4191-9ecd-0ca1a86177a7`**.
- **Production backfill:** dry-run identified **103** candidates (Roland **1**, plus user **335**: **65**, **386**: **22**, **420**: **15** — same pattern of ISAs picking up leads previously tagged by others). `--apply` executed **103** UPDATEs in **22.4 ms**; second dry-run confirms idempotency (**0** candidates).
- **Smoke:** Worker **`/healthz`** **200** `{"ok":true}`; `isa-web.theperry.group/api/auth/me` and `…/api/events/recent` without cookie **401** `auth_required`. Direct D1 query on `tag_events INNER JOIN isas active = 1 WHERE isa_user_id = 428` returns lead **288657** under name **Roland Mapalad** at `2026-05-20T01:13:06Z`.
- **No web bundle redeploy** required (server-side fix only; the `LiveFeed` UI consumes the existing `/api/events/recent` shape unchanged).

## Note (2026-05-18 — Cloudflare production sync)

- **Git at deploy time:** **`b252af2`** (includes agent work-back insights UI + handoff API updates; **`setuptools<82`** CI fix already on branch).
- **D1:** **`npm run migrate:remote`** — no pending migrations; remote **`d1_migrations`** through **`0018_call_audits_transition_quality.sql`** verified.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`571df3f8-1f1b-4488-b480-309511081bfc`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://0d122c67.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; wrangler Source **`b252af2`**; custom domain **`https://isa-web.theperry.group`**). Production bundle **`index-qsYN5uiu.js`** includes **Volume vs quality** (Handoff Workback agent insights).
- **Preflight:** **`npm ci`**; **`npm run typecheck`**; API Vitest **425**; web Vitest **43**; **`python3 -m pytest -q`** **183** passed.
- **Smoke (curl):** Worker **`/healthz`** **200** `{"ok":true}`; same-origin **`/api/auth/me`**, **`/api/stats/isa-coaching-summaries`**, **`/api/stats/handoff-agent-workback`** without cookie **401** `auth_required`; SPA **`/`** **200** on custom domain and **`fub-isa-web.pages.dev`**.
- **Operator:** Log in and spot-check **`/handoff-workback`** (scatter + outcome stack) and **`/live-activity`** (coaching cards, 30s–&lt;90s filter, infinite scroll).

## Note (2026-05-18 — CI Python 3.8 matrix fix)

- **Cause:** GitHub Actions run **26038344561** — `python (3.8)` failed at `pip install -e ".[dev]"` because **`setuptools>=82`** (Dependabot) requires Python **≥3.9**; dev/runtime floors (`pytest` 8.4+, `requests` 2.32.5, `python-dotenv` 1.2.1, lint tools) likewise have no 3.8 wheels.
- **Fix:** [`pyproject.toml`](../pyproject.toml) — `build-system` **`setuptools>=61.2,<82`**; PEP 508 markers on **runtime** + **`[dev]`** optional-deps (3.8 gets `pytest<8.4`, `pytest-cov<7`, capped `requests`/`python-dotenv`; lint stack **3.9+** only).
- **Checks:** local **`python3 -m pytest -q`** (**183** passed); **`npm run typecheck`**; **`npm test`** (**425** API). Push and confirm **python (3.8)** + **python (3.11)** green in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

## Note (2026-05-16 — Agent work-back routing insights charts)

- **Web:** [`HandoffWorkbackAgentInsights.tsx`](apps/web/src/pages/handoff-workback/HandoffWorkbackAgentInsights.tsx) — volume vs quality scatter (cohort × success% or touched ≤7d), median quadrant lines, tier-colored bubbles; 100% stacked outcome bars sorted by fallout; min-cohort filter (default 3), hide unresolved, scope callout. Wired from [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx). Vitest [`HandoffWorkbackAgentInsights.test.ts`](apps/web/src/pages/handoff-workback/HandoffWorkbackAgentInsights.test.ts) + page test.

## Note (2026-05-16 — Documentation audit wired)

- **Tooling:** [`scripts/audit-documentation.mjs`](../scripts/audit-documentation.mjs); **`npm run docs:audit`** / **`npm run docs:check`** in root [`package.json`](../package.json). Report: **`memory-bank/documentation-audit-YYYY-MM-DD.md`**. Runbook: [`docs/runbooks/documentation-audit.md`](../docs/runbooks/documentation-audit.md). CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs the audit on the **node** job with **`continue-on-error: true`** until Tier 1 is clean; remove that flag to block merges on Tier 1 gaps.
- **Checks:** **`npm run docs:audit`** (Tier 1 currently reports gaps — expected ratchet baseline).

## Note (2026-05-15 — Cloudflare production deploy)

- **D1:** **`npm run migrate:remote`** — no pending migrations.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`4392f98a-147d-4020-bcc7-d643f3a8fe15`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://e11f41ce.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Preflight:** **`npm run typecheck`**; API Vitest **425**; web Vitest **39**.
- **Smoke:** **`GET …/healthz`** **200** `{"ok":true}`; **`GET isa-web.theperry.group/api/auth/me`** and **`GET …/api/stats/handoff-agent-workback?…`** without cookie **401** `auth_required`; **`GET isa-web.theperry.group/`** **200**; preview host root **200**.

## Note (2026-05-15 — Handoff Workback full recalibration / schema v3)

- **Contract:** Funnel stage 2 + `resolveReceivingAgentForWorkback` aligned in [`transfer-handoff-funnel.ts`](apps/api/src/services/transfer-handoff-funnel.ts); work-back **`schema_version` 3** in [`handoff-agent-workback.ts`](apps/api/src/services/handoff-agent-workback.ts) — `workback_diagnostics`, activity-window median, linear P90 (`percentileLinearInclusive`); shared types in [`packages/shared/src/types.ts`](packages/shared/src/types.ts).
- **UI:** [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx) + [`HandoffWorkbackDiagnosticsPanel.tsx`](apps/web/src/pages/handoff-workback/HandoffWorkbackDiagnosticsPanel.tsx); Vitest [`HandoffWorkbackPage.test.tsx`](apps/web/src/pages/HandoffWorkbackPage.test.tsx).
- **Docs:** [`docs/handoff-workback.md`](docs/handoff-workback.md); links from [`docs/README.md`](docs/README.md), [`docs/architecture.md`](docs/architecture.md), [`DEPLOY.md`](DEPLOY.md), root [`README.md`](README.md). ADR in [`decisions.md`](decisions.md) (2026-05-15 Handoff Workback full recalibration).
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/api run test -- handoff-agent-workback transfer-handoff-funnel`**; **`npm --workspace apps/web run test -- HandoffWorkbackPage`**.

## Note (2026-05-15 — Zero-assumption documentation baseline)

- **Docs:** Canonical pattern [`docs/patterns/zero-assumption-documentation.md`](../docs/patterns/zero-assumption-documentation.md); hub row in [`docs/README.md`](../docs/README.md); [`.cursorrules`](../.cursorrules) Documentation section; ADR in [`decisions.md`](decisions.md) (2026-05-15).
- **Markers:** Normalized bare `TODO:` / `FIXME`-style markers in Python attachment stubs, `tasks/endpoint_tasks.md`, and docs HTML comments to `TODO[Hephaestus-docs]:` / `<!-- TODO[Hephaestus-docs]: … -->` where applicable.
- **Code:** `@file` headers — `packages/shared` enriched (including `types.ts` doc fixes + `TransferReconciliation` JSDoc placement); bulk `@file` pass on `apps/api/src` (**54**), `apps/api/test` (**48**), `apps/web/src` (**55**), `apps/api/scripts` **`.mjs`** (**14**, shebang-first), `follow_up_boss/` + `tests/` + `scripts/*.py` (module `@file` lines inside/in addition to existing docstrings), **`apps/api/migrations/*.sql`** (**18**). Config: [`apps/web/vite.config.ts`](../apps/web/vite.config.ts), [`postcss.config.js`](../apps/web/postcss.config.js), [`tailwind.config.js`](../apps/web/tailwind.config.js).
- **Checks:** **`npm run typecheck`**; **`npm test`** (API Vitest **418**); **`npm --workspace apps/web run test`** (**37**); **`python3 -m pytest -m "not integration and not slow"`** (**183** passed).

## Note (2026-05-15 — ISA Dashboard: communication volume star tooltips)

- **Web:** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) — **`PlainInfoTooltip`** beside the section header explains amber ★ (per-channel #1 for the selected Day/Week window, ties, vs caps / combined-volume styling); each star **`title`** names the channel + **day/week** wording. Vitest [`IsaCommunicationVolume.test.tsx`](apps/web/src/components/IsaCommunicationVolume.test.tsx) (**6**).
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/web run test -- IsaCommunicationVolume`**.

## Note (2026-05-15 — Agent work-back audit: median fix + SPA richness)

- **API:** [`computeHandoffAgentWorkback`](apps/api/src/services/handoff-agent-workback.ts) — per receiving-agent **`ar.deltas`** now mirrors ISA logic (first outbound within **7d SLA**), so **`median_sec_to_first_outbound`** on **`by_agent`** is populated. Vitest [`handoff-agent-workback.test.ts`](apps/api/test/handoff-agent-workback.test.ts) asserts **7200**s median for the handoff fixture agent.
- **Web:** [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx) — **`PlainInfoTooltip`** on summary KPIs and key table headers; copy distinguishes **fixed 7d SLA** vs **N-day activity window**; summary adds SMS/email/talk totals, avg talk/call, **≤24h %**; receiving-agent table adds **Talk (window)**, compact **outcomes** (**S·IF·st·nA**), **Med. qualify** / **Med. appt**; unresolved-assignee banner; **Export agents/ISAs CSV**; link to main dashboard funnel; Recharts tooltip formatter typed for strict **`tsc -b`**.
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/api run test -- handoff-agent-workback.test.ts`**; **`npm --workspace apps/web run test`** (**36**).

## Note (2026-05-15 — Coaching by ISA: D1 summaries decoupled from feed)

- **API:** [`GET /api/stats/isa-coaching-summaries`](apps/api/src/routes/stats.ts) + [`isa-coaching-summaries.ts`](apps/api/src/services/isa-coaching-summaries.ts) — completed **`call_audits`** aggregated per ISA over QA lookback **7/14/30** (reference time **`COALESCE(call_called_at, updated_at)`**); Vitest [`isa-coaching-summaries.test.ts`](apps/api/test/isa-coaching-summaries.test.ts).
- **Web:** [`api.ts`](apps/web/src/lib/api.ts) **`isaCoachingSummaries`** / **`IsaCoachingSummaryApiRow`**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) fetches coaching rows from the Worker ( **`auditLookbackDays`** + refresh after **`onAuditSaved`** ) and passes them to **`buildIsaCoachingCardsForRoster`** instead of **`computeCoachingByIsa`**; **`computeAuditHeaderMetrics`** remains feed-scoped. [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) clarifies per-ISA bars vs Historical tag-event range; empty-state copy references QA lookback. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) — Tooltip **`content`** callback props explicitly typed for **`tsc -b`**. [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx) mocks **`isaCoachingSummaries`** (**5** tests).
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/web run test -- src/components/LiveFeed.test.tsx`** (**5**); **`npm --workspace apps/api run test -- isa-coaching-summaries.test.ts`** (**4**).
- **Deploy (re-confirmed):** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`d8f0a972-2c58-40dc-bd1f-5306903f5422`**; **`npm run build:web`** + **`npm run deploy:web`** → **`https://3e553e3b.fub-isa-web.pages.dev`** (custom domain **`https://isa-web.theperry.group`**). Smoke: **`GET …/healthz`** **200** `{"ok":true}`; **`GET …/api/stats/isa-coaching-summaries?lookbackDays=30`** without cookie **401** `auth_required` (workers.dev + same-origin). **`npm run typecheck`**; Vitest **`isa-coaching-summaries`** (**4**) + **`LiveFeed.test`** (**5**). Git **`f77f840`** (local; commit if/when pushed).

## Note (2026-05-15 — Live activity: 30s–<90s outbound filter)

- **`GET /api/events/recent`:** optional **`callFilter=outbound_30_90`** — joined outbound duration in **[30, 90)** seconds (`>=` min, `<` max), same **`COALESCE(c_isa.duration_sec, c_any.duration_sec)`** predicate shape as **`callFilter=conversation`**; constants **`RECENT_EVENTS_OUTBOUND_30_90_*`** in [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts); branch in [`events.ts`](apps/api/src/routes/events.ts). Vitest [`events.test.ts`](apps/api/test/events.test.ts).
- **Web:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — **`durationCallFilter`** state (**`all` | `conversation` | `outbound_30_90`**) with two **mutually exclusive** checkboxes (**30s–<90s** and **90s–5 min**); [`api.ts`](apps/web/src/lib/api.ts) **`RecentEventsCallFilter`** + **`buildRecentEventsQuery`**.
- **Checks:** **`npm --workspace apps/api run typecheck`**; **`npm --workspace apps/api run test -- events.test.ts`** (**25** passed); **`npm --workspace apps/web run test -- src/components/LiveFeed.test.tsx`** (**4** passed).
- **Deploy:** requires **`npm run deploy:api`** (Worker) for production; SPA-only deploy would not apply the new query handling.

## Note (2026-05-15 — Live activity feed: infinite scroll IO refresh)

- **Issue:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) used **`IntersectionObserver`** on the list sentinel; after **`loadMore`** appended rows, the sentinel could **stay** intersecting without a new IO event, so pagination often stalled after one page (Live + Historical).
- **Fix:** Keep the observer in **`feedScrollObserverRef`**; in **`loadMore`** **`finally`**, after **`loadingMore`** clears, **double `requestAnimationFrame`** then **`unobserve` + `observe`** the sentinel when **`scrollStateRef.current.canLoadMore`** so the observer re-delivers while the sentinel remains visible.
- **Tests:** [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx) — **`live tab: chains pagination when sentinel stays intersecting`** with a stub **`IntersectionObserver`** that fires on each **`observe`**. **`npm run typecheck`**; **`npm --workspace apps/web run test -- src/components/LiveFeed.test.tsx`** (**4** passed).
- **Pages deploy (SPA only):** **`npm run build:web`** + **`npm run deploy:web`** → **`https://8baf1a91.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**). Git **`d2bdfdd`** (local; commit if/when pushed).

## Note (2026-05-13 — Cloudflare deploy: Worker + Pages refresh)

- **Git at deploy time:** **`6ca2725`**.
- **D1 remote:** **`npm run migrate:remote`** — no pending migrations.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`bfcab34b-0c16-4359-bcd4-bc0216be1027`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://a417c3df.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Preflight:** **`npm ci`**; **`npm run typecheck`**; API Vitest **412**; web **34**.
- **Smoke (curl):** Worker **`/healthz`** **200** `{"ok":true}`; **`GET …/api/auth/me`**, **`POST …/api/call-audits/batch`**, **`GET …/api/stats/suspicious-activity-summary`** without cookie **401**.

## Note (2026-05-13 — Cloudflare deploy: D1 0018 + Transition Quality Worker/Pages)

- **Git at deploy time:** **`41d3746`**.
- **D1 remote:** **`npm run migrate:remote`** applied **`0018_call_audits_transition_quality.sql`**. Verified remote **`sqlite_master`** for **`call_audits`** includes **`score_transition_quality`** / **`comment_transition_quality`**.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`a57aaffc-6800-415c-9940-592348bb495c`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://2fc5f5a7.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Preflight:** **`npm ci`**; **`npm run typecheck`**; API Vitest **411**; web **34** via **`npm --workspace apps/web run test`**.
- **Smoke (curl):** **`GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200** `{"ok":true}`; **`GET https://isa-web.theperry.group/api/auth/me`** **401** without cookie; **`POST …/api/call-audits/batch`** / **`GET …/api/stats/suspicious-activity-summary`** without cookie **401**. **`GET https://isa-web.theperry.group/healthz`** returns the SPA shell (HTML), not JSON — use the Worker **`*.workers.dev`** URL or **`/api/*`** for Worker-backed checks on that host.
- **Manual follow-up:** Log in on **`https://isa-web.theperry.group`**, Live activity → **Audit**, confirm **Transition Quality** Likert + suspicious-on-draft + coaching header / summary card behavior.

## Note (2026-05-13 — Hephaestus: Transition Quality + draft suspicious + recency)

- **Shipped in repo:** Five-metric call QA (Transition Quality replaces Handoff/Transfer), [`0018_call_audits_transition_quality.sql`](apps/api/migrations/0018_call_audits_transition_quality.sql), shared [`call-audit-recency.ts`](packages/shared/src/call-audit-recency.ts), coaching lookback **7/14/30** with recency-weighted vs raw averages, suspicious visible before full Likerts, **`GET /api/stats/suspicious-activity-summary`** **30d** weighted pressure + tier, batch rollup pressure fields, CSV + summary card updates. Root [`.npmrc`](.npmrc) **`install-strategy=nested`** fixes hoisted-only **`tsc`** in **`apps/web`**. **`isCallAuditPersistComplete`** + PUT merge: valid suspicious + reason ⇒ **`audit_status: complete`** with zero-metric base before penalties when Likerts incomplete. **SPA:** optional Likert copy; no **Score breakdown** label in drawer; coaching header hint for incomplete scores while suspicious. Reason still required.
- **Checks:** **`npm run typecheck`**; API Vitest **412**; web **34**.
- **Deploy:** Run **`npm run migrate:remote`** for **`0018`** before deploying the Worker that reads **`score_transition_quality`**.

## Note (2026-05-14 — Cloudflare deploy: suspicious call audits production)

- **Git at deploy time:** **`285bed0`**.
- **D1 remote:** **`npm run migrate:remote`** applied **`0017_call_audits_suspicious.sql`**. Verified **`d1_migrations`** and **`pragma_table_info('call_audits')`** for **`audit_subject_isa_user_id`**, suspicious columns, **`rolling_suspicious_rate_7d`**, **`rolling_suspicious_penalty_applied`**.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`1bc43bc6-88cb-4414-81ec-9ece9f3fab72`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://41d15337.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Preflight:** **`npm run typecheck`**; API Vitest **411**; web **34** via **`cd apps/web && npx vitest run --maxWorkers=2`**.
- **Smoke (curl):** **`GET …/healthz`** **200** `{"ok":true}`; **`GET isa-web.theperry.group/api/auth/me`** **401**; **`GET isa-web.theperry.group/`** **200**; **`POST …/api/call-audits/batch`** without cookie **401**; **`GET …/api/stats/suspicious-activity-summary`** without cookie **401**.
- **Manual follow-up:** Browser login on **`https://isa-web.theperry.group`** — Suspicious activity summary card, Live activity audit (flag + reason + save, rollups, clear audit), optional authenticated **`GET /api/stats/call-audits/export.csv`**.

## Note (2026-05-14 — ISA Dashboard: QA summary + transfer detail removed)

- **Change:** [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) — dropped **QA summary**, **Transfer detail** (per-row table, in-page TE backfill, transfer-events **Export CSV** modal). Initial range fetch now calls **`summary`**, **`leaderboard`**, and **`reconciliation`** only. Deleted unused SPA files **`QaSummaryPanel.tsx`**, **`TransferTable.tsx`**, **`BackfillTransferEventsButton.tsx`**. [`api.ts`](apps/web/src/lib/api.ts) client methods unchanged.
- **Checks:** **`cd apps/web && npx tsc -b --noEmit`** green.

## Note (2026-05-13 — Hephaestus: suspicious call audits + clear audit)

- **D1:** new migration [`0017_call_audits_suspicious.sql`](apps/api/migrations/0017_call_audits_suspicious.sql) — `audit_subject_isa_user_id`, suspicious flag/reason/comment/timestamps, penalty snapshots, escalation snapshot; index on `(audit_subject_isa_user_id, updated_at)`. **Deploy:** `npm run migrate:remote` before Worker.
- **Shared:** [`call-audit-score.ts`](packages/shared/src/call-audit-score.ts) — `SUSPICIOUS_REASONS`, `computeBaseCallAuditResult`, `applySuspiciousAndRollingPenalties` (order: −15, fake cap at 49 before rolling, rolling subtract, clamp, rating; fake → `high_risk`; else flagged → rating capped at `needs_coaching`), `rollingPenaltyFromRate7d`. Tests in [`call-audit-score.test.ts`](apps/api/test/call-audit-score.test.ts).
- **API:** [`call-audits.ts`](apps/api/src/routes/call-audits.ts) — `DELETE /api/call-audits/:fubCallId`; PUT merges suspicious fields (**`suspicious_reason_required`** when flagged; draft audits may save suspicious metadata without full scores); rolling 7d penalty excludes current call; escalation snapshot on each complete save with ISA; batch returns `isaSuspiciousRollups`. [`suspicious-escalation.ts`](apps/api/src/lib/suspicious-escalation.ts). [`stats.ts`](apps/api/src/routes/stats.ts) — `GET /api/stats/suspicious-activity-summary`, `GET /api/stats/call-audits/export.csv`.
- **Web:** drawer clear + suspicious UI + 💩 badge + `auditSubjectIsaUserId` on save; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) row badge + rollups; [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) flagged-in-view + rollup lines + 5/7/10d display toggle; [`SuspiciousActivitySummaryCard.tsx`](apps/web/src/components/SuspiciousActivitySummaryCard.tsx) on [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx); [`api.ts`](apps/web/src/lib/api.ts) types + `deleteCallAudit` / `suspiciousActivitySummary`.
- **Checks:** `npm run typecheck`; `npm --workspace apps/api run test` (**411**); `npm --workspace apps/web run test` (**34**). **`LiveFeed.test.tsx`** first case uses a **15s** per-test timeout so cold Vitest runs do not hit the default **5s** limit before **`recentEvents`** fires.

## Note (2026-05-14 — Cloudflare deploy: Call QA v2 production)

- **Git at deploy time:** **`e683228`** (`feat(Hephaestus): enhance call audit scoring and response structure`).
- **D1 remote:** **`npm run migrate:remote`** applied **`0015_call_audits.sql`** and **`0016_call_audits_six_metrics.sql`** (remote had not yet run **`0015`**). Verified **`d1_migrations`** includes **`0016_call_audits_six_metrics`** and **`PRAGMA table_info(call_audits)`** lists **`score_accent_intelligibility`**, **`score_speaking_speed`**, **`score_sentiment`** (no **`accent_*`** columns).
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`9e2fbc0e-a593-47a8-9219-77bc415d00d8`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** unchanged.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://7cc47699.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Preflight:** **`npm run typecheck`**; API Vitest **`call-audits.test.ts`** + **`call-audit-score.test.ts`** **12** passed; full web **30** via **`cd apps/web && npx vitest run --maxWorkers=2`** (default **`vitest run`** parallelism hit **5s** timeouts on unrelated component tests locally).
- **Smoke (curl):** **`GET …/healthz`** **200** `{"ok":true}`; **`GET isa-web.theperry.group/api/auth/me`** **401**; **`GET isa-web.theperry.group/`** **200**; **`POST …/api/call-audits/batch`** without cookie **401**.
- **Manual follow-up:** Log in on **`https://isa-web.theperry.group`**, Live activity → **Audit**, confirm six Likert scores + save (migrated prior audits are **`draft`** until re-scored per **`0016`**).

## Note (2026-05-14 — Call QA v2, live layout, coaching header)

- **Scoring:** [`packages/shared/src/call-audit-score.ts`](packages/shared/src/call-audit-score.ts) — six Likert metrics, new weights/guardrails/bands (**acceptable** 65–79). **D1:** [`0016_call_audits_six_metrics.sql`](apps/api/migrations/0016_call_audits_six_metrics.sql) rebuilds **`call_audits`** (run **`npm run migrate:remote`** before prod deploy).
- **API/UI:** [`call-audits.ts`](apps/api/src/routes/call-audits.ts), [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx) (save error message), [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) per-ISA coaching cards, [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) pace row no longer embeds **`LiveFeed`**.
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/api run test -- call-audits.test.ts call-audit-score.test.ts`**; **`npm --workspace apps/web run test`**.

## Note (2026-05-13 — `coverage.xml` no longer tracked)

- **Change:** [`.gitignore`](.gitignore) lists **`coverage.xml`**; removed from Git index (**`git rm --cached`**). Pytest-cov XML stays local only; avoids machine-specific paths in commits.
- **Commit:** **`chore(Hephaestus): stop tracking pytest coverage.xml`**.

## Note (2026-05-13 — Tailwind v4 CSS entry: `@import` + `@config`)

- **Issue:** Dashboard layout broke after **`@tailwindcss/postcss`** because v4 **does not process** legacy **`@tailwind base/components/utilities`** in [`apps/web/src/styles/index.css`](apps/web/src/styles/index.css).
- **Fix:** **`@import "tailwindcss";`**, **`@config "../../tailwind.config.js";`** (so `content` + `theme.extend` still apply), **`body`** uses **`font-family: var(--font-sans);`** instead of **`theme("fontFamily.sans")`**.
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/web run build`**; web Vitest **30** passed.

- **Live (2026-05-13):** **`npm run deploy:web`** after **`build:web`** → Pages **`https://c540a80c.fub-isa-web.pages.dev`**. **`https://isa-web.theperry.group/`** serves **`index--AsifngQ.css`** (~**76 kB**) with **`tailwindcss v4.3.0`** header + utilities (layout fix confirmed on wire). API **`/healthz`** **200**; same-origin **`/api/auth/me`** **401** without cookie.

## Note (2026-05-13 — Cloudflare live confirmation: CLI vs git + API smoke)

- **Worker (`wrangler deployments list` in `apps/api`):** latest production version **`0735da9f-e219-448b-bb3d-a3bf8ee77ec2`**, deployment created **`2026-05-13T23:05:15.016Z`** — matches the six-stream deploy note below.
- **Pages (`wrangler pages deployment list --project-name fub-isa-web`):** latest production deployment **`b90713c9-…`**, URL **`https://b90713c9.fub-isa-web.pages.dev`**, wrangler “Source” short SHA **`7d7d268`** (direct upload; may differ from local **`git rev-parse --short HEAD`** when **`--commit-dirty`** / timing).
- **Git at verification time:** **`912a9ec`** (`2026-05-13 17:07:14 -0600`).
- **Read-only API smoke (same-origin `https://isa-web.theperry.group`):** **`POST /api/auth/login`** invalid body → **401** `{"error":"invalid_credentials"}`; **`GET /api/auth/me`** no cookie → **401** `{"error":"auth_required"}`; **`GET /api/stats/isa-pipeline-snapshot`** no cookie → **401** `{"error":"auth_required"}`; Worker **`/healthz`** → **200** `{"ok":true}`.

## Note (2026-05-13 — six-stream verify, Tailwind v4 PostCSS, Cloudflare deploy)

- **Stream verification:** **A** API Vitest **401** tests (45 files); **B** `python3 -m pytest` **183 passed**, **165 deselected** (default markers in `pyproject.toml`); **C** root `npm run typecheck`; **D** `npm --workspace apps/web run build`; **E** focused API Vitest on webhooks / reconcile / `cookieAuth` / transfer-handoff / `verify` — **106** tests across **9** files; **F** `npm run lint` (API + web **`tsc --noEmit`**).
- **Build fix:** Tailwind **4** requires the separate PostCSS plugin — [`apps/web/postcss.config.js`](apps/web/postcss.config.js) now uses **`@tailwindcss/postcss`**; [`apps/web/package.json`](apps/web/package.json) adds **`@tailwindcss/postcss`**; root **`npm install`** updated the lockfile.
- **Deploy:** **`npm run deploy:api`** → Worker **`fub-isa-api`** version **`0735da9f-e219-448b-bb3d-a3bf8ee77ec2`** at **`https://fub-isa-api.tpg-cloudflare.workers.dev`** (route **`isa-web.theperry.group/api/*`** unchanged). **`npm run deploy:web`** → Pages **`https://b90713c9.fub-isa-web.pages.dev`** (project **`fub-isa-web`**; custom domain **`https://isa-web.theperry.group`**).
- **Smoke (read-only curl):** Worker **`/healthz`** **200** `{"ok":true}`; **`https://isa-web.theperry.group/api/auth/me`** **401** without cookie; SPA **`/`** **200**. **`npm audit --omit=dev`:** **0** vulnerabilities (informational).
- **First verification wave:** bare **`pytest`** was missing on `PATH`; reran **B** as **`python3 -m pytest`**. **D** initially failed until the PostCSS change above.

## Note (2026-05-13 — fork Dependabot PR queue cleared + TS6/React dedupe)

- **GitHub:** Merged **26** open Dependabot PRs on **`johnbarry-tpg/follow-up-boss`** via **`gh pr merge --repo johnbarry-tpg/follow-up-boss --merge`** (used **`@dependabot rebase`** when branches conflicted). **`gh pr list --repo … --state open`** is empty.
- **Repo follow-up (pushed `origin/main` `bada5c0`):** **`ignoreDeprecations` `6.0`** in [`tsconfig.base.json`](tsconfig.base.json); **`rootDir` `../..`** in [`apps/api/tsconfig.json`](apps/api/tsconfig.json) and [`apps/web/tsconfig.json`](apps/web/tsconfig.json); root [`package.json`](package.json) **`overrides`** for **`react`** / **`react-dom`** **^19.2.6** plus lockfile regen so **Recharts 3** and peers resolve a single **React 19**.
- **Checks:** **`npm run typecheck`**; **`npm test`** (API **401**); **`npm --workspace apps/web run test`** **30**; **`python3 -m pytest -q`**.

## Note (2026-05-13 — SPA `datetime-local` → ISO uses local wall clock)

- **[`apps/web/src/lib/dates.ts`](apps/web/src/lib/dates.ts)** — **`inputValueToIso`** parses **`YYYY-MM-DDTHH:mm`** (optional **`:ss`**) with **`new Date(y, m, d, h, min, s)`** so the instant matches the browser’s local calendar (avoids **`Date(string)`** / ISO-without-offset ambiguity under **`TZ=UTC`** or differing engines). Callers: **[`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx)** Load range, **[`RangeControls.tsx`](apps/web/src/components/RangeControls.tsx)**. Vitest **[`dates.test.ts`](apps/web/src/lib/dates.test.ts)** round-trip vs **`localToInputValue`**. **`callAuditSummary.test.ts`** — added missing **`fub_person_id`** on fixture rows (typecheck). **`npm run typecheck`**; web Vitest **30**.

## Note (2026-05-13 — ISA Call Audit Scoring in Live activity)

- **D1:** [`0015_call_audits.sql`](apps/api/migrations/0015_call_audits.sql) — **`call_audits`** keyed by **`fub_call_id`** (FK **`calls`**), scores + accents + optional comments, server-computed **`computed_final_score`** / **`computed_final_rating`** / **`audit_status`**; scoring math in [`packages/shared/src/call-audit-score.ts`](packages/shared/src/call-audit-score.ts).
- **API:** [`POST /api/call-audits/batch`](apps/api/src/routes/call-audits.ts) **`{ callIds }`** (cap **100**); **`PUT /api/call-audits/:fubCallId`** partial upsert; **`404 call_not_found`** if call missing. Vitest [`call-audits.test.ts`](apps/api/test/call-audits.test.ts), [`call-audit-score.test.ts`](apps/api/test/call-audit-score.test.ts).
- **Web:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — **Audit summary header** (gauge, distribution, outcome badges, client filters), per-row **Audit** + badges; **[`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx)** drawer / sheet, **[`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx)**, **[`AuditCategoryInfoTooltip.tsx`](apps/web/src/components/AuditCategoryInfoTooltip.tsx)**; [`api.ts`](apps/web/src/lib/api.ts); aggregates [`callAuditSummary.ts`](apps/web/src/lib/callAuditSummary.ts) + [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts). **`npm run migrate:remote`** before Worker deploy when shipping.
- **Checks:** **`npm run typecheck`**; API Vitest **401**; web **27**.

## Note (2026-05-13 — Live activity: Historical subtab + date range)

- **API:** [`GET /api/events/recent`](apps/api/src/routes/events.ts) optional **`fromOccurredAt`** + **`toOccurredAt`** (both required together) filter **`tag_events.occurred_at`** via **`datetime(?)`** bounds; max span **`RECENT_EVENTS_MAX_RANGE_DAYS`** (**366**) in [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts); **`400`** errors **`occurred_at_range_incomplete`**, **`invalid_occurred_at_range`**, **`occurred_at_range_inverted`**, **`occurred_at_range_too_large`**. Binds range **before** conversation + cursor predicates. Vitest [`events.test.ts`](apps/api/test/events.test.ts).
- **Web:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — **Live** | **Historical** subtabs; historical presets (Today … 90d), **`datetime-local`** + **Load range**, no polling; infinite scroll + conversation filter pass range on every fetch. [`api.ts`](apps/web/src/lib/api.ts) **`RecentEventsParams`**. [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx).
- **Checks:** **`npm run typecheck`**; API Vitest **392**; web **24**.

## Note (2026-05-13 — ISA dashboard: pipeline chips, comm volume, LiveFeed tooltip, 90s conversation filter)

- **Pipeline:** [`GET /api/stats/isa-pipeline-snapshot`](apps/api/src/routes/stats.ts) optional **`isaIds`**; [`computeIsaPipelineSnapshot`](apps/api/src/services/isa-pipeline-snapshot.ts) filters assignee rows + totals; [`IsaPipelineSnapshot.tsx`](apps/web/src/components/IsaPipelineSnapshot.tsx) refetches on chip key; footer notes point-in-time vs KPI range.
- **Comm volume:** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) passes **`isaIds`** for single- and multi-chip (no more “full roster for one chip”).
- **Live activity:** [`RECENT_EVENTS_CONVERSATION_MIN_SEC`](apps/api/src/lib/recent-events-call-fields.ts) **90**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) **90s–5 min** checkbox + [`PlainInfoTooltip.tsx`](apps/web/src/components/PlainInfoTooltip.tsx) for long help copy.
- **Checks:** **`npm run typecheck`**; targeted API Vitest (`isa-pipeline-snapshot`, `events`, `communication-volume`) + web (`IsaPipelineSnapshot`, `IsaCommunicationVolume`).

## Note (2026-05-13 — Cloudflare deploy: active ISA roster live)

- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** version **`2776eb3e-0080-4c7e-ba02-4b00992722f9`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**. Ships **`GET /api/events/recent`** **`INNER JOIN isas … AND i.active = 1`**. No D1 migration.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://2667c397.fub-isa-web.pages.dev`** (custom domain **`https://isa-web.theperry.group`** same project). Smoke: **`/healthz`** **`{"ok":true}`**; **`/api/auth/me`** **401** without cookie.
- **Preflight:** **`npm run typecheck`**; API Vitest **383**.

## Note (2026-05-13 — Live activity: active ISA roster scope)

- **API:** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — **`INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1`** so the feed matches KPI/leaderboard validity (**Manage ISAs** active flag); rows with unknown assignee or inactive roster users no longer appear. Vitest [`events.test.ts`](apps/api/test/events.test.ts).
- **UI:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — subtitle states **active ISA roster** only.
- **Checks:** **`npm run typecheck`**; **`npm --workspace apps/api run test`** **383**; **`npm --workspace apps/web run test`** **20**.

## Note (2026-05-13 — Cloudflare deploy: live activity API + SPA)

- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** version **`a495e29e-8501-483a-952a-c25191b79a78`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**. No new D1 migration.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://b26f9567.fub-isa-web.pages.dev`** (custom domain **`https://isa-web.theperry.group`** same project). Smoke: **`/healthz`** **`{"ok":true}`**; **`/api/auth/me`** **401** without cookie.
- **Preflight:** **`npm run typecheck`**; API Vitest **382**.

## Note (2026-05-13 — Live activity: infinite scroll + 2–5 min call filter)

- **API:** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — optional cursor **`beforeOccurredAt`** + **`beforeId`** (stable paging); **`callFilter=conversation`** restricts to outbound **`COALESCE(isa, any)` duration** in **[`RECENT_EVENTS_CONVERSATION_MIN_SEC`, `RECENT_EVENTS_CONVERSATION_MAX_SEC`)** = **90–300s** ([`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts)); response adds **`hasMore`** (fetches **`limit + 1`**); assignee scope **`INNER JOIN isas … AND i.active = 1`**. Vitest [`events.test.ts`](apps/api/test/events.test.ts).
- **UI:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — head/tail merge with **8s** poll on first page only; **`IntersectionObserver`** on scroll container loads older rows; checkbox **90s–5 min outbound only**. [`api.ts`](apps/web/src/lib/api.ts) — **`recentEvents`**, **`RecentEventsParams`**, **`RecentEventsResponse`**.
- **Checks:** **`npm run typecheck`**; API Vitest **382**; web **20**.

## Note (2026-05-13 — Cloudflare deploy: recording URL sanitize + SPA)

- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** version **`abe8f48f-4f7a-4a09-ae84-49103db7892a`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**. No new D1 migration.
- **Pages:** production build + **`npm run deploy:web`** → **`https://c549d386.fub-isa-web.pages.dev`** (custom domain **`https://isa-web.theperry.group`** same project). Smoke: **`/healthz`** **`{"ok":true}`**; **`/api/auth/me`** **401** without cookie.

## Note (2026-05-13 — Live activity: outbound call duration, recording, transcript)

- **API:** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — **`last_outbound_fub_call_id`**, **`last_outbound_called_at`**, **`last_outbound_duration_seconds`**, **`last_outbound_recording_url`**, **`last_outbound_transcript`** (14d outbound window; ISA-preferring join + **`json_extract`** transcript paths; **48k** cap via [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts)). Vitest [`events.test.ts`](apps/api/test/events.test.ts).
- **UI:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — duration badge color buckets, call timestamp, **Recording** link, **Full transcript** `<details>` + download; [`api.ts`](apps/web/src/lib/api.ts) types.
- **Checks:** **`npm run typecheck`**; API Vitest **377**; web **20**. **Recording links:** FUB sometimes returns a **privacy placeholder** instead of an `https://` URL; **`isUsableRecordingUrl`** strips it in API + **`ingestCall`** so the SPA never uses it as `href` (avoids `isa-web…/*%20Recording…` broken URLs).

## Note (2026-05-13 — Manager View: Source performance chart)

- **API:** `GET /api/manager/sources` rows now include **`talk_time_seconds`**, **`unique_leads_dialed`**, **`conversation_rate`**, and **`transfer_rate`** (four decimal places); two extra D1 aggregates merged with existing dial / conversation / transfer groupings ([`apps/api/src/routes/manager.ts`](apps/api/src/routes/manager.ts)).
- **UI:** [`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx) — removed per-dot source text; rich hover tooltip; axis labels and window caption; median **ReferenceLine**s on dials and transfers; **log** X-axis when max/min positive dials ratio exceeds **50** (plot uses **`dialsPlot`** = `max(1, dials)` only for positioning under log); dot fill from transfer rate with **neutral slate** when **`dials < 5`**.
- **Tests:** [`apps/api/test/manager-sources.test.ts`](apps/api/test/manager-sources.test.ts). **`npm run typecheck`**; API Vitest **371**; web Vitest **20**.

## Note (2026-05-12 — Vite ESM config: `import.meta.dirname`)

- **`apps/web/vite.config.ts`:** Replaced **`__dirname`** with **`import.meta.dirname`** for **`resolve.alias`** paths (`@fub-isa/shared`, **`cookie`** pin). Matches **`"type": "module"`** and repo **`engines.node >= 24`**; avoids reliance on config **`__dirname`** shimming. **`npm --workspace apps/web run typecheck`** clean.

## Note (2026-05-13 — Agent work-back v2: scoring, outcomes, comms, tiered assignee)

- **API:** `GET /api/stats/handoff-agent-workback` returns **`schema_version: 2`** with engagement score (EngagementScore v1), activity-window call/SMS/email totals, funnel-aligned outcome buckets, slippage medians, and **`by_agent`** rows including **`attribution_tier_primary`**. Shared resolver: **`receiving-agent-resolve.ts`**; bundle includes **`leads.last_seen_assigned_user_id`** and TE **`lead_snapshot_json`**. Settings: **`handoffWorkbackActivityWindowDays`** (1–90); **`PUT /api/settings`** validates via **`routes/settings.ts`**.
- **UI:** **`HandoffWorkbackPage`** — v2 summary KPIs, sortable receiving-agent table, **Definitions** `<details>`; types in **`packages/shared/src/types.ts`** (`HandoffAgentWorkbackAgentRollupRow`, `HandoffWorkbackAttributionTier`).
- **Tests:** **`receiving-agent-resolve.test.ts`**; funnel + handoff mocks handle **`leads`** query and TE snapshot JSON; engagement score cap/milestone tests. **`npm run typecheck`**, **`npm --workspace apps/api run test`** **366**, **`npm --workspace apps/web run test`** **20**.
- **ADR:** **`memory-bank/decisions.md`** **2026-05-13** Agent work-back v2.

## Note (2026-05-12 — Pages deploy: dashboard tabs live)

- **Deploy:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://91ff3763.fub-isa-web.pages.dev`** (SPA includes **`/manager`**, **`/live-activity`**, **`/handoff-workback`**). Worker not redeployed (no API change for this release). **`migrate:remote`** skipped.

## Note (2026-05-12 — Manager View route restored)

- **Product:** Nav **Manager View** → **`/manager`** ([`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx)); re-registered in [`App.tsx`](apps/web/src/App.tsx) after regression when Agent work-back shipped. Primary nav uses **`flex-wrap`** for four tabs.

## Note (2026-05-12 — ISA live activity HUD tab)

- **Product:** Nav **Live activity** → **`/live-activity`** ([`IsaLiveHudPage.tsx`](apps/web/src/pages/IsaLiveHudPage.tsx)); reuses **[`LiveFeed`](apps/web/src/components/LiveFeed.tsx)** with **`variant="hud"`** (taller list, **“Live activity”** title, default **64** rows via **`api.recentEvents`**) vs default **`panel`** on main dashboard. Dashboard sidebar: link **Open full-screen live view →**. **`npm run typecheck`**; web Vitest **20**.

## Note (2026-05-12 — Agent work-back reporting slice shipped in repo)

- **Product:** New nav **Agent work-back** → **`/handoff-workback`** (Vite). API **`GET /api/stats/handoff-agent-workback`** (`apps/api/src/routes/stats.ts`) + service **`apps/api/src/services/handoff-agent-workback.ts`**. Shared response types in **`packages/shared/src/types.ts`** (`HandoffAgentWorkbackResponse`, …).
- **Semantics:** Same cohort as transfer & handoff funnel; first outbound call SLA (24h/7d, median/P90, histogram), qualifying calls (≥ `minCallDurationSeconds`), non-ISA outbound proxy, stage-move-in-7d, per-ISA and per-receiving-agent rollups. **`calls`** bundle extended in **`transfer-handoff-funnel.ts`** (`is_incoming`, `user_id`). Exported **`buildCohort`**, **`loadOutcomeBundle`**, **`pickAnchorTe`** for reuse.
- **Tests:** **`apps/api/test/handoff-agent-workback.test.ts`** (+ funnel test mock returns new call columns). **`npm --workspace apps/api run test`** **353**; **`npm run typecheck`**; **`npm --workspace apps/web run test`** **20**.
- **Deploy:** No new D1 migration. **Live (2026-05-12):** **`npm run deploy:api`** → **`fub-isa-api`** version **`fcd41664-64f5-463d-b426-cc10e1a4cc7f`**; **`build:web`** + **`deploy:web`** → Pages preview **`https://53a127cf.fub-isa-web.pages.dev`**. **`apps/web/vite.config.ts`** — explicit **`cookie`** resolve alias (Vite 6 + **`cookie@1`** CJS entry) so production **`vite build`** succeeds. Smoke: **`workers.dev/healthz`** **`{"ok":true}`**; **`/api/auth/me`** and **`/api/stats/handoff-agent-workback`** **401** without cookie; bundle contains **`handoff-workback`**. **Manual:** log in at **`https://isa-web.theperry.group/handoff-workback`** and confirm KPIs/tables load (cookie-authenticated **`GET`**).
- **Follow-ups (see `progress.md`):** agent SMS/email after handoff (needs attribution model), optional `validation` panel row, cron/API backfill notes for pre-webhook gaps.

## Note (2026-05-12 — “Met with Customer” stage duration count / FUB REST limits)

- **Ad-hoc script:** [`scripts/count_people_stage_duration.py`](../scripts/count_people_stage_duration.py) — resolves stage via **`GET /v1/stages`**, pages **`GET /v1/people?stage=<canonical name>`** (async **`httpx`**, env load like [`scripts/mean_calls_by_source.py`](../scripts/mean_calls_by_source.py)).
- **Exact answer for “days in current stage” ∈ (14, 180):** **not computable** from public REST alone — person **`allFields`** has **`stage` / `stageId`** but no **`stageUpdated`**; **`GET /v1/events`** documents restricted lead events and does not list stage transitions as a filterable type.
- **Partial metric (live run):** **1,334** people currently in stage **`Met with Customer`** (stage id **16**); pagination **`_metadata.total`** matched row count. Re-run: **`python3 scripts/count_people_stage_duration.py`**.

## Note (2026-05-12 — Zillow Preferred mean-calls answer via ad-hoc script)

- **Ad-hoc aggregate (no product change):** [`scripts/mean_calls_by_source.py`](../scripts/mean_calls_by_source.py) — async **`httpx`** + asyncio (`concurrency=12`), Basic auth **`FOLLOW_UP_BOSS_API_KEY`** loaded from repo-root **`.env`** (key never logged); pages **`GET /v1/people?source=Zillow Preferred&fields=id`** then fans out **`GET /v1/calls?personId=<id>&limit=1`** reading **`_metadata.total`**; retries **429/5xx** with exponential backoff + **`Retry-After`**.
- **Result (run 2026-05-12):** **N = 5,510** people with `source = "Zillow Preferred"`; sum **21,238** calls; **mean = 3.8544 calls/lead**; **4,612** leads have ≥1 call (898 with 0); per-lead range **0–67**; 0 fetch errors.
- **Earlier note superseded:** Prior 2026-05-12 entry stated agent had no key and only researched paths; the live aggregate is now recorded above.

## Note (2026-05-12 — Zillow Preferred + calls via FUB REST, research-only)

- **Research (no code shipped):** Official **`GET /v1/people`** supports query **`source`** (exact lead source string). **`GET /v1/calls`** supports **`personId`** (no source filter on calls). Aggregate **mean calls per ZP lead** = paginate people with `source=Zillow%20Preferred`, then for each `id` use **`GET /calls?personId=<id>&limit=1`** and read **`_metadata.total`** when present (else page calls). Watch **deep pagination** on people (`follow_up_boss/pagination.py` **offset ~2000**); use **`createdAfter`/`createdBefore`** windows if needed. Prefer **account / high-scope API key** for all users’ leads. Agent did not run a live aggregate (**`FOLLOW_UP_BOSS_API_KEY`** not in process env).

## Reflection (2026-05-07 — FUB API usage optimization)

- **Shipped:** Hourly [`sweepFunnelOutcomes`](apps/api/src/cron/sweepFunnelOutcomes.ts) reuses delta list rows for [`ingestAppointment`](apps/api/src/webhooks/handlers-outcomes.ts) / [`ingestDeal`](apps/api/src/webhooks/handlers-outcomes.ts) when snapshots are usable (**skip per-id GET**); [`listResourceDelta`](apps/api/src/services/fub.ts) returns `{ records, pages }`. Optional **`SPEED_LEADS_SYNC_INTERVAL_MINUTES`** ([`syncSpeedLeadsList`](apps/api/src/cron/syncSpeedLeadsList.ts)) and **`WEBHOOK_SETTLE_CONCURRENCY`** ([`settleWebhookBatch`](apps/api/src/webhooks/handlers.ts)); cron **`console.log(JSON.stringify({ job, … }))`** for tail dashboards. Docs: **[`DEPLOY.md`](DEPLOY.md)** §12 FUB quota knobs; **[`.env.example`](.env.example)**; **[`wrangler.toml`](apps/api/wrangler.toml)** `SPEED_LEADS_SYNC_INTERVAL_MINUTES`. ADR **[`decisions.md`](decisions.md)** **2026-05-07**.
- **Verify:** **`npm --workspace apps/api run test`** (**350**); **`npm run typecheck`**.

## Reflection (2026-05-08 — ISA Dashboard: `tag_event_log` UPSERT + deploy)

- **Root cause:** [`Db.appendTagEventLog`](apps/api/src/services/d1.ts) used `ON CONFLICT(tag, fub_person_id, event_id) DO NOTHING` without repeating the partial index predicate **`WHERE event_id IS NOT NULL`**, so D1/SQLite rejected every insert (**`SQLITE_ERROR` 7500**). `processPersonTagsChange` failed on the first ISA tag per lead; `settleAll` swallowed errors — no **`source='webhook'`** log rows and no new **`transfer_events`** from **`ISA_TRANSFER_SUCCESSFUL`** while **`webhook_log`** stayed healthy.
- **Shipped:** **`ON CONFLICT(…) WHERE event_id IS NOT NULL DO NOTHING`** + Vitest SQL-shape guard ([`tag-event-log.test.ts`](apps/api/test/tag-event-log.test.ts)). ADR **[`decisions.md`](decisions.md)** **2026-05-08**.
- **Git:** **`4344ee1`** on **`origin/main`**.
- **Deploy:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version **`66a155e0-0292-494f-a73f-ee56d607a4a5`**. Remote D1 smoke: **`tag_event_log.source='webhook'`** present post-deploy; probe rows removed (**`DELETE`** sentinel **`fub_person_id`** / ids **5641–5642**).
- **Operator (logged-in dashboard):** Run **`POST /api/admin/reconcile-tags`** (Reconcile) once to resync **`tag_events`** / append missing log rows from FUB lists, then **`POST /api/admin/backfill-transfer-events-from-log?from=…&to=…`** with **`{"apply":true}`** for any **`ISA_TRANSFER_SUCCESSFUL`** cohort still missing **`transfer_events`** (HTTP calls require auth cookie — not run in-agent).

## Reflection (2026-05-06 — Root README whole-repo refresh)

- **Shipped:** Root [`README.md`](../README.md) reframed as the **Hephaestus** monorepo GitHub/PyPI landing page: dual-purpose title, **mermaid** + folder table, expanded **Documentation** table ([`docs/readme-isa-tags.md`](../docs/readme-isa-tags.md), [`DEPLOY.md`](../DEPLOY.md), optional **MCP** install), **Ownership & contacts** (internal wiki/Slack pointer), [**Getting started**](../README.md#getting-started) (Python vs ISA dashboard, Node **24** / npm **11**), [**Testing & CI**](../README.md#testing--ci) table, expanded [**ISA Live Transfer Dashboard**](../README.md#isa-live-transfer-dashboard) (webhooks/signature, D1, `/api/*`, `/manager`, production URLs, cookie auth summary), **Changelog** note + **0.4.0** entry aligned with [`pyproject.toml`](../pyproject.toml).
- **Next:** None required unless PyPI should show a shorter long-description later (would need a separate `README.pypi.md` or similar product decision).

## Reflection (2026-05-06 — npm security upgrades merged to main + Cloudflare resync)

- **Shipped:** Same dependency tree as ADR **2026-05-06: Dashboard npm security upgrades** (**`hono`** **`^4.12.14`**, **`wrangler`** **`^4.88.0`**, **`vite`** **`^6.4.2`**, Linux-refreshed **[`package-lock.json`](package-lock.json)**).
- **Git:** **`chore/dependabot-security-upgrades`** merged to **`origin/main`** (**merge commit **`6b63fac`****).
- **Deploy (post-merge sync):** **`migrate:remote`** — none. **`npm run deploy:api`** → **`fub-isa-api`** Current Version **`3f3fea8f-a8a9-45a3-a5a5-568529ff2b1d`**. **`npm run build:web`** + **`npm run deploy:web`** → Pages **`https://e749bde1.fub-isa-web.pages.dev`** (production **`isa-web.theperry.group`**).
- **Smoke:** **`GET`** **`https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200** **`{"ok":true}`**; **`GET`** **`https://isa-web.theperry.group/healthz`** **200**; **`GET`** **`https://isa-web.theperry.group/api/auth/me`** (no cookie) **401**.

## Reflection (2026-05-06 — Speed list sync: dedupe member IDs)

- **Shipped:** [`Db.replaceSpeedLeadsListMembers`](apps/api/src/services/d1.ts) dedupes **`personIds`** with **`Set`** before chunked **`INSERT`** (avoids **`PRIMARY KEY (fub_person_id, list_id)`** violations if FUB returns duplicates). [`syncSpeedLeadsList`](apps/api/src/cron/syncSpeedLeadsList.ts) dedupes extracted ids so **`memberCount`** matches rows inserted. Vitest **[`sync-speed-leads-list.test.ts`](apps/api/test/sync-speed-leads-list.test.ts)** duplicate-id case.
- **Verification:** **`npm --workspace apps/api run test`** (**339**).

## Reflection (2026-05-06 — Dependabot + CI lockfile)

- **Shipped:** [`.github/dependabot.yml`](.github/dependabot.yml) — weekly Monday version updates for **`npm`** (`/`), **`pip`** (`/`), **`github-actions`** (`/`); **`open-pull-requests-limit: 15`** each (was **5** — Dependabot hit cap across ecosystems). **`gh api PUT repos/johnbarry-tpg/follow-up-boss/vulnerability-alerts`** + **`…/automated-security-fixes`** enabled Dependabot alerts / security updates on **`origin`** (GitHub UI: **`johnbarry-tpg/Project_Hephaestus`** rename redirect). **`theperrygroup/follow-up-boss`**: no API access from this token (**404** on alerts PUT) — org admins enable Settings → Code security there if needed.
- **CI:** Remote **`npm ci`** was failing (**`Missing: @emnapi/runtime@1.10.0`** on Linux); refreshed **[`package-lock.json`](package-lock.json)** via **`docker … node:24-bookworm-slim npm install`** so **`node_modules/@emnapi/runtime`** is hoisted (matches existing ADR on Linux **`npm ci`**). Push **`f376d3a`** → **CI** run **`25446067113`** **success** (`apps/api` + web Vitest + pytest matrix).
- **Next:** Review Dependabot PRs on **`main`**; merge after CI green. Regenerate lockfile on **Linux** if **`npm ci`** drifts again after macOS-only **`npm install`**.

## Reflection (2026-05-04 — Cloudflare deploy: speed-to-lead + D1 **0014** live)

- **`npm run migrate:remote`** — applied **`0014_speed_leads_fub_created.sql`** to remote **fub-isa**.
- **`npm run deploy:api`** → **`fub-isa-api`** Current Version **`7a60395e-53dc-4b17-8ee6-268d8bb648cf`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, route **`isa-web.theperry.group/api/*`**). Vars include **`SPEED_LEADS_SMART_LIST_ID=277`**, **`SPEED_LEADS_MAX_AGE_DAYS=3`**.
- **`npm run build:web`** + **`npm run deploy:web`** → Pages **`https://fb68c113.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`** serves the new bundle.
- **Smoke:** **`GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200** **`{"ok":true}`**; **`GET https://isa-web.theperry.group/healthz`** **200**.
- **Next:** Logged-in **`/manager`** — confirm Speed to lead populates after cron **`syncSpeedLeadsList`** (≤5 min) + webhook **`fub_created_at`** backfill on touched leads.

## Reflection (2026-05-04 — Speed to lead: FUB created + smart list)

- **Shipped:** D1 **`0014_speed_leads_fub_created`** — **`leads.fub_created_at`**, **`speed_leads_list_members`**. Manager cohort uses **`fub_created_at`** (today in **`APP_TZ`** ∩ max **`SPEED_LEADS_MAX_AGE_DAYS`**) + optional **`INNER JOIN`** when **`SPEED_LEADS_SMART_LIST_ID`** is set (**`277`**). **`syncSpeedLeadsList`** runs **every minute**: **`fields=id,created`** + **`mergeSpeedLeadsFromSmartList`** fills **`fub_created_at`** for list members; detail shows **Pending** until **`first_call_time`** exists; overview avg only counts answered leads.
- **Verify:** **`npm run typecheck`**; **`npm --workspace apps/api run test`** (**338**); **`npm --workspace apps/web run test`**. **Deploy:** **`migrate:remote`** then **`deploy:api`** / **`deploy:web`**.

## Reflection (2026-05-04 — ISA tag user guide doc)

- **Shipped:** [`docs/readme-isa-tags.md`](../docs/readme-isa-tags.md) — canonical seven ISA tags, when to use each, spelling vs Smart Lists, handoff vs live success, heatmap “workflow touches” scope, reconcile / first-occurrence caveats; hub row in [`docs/README.md`](../docs/README.md).
- **Next:** None required unless stakeholders want PDF/handout or in-app link.

## Reflection (2026-05-04 — Deploy Worker: D1 chunk fix live)

- **`npm run deploy:api`** from **`main`** → **`fub-isa-api`** Current Version **`d66543cf-8457-4a9b-ab79-a6725f1294f3`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, route **`isa-web.theperry.group/api/*`**).
- **Smoke:** **`GET …/workers.dev/healthz`** **200** **`{"ok":true}`**; **`GET isa-web.theperry.group/api/stats/isa-pipeline-snapshot`** (no cookie) **401** **`auth_required`**. **`/api/healthz`** on custom domain is behind **`cookieGuard`** (**401** without cookie) — use **`workers.dev/healthz`** for anon Worker health.
- **Browser:** Confirm logged-in **ISA pipeline — team tag totals** loads (no D1 bind error).

## Reflection (2026-05-04 — ISA pipeline snapshot: D1 **100** bind cap, not SQLite 999)

- **Correction:** Cloudflare D1 documents **`Maximum bound parameters per query | 100`** ([limits](https://developers.cloudflare.com/d1/platform/limits/)). The prior **`ISAS_LOOKUP_CHUNK = 400`** still threw **`too many SQL variables`** in production. **`ISAS_LOOKUP_CHUNK = 100`** in [`isa-pipeline-snapshot.ts`](apps/api/src/services/isa-pipeline-snapshot.ts); Vitest expects **5** chunked **`isas`** prepares for **450** assignees (**100×4 + 50**).
- **Shipped:** Worker version **`d66543cf-8457-4a9b-ab79-a6725f1294f3`** (see deploy reflection above).

## Reflection (2026-05-04 — ISA pipeline snapshot D1 bind limit hot-fix)

- **Cause:** `computeIsaPipelineSnapshot` used one `isas.fub_user_id IN (?,?,…)` with **every** distinct assignee id — SQLite / D1 **`SQLITE_MAX_VARIABLE_NUMBER`** (~**999**) → **`D1_ERROR: too many SQL variables`** when assignee buckets exceeded the cap.
- **Shipped:** Chunked name lookups (**`ISAS_LOOKUP_CHUNK = 400`**) in [`isa-pipeline-snapshot.ts`](apps/api/src/services/isa-pipeline-snapshot.ts); Vitest regression (**450** assignees ⇒ **2** prepares, binds ≤ **400**) in [`isa-pipeline-snapshot.test.ts`](apps/api/test/isa-pipeline-snapshot.test.ts). **`npm run deploy:api`** → Worker Current Version **`d8bb4509-2d1d-465f-b1ff-48e3ac154804`**.

## Reflection (2026-05-04 — Cloudflare deploy: ISA pipeline snapshot)

- **Git:** **`fecaf5c`**. **`migrate:remote`** — none pending. **`npm run deploy:api`** → Worker **`fub-isa-api`** Current Version **`5f9933c8-be90-418d-b07b-b3d780100f91`** (`fub-isa-api.tpg-cloudflare.workers.dev` + `isa-web.theperry.group/api/*`). **`npm run build:web`** + **`npm run deploy:web`** → Pages **`https://6cf58938.fub-isa-web.pages.dev`** / production **`isa-web.theperry.group`**. **Smoke:** **`GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200** **`{"ok":true}`**; **`GET https://isa-web.theperry.group/api/auth/me`** (no cookie) **401** **`auth_required`**; **`GET https://isa-web.theperry.group/api/stats/isa-pipeline-snapshot`** (no cookie) **401** **`auth_required`** (route live behind **`cookieGuard`**). Production bundle includes **`isa-pipeline-snapshot`** API path string.

## Reflection (2026-05-04 — ISA pipeline snapshot on Dashboard)

- **Shipped:** [`computeIsaPipelineSnapshot`](apps/api/src/services/isa-pipeline-snapshot.ts) + **`GET /api/stats/isa-pipeline-snapshot`** ([`stats.ts`](apps/api/src/routes/stats.ts)); shared types in [`packages/shared/src/types.ts`](packages/shared/src/types.ts). SPA **[`IsaPipelineSnapshot.tsx`](apps/web/src/components/IsaPipelineSnapshot.tsx)** on **[`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx)** after **`IsaCommunicationVolume`** — two session-collapsible subsections (team tag totals + by-assignee table with TOTAL footer); **`api.isaPipelineSnapshot`** in **[`api.ts`](apps/web/src/lib/api.ts)**. Vitest **[`isa-pipeline-snapshot.test.ts`](apps/api/test/isa-pipeline-snapshot.test.ts)** + **[`IsaPipelineSnapshot.test.tsx`](apps/web/src/components/IsaPipelineSnapshot.test.tsx)**.
- **Semantics:** D1 **`leads`** only (not live FUB); **`normalizeIsaTag`** on **`tag_state_json`**; assignee names from **`isas`** when present.
- **Verification:** **`npm run typecheck`**; API Vitest **330**; web Vitest **20** (includes **`IsaPipelineSnapshot`**).

## Reflection (2026-05-04 — FUB export: ISA-tagged leads per assigned agent)

- **Shipped:** [`apps/api/scripts/export-agent-isa-pipeline-counts.mjs`](../apps/api/scripts/export-agent-isa-pipeline-counts.mjs) — paginates `/people?tags=…` for every canonical ISA tag + aliases (same contract as [`backfill-tag-events.mjs`](../apps/api/scripts/backfill-tag-events.mjs)), dedupes people, buckets by **`assignedUserId`**, joins **`GET /users`** for names. CSV: identity columns + **one column per canonical ISA tag** (counts of assigned leads with that tag; multi-tag leads count in multiple columns) + **`total_distinct_isa_leads`**, plus footer row **`TOTAL (sum across agents)`**. Default **`--out`** → repo-root **`isa-agent-pipeline-counts.csv`**; gitignored (PII).
- **Next:** None required — operator re-runs export when needed.

## Reflection (2026-05-04 — Cloudflare deploy: speed-to-lead modal live)

- **Git:** **`cd040a3`**. **`migrate:remote`** — none (no new migration). **`npm run deploy:api`** → Worker **`fub-isa-api`** Current Version **`4db9f25a-ebed-4d3e-8237-6875beb3cdf2`** (`fub-isa-api.tpg-cloudflare.workers.dev` + `isa-web.theperry.group/api/*`). **`npm run build:web`** + **`npm run deploy:web`** → Pages **`https://ad173762.fub-isa-web.pages.dev`** / production **`isa-web.theperry.group`**. **Smoke:** **`GET https://isa-web.theperry.group/healthz`** **200**; **`GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200**; **`GET https://isa-web.theperry.group/api/auth/me`** (no cookie) **401**.

## Reflection (2026-05-04 — Manager speed-to-lead detail modal)

- **Shipped:** [`GET /api/manager/speed-to-lead-detail`](../apps/api/src/routes/manager.ts) — cohort matches overview **`speed_to_lead_seconds_avg`** (Unix **`created_at`** / **`first_call_time`** window), **`rows`** capped at **500** with **`truncated`** + **`app_tz`** echo. SPA **[`ManagerDashboard.tsx`](../apps/web/src/pages/ManagerDashboard.tsx)** — **`i`** icon (KPI-style chrome) opens **`SpeedToLeadDetailModal`** with Created / First call (**`Intl`** in **`app_tz`**) and response **MM:SS** colored green / amber / orange / red by minute bands; **`api.manager.speedToLeadDetail`** in **[`api.ts`](../apps/web/src/lib/api.ts)**. Vitest **[`manager-speed-to-lead-detail.test.ts`](../apps/api/test/manager-speed-to-lead-detail.test.ts)**.
- **Verification:** **`npm run typecheck`**, API Vitest **324**, web Vitest **18**.

## Reflection (2026-05-04 — manager overview/funnel dials vs ISA roster)

- **Root cause:** **`GET /api/manager/overview`** and **`/funnel`** (plus **`/sources`** call breakdowns and **`/hourly`** `calls_fallback`) counted **every** outbound row in **`calls`** with only **`SQL_OUTBOUND_CALL`** + time window. **`/leaderboard`** and **`/channels`** already attributed dials via **`INNER JOIN isas`** on **`json_extract(c.raw_json, '$.userId')`** — so top-line KPIs included outbound calls from non-roster FUB users (e.g. agents outside the curated ISA list).
- **Shipped:** Shared fragment **`SQL_CALLS_FROM_ACTIVE_ISA`** in [`routes/manager.ts`](../apps/api/src/routes/manager.ts); overview + funnel call metrics + talk time; **`transfer_events`** team counts joined to **`isas`** (parity with leaderboard); sources + hourly fallback aligned.
- **Residual:** **`callsCreated` → `incrementHourlyStatsFromOutboundCall`** still increments **`hourly_stats`** for any outbound **`userId`** without an **`isas.active`** check — if **`hourly_stats` rows exist**, **`GET /api/manager/hourly`** team totals can still include non-ISA dials until rollup is gated or backfilled.

## Reflection (2026-05-04 — AUDIT_REPORT_MANAGER_AREA remediation + manager live-readiness)

- **Shipped (audit remediation plan, no plan file edits):** Expanded root **[`.env.example`](../.env.example)** to mirror **`apps/api/src/env.ts`**. **[`DEPLOY.md`](../DEPLOY.md)** — §9a cookieGuard curl smoke, §9b **`AUTH_USERS_JSON` / `AUTH_COOKIE_SECRET`** rotation, §7 **`FOLLOW_UP_BOSS_OWNER_API_KEY`** script-only note, §12 cron semantics fix (three triggers), **§13** manager D1 backfill npm scripts. **`DEFAULT_APP_TZ`** in [`apps/api/src/lib/buckets.ts`](../apps/api/src/lib/buckets.ts) + replaced **`UTC`** fallbacks in pace / heatmap / agent-pace / communication-volume / stats; [`apps/api/src/index.ts`](../apps/api/src/index.ts) production **`cookieGuard`** kill-switch now **`console.error`** per wide-open **`/api/*`** hit with counter. Removed **`GET /api/stats/transfers`** + **`GET /api/stats/isa-outcomes`**; commented **`/api/stats/tags`** + **`/api/ai/*`** as diagnostic / experimental. **`managerTargets`** (`isaDailyTransferGoal`, `teamDailyTransferTarget`) in [`packages/shared/src/dashboard-config.ts`](../packages/shared/src/dashboard-config.ts), Worker **[`settings.ts`](../apps/api/src/services/settings.ts)** + **[`routes/settings.ts`](../apps/api/src/routes/settings.ts)** validation; **[`routes/manager.ts`](../apps/api/src/routes/manager.ts)** uses **`loadSettings().minCallDurationSeconds`** for conversation thresholds + **`DEFAULT_APP_TZ`**; **[`SettingsModal`](../apps/web/src/components/SettingsModal.tsx)** + **[`ManagerDashboard`](../apps/web/src/pages/ManagerDashboard.tsx)** + **[`settings.tsx`](../apps/web/src/lib/settings.tsx)** optimistic merge; SPA **[`api.ts`](../apps/web/src/lib/api.ts)** **401 → `location.assign('/')`** (skips **`/api/auth/me`** + **`/api/auth/login`**). **Webhooks:** all eight handlers **`waitUntil`** pattern + dedup try/catch; **[`deferWebhookWork`](../apps/api/src/webhooks/handlers.ts)**; **[`test/support/waitUntilHarness.ts`](../apps/api/test/support/waitUntilHarness.ts)** + **[`defer-webhook-work.test.ts`](../apps/api/test/defer-webhook-work.test.ts)**; deleted obsolete **`stats-transfers.test.ts`**. **Backfill scripts:** [`apps/api/scripts/backfill-hourly-stats.mjs`](../apps/api/scripts/backfill-hourly-stats.mjs), **`backfill-leads-first-call.mjs`**, **`seed-dashboard-counters.mjs`**, **`infer-appointments-historical.mjs`** + **`scripts/lib/*`**; **`apps/api/package.json`** **`backfill:*` / `seed:*`**. **[`d1.ts`](../apps/api/src/services/d1.ts)** hourly rollup uses **`DEFAULT_APP_TZ`**. ADR **[`decisions.md`](decisions.md) 2026-05-04** (`waitUntil` trade-off + **`callsCreated`** gap).
- **Verification:** **`npm run typecheck`**, **`npm --workspace apps/api run test`** (**322**), **`npm --workspace apps/web run test`** (**18**), **`npm run build:web`** green.
- **D3 side-effect grep (manager-feeding):** **`incrementHourlyStatsFromOutboundCall`** [`handlers.ts`](../apps/api/src/webhooks/handlers.ts); **`incrementHourlyStatsTransfer`** via **`openTransferEvent`** [`d1.ts`](../apps/api/src/services/d1.ts); **`appendLeadAssignment`** **`peopleUpdated`** [`handlers.ts`](../apps/api/src/webhooks/handlers.ts); **`insertIsaOutboundMessage`** [`handlers-comms.ts`](../apps/api/src/webhooks/handlers-comms.ts); **`upsertLeadFromPerson`** sets lead baseline (incl. **`created_at`** semantics per existing migration/ADR).
- **Operator (not run in-agent):** **`deploy:api`** + **`deploy:web`**; smoke §9a; run §13 scripts **`--apply`** in order; set **`TE_BACKFILL_SCHEDULED_ENABLED=true`** in **[`wrangler.toml`](../apps/api/wrangler.toml)** when ready (still **`false`** in repo default).

## Reflection (2026-05-04 — audit remediation deploy + dry-run backfills)

- **Deploy (commit `bd246e7`):** **`migrate:remote`** — none pending. Worker **`fub-isa-api`** Current Version **`df2ebef4-6305-4e81-a130-24adac47607c`** (`fub-isa-api.tpg-cloudflare.workers.dev` + `isa-web.theperry.group/api/*`, schedules `* * * * *` + `0 12 * * *`). Pages **`https://6f04123d.fub-isa-web.pages.dev`** / production **`isa-web.theperry.group`**. **Smoke** — `web /healthz`=**200**, `web /api/auth/me`=**401**, `api /healthz`=**200**, `api /api/auth/me`=**401** (cookieGuard enforcing).
- **Hot-fix in deploy session (separate commit):** [`apps/api/scripts/lib/wrangler-d1.mjs`](../apps/api/scripts/lib/wrangler-d1.mjs) `parseWranglerJsonStdout` — wrangler 3.x banner contaminates stdout; replaced naive `lastIndexOf("[")` with balanced-bracket scan from end (string-aware). Stderr now suppressed (`stdio: ["ignore", "pipe", "ignore"]`). Without this, all backfill scripts fail with `JSON.parse` at deep offsets.
- **Dry-runs (NOT applied):**
  - **`backfill:leads-first-call --days=365`** → **1550** person ids with call activity since 2025-05-04; would `UPDATE leads SET first_call_time = MIN(call.start_time) WHERE first_call_time IS NULL`.
  - **`backfill:hourly-stats --days=90`** → **409** `(hour_bucket, isa_id)` cells from **2930** call rows + **20** transfer rows; conversation threshold = **`minCallDurationSeconds=60`** (from settings).
  - **`seed:dashboard-counters --days=90`** → outbound_calls=**2930**, transfers=**20**, outbound_messages=**466**.
- **Operator-only remaining (D5):** rerun the three above with **`--apply`**; then **`backfill:appointment-attendance --apply`** with **`AUTH_DEV_COOKIE`** in **`apps/api/.dev.vars`**; walk D4 verification matrix on **`/manager`** vs FUB; then flip **`TE_BACKFILL_SCHEDULED_ENABLED=true`** in [`apps/api/wrangler.toml`](../apps/api/wrangler.toml) and redeploy. Repo default stays **`false`**.

## Reflection (2026-05-04 — Janus Chrome extension product spec)

- **Shipped:** [`docs/readme-janus-extension.md`](../docs/readme-janus-extension.md) — codename **Janus** (distinct from Hephaestus): Manifest V3 architecture (content / background / popup), FUB DOM integration notes, compliance rules, data dictionary (sources, stages, dispositions, tags), proposed **`POST /api/janus/session`**, **`disposition`**, **`transfer`**, **`GET /api/janus/isa-config`**, offline queue + auth via **`isa-web.theperry.group`**. Linked from [`docs/README.md`](../docs/README.md) hub table.
- **Not in scope yet:** No extension package or Worker **`/api/janus/*`** routes in-repo; document is the specification for a future BUILD.

## Reflection (2026-05-03 — AUD-014: deploy workflows gated on green CI)

- **Shipped:** **[`.github/workflows/deploy-fub-isa-api.yml`](../.github/workflows/deploy-fub-isa-api.yml)** and **[`.github/workflows/deploy-fub-isa-web.yml`](../.github/workflows/deploy-fub-isa-web.yml)** — trigger on **`workflow_run`** completion of **`CI`** (success + **`push`** to **`main`** only), retain **`workflow_dispatch`**, preserve **`paths:`** semantics via post-checkout **`git diff`**. [`DEPLOY.md`](../DEPLOY.md) §6 / §9 corrected for **`cookieGuard`** on **`/api/*`** when **`AUTH_*`** secrets are set. [**`audit-remediation-plan-2026-05-01-round2.md`**](audit-remediation-plan-2026-05-01-round2.md) AUD-014 marked done; ADR [**`decisions.md`**](decisions.md) **2026-05-03: CI-green gate for Cloudflare deploy workflows**.

## Reflection (2026-05-03 — Cloudflare deploy: manager train live)

- **Git:** **`main`** **`6b9c915`** pushed to **`origin/main`** (manager dashboard + hourly rollup + DEPLOY §8 same-origin).
- **D1:** **`npm run migrate:remote`** applied **`0013_manager_dashboard.sql`** to remote **`fub-isa`**; ledger shows **`0013`** at head.
- **Secrets:** **`wrangler secret list`** confirms **`FOLLOW_UP_BOSS_API_KEY`**, **`FOLLOW_UP_BOSS_X_SYSTEM_KEY`**, **`AUTH_COOKIE_SECRET`**, **`AUTH_USERS_JSON`** (plus legacy **`FOLLOW_UP_BOSS_WEBHOOK_SECRET`** — unused by Worker verify path per `.cursorrules`).
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`007cd2cc-1e47-4246-88b7-3eaa0a8469b4`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → preview **`https://aa171641.fub-isa-web.pages.dev`**; production **`https://isa-web.theperry.group`** unchanged.
- **Docs:** [`DEPLOY.md`](../DEPLOY.md) §8 rewritten for empty **`VITE_API_BASE_URL`**, Worker **`[[routes]]`**, and **`_redirects`** proxy on **`*.pages.dev`**.
- **Smoke:** **`GET /healthz`** workers.dev → **200**; **`GET https://isa-web.theperry.group/api/auth/me`** → **401** **`{"error":"auth_required"}`**; **`/`** and **`/manager`** → **200**.
- **Webhooks:** Worker **`workers.dev`** URL unchanged — **`register:webhooks`** not re-run.

## Reflection (2026-05-03 — audit remediation AUD-017 / AUD-019)

- **Shipped:** [`README.md`](../README.md) — documents that root **`npm test`** is **`apps/api`** Vitest only; Contributing quick path includes **`npm --workspace apps/web run test`** when touching the SPA. [`tests/test_people_shapes.py`](../tests/test_people_shapes.py) — **`test_list_people_calls_get_with_people_segment`** (AUD-019 parity guard; docstring in [`people.py`](../follow_up_boss/people.py) already referenced official List People docs). AUD-018 (`mcp_server` uvloop message) already uses **`logger.warning`** — no code change.

## Reflection (2026-05-03 — ISA Manager View `/manager`)

- **Shipped:** Migration [`0013_manager_dashboard.sql`](../apps/api/migrations/0013_manager_dashboard.sql); webhook side-effects ([`handlers.ts`](../apps/api/src/webhooks/handlers.ts), [`handlers-outcomes.ts`](../apps/api/src/webhooks/handlers-outcomes.ts), [`handlers-comms.ts`](../apps/api/src/webhooks/handlers-comms.ts)); [`routes/manager.ts`](../apps/api/src/routes/manager.ts) (`/api/manager/*` + infer); SPA [`App.tsx`](../apps/web/src/App.tsx) + [`AppShellNav.tsx`](../apps/web/src/components/AppShellNav.tsx) + [`ManagerDashboard.tsx`](../apps/web/src/pages/ManagerDashboard.tsx); [`api.manager`](../apps/web/src/lib/api.ts); Pages [`_redirects`](../apps/web/public/_redirects) catch-all **`/* /index.html 200`**.
- **Follow-up shipped (same rollout):** [`d1.ts`](../apps/api/src/services/d1.ts) **`incrementHourlyStatsFromOutboundCall`** / **`incrementHourlyStatsTransfer`** — `callsCreated` outbound path + **`openTransferEvent`** (when `isa_user_id` present) upsert **`hourly_stats`** using [`bucketKey`](../apps/api/src/lib/buckets.ts) + **`APP_TZ`** (try/catch so webhooks stay 200). Lead upserts set **`leads.created_at`** on first insert via **`COALESCE(leads.created_at, excluded.created_at)`** for manager speed-to-lead.
- **Operator:** Run **`npm run migrate:remote`** then **`deploy:api`** / **`deploy:web`** when releasing; **`dashboard_counters`** remains schema-only until a writer exists.

## Reflection (2026-05-02 — Hephaestus docs-as-code knowledge transfer)

- **Shipped:** [`docs/README.md`](../docs/README.md) hub + [`architecture.md`](../docs/architecture.md), [`runbooks.md`](../docs/runbooks.md), [`roadmap.md`](../docs/roadmap.md), [`glossary-onboarding.md`](../docs/glossary-onboarding.md); [`docs/adr/README.md`](../docs/adr/README.md) and **ADR 0001–0005**; root [`CONTRIBUTING.md`](../CONTRIBUTING.md). Root [`README.md`](../README.md) — documentation index table, **Key contacts** placeholders (`<!-- TODO: VERIFY -->`), SDK features bullet aligned to sync **`requests`** default. [`DEPLOY.md`](../DEPLOY.md) prerequisites + [`package.json`](../package.json) **`engines.node: ">=24"`** aligned with CI Node **24** / npm **11**.
- **ADR:** [`memory-bank/decisions.md`](decisions.md) **2026-05-02: Docs-as-code onboarding hub**.
- **Next:** Replace README contact placeholders with real owners; optional quarterly doc walk per [`docs/README.md`](../docs/README.md) maintenance pact.

## Reflection (2026-05-02 PM — CI: end-to-end auto-deploy on push to `main`)

- **Goal achieved:** push to `main` now drives **typecheck + Vitest API + Vitest web + pytest** on Linux x64 / Node 24 / npm 11 / Python 3.11, then **deploys both** the **`fub-isa-api`** Worker and the **`fub-isa-web`** Pages site to Cloudflare without operator intervention. Three runs all green:
  - **CI** [25267624628](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624628)
  - **Deploy fub-isa-api** [25267624614](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624614) → Worker Current Version ID **`2435c1cf-e5d3-4619-b2ba-925b825ae7fe`** (Uploaded 2.27 sec, Deployed triggers 0.71 sec).
  - **Deploy fub-isa-web** [25267624622](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624622) → Pages preview **`https://d305f945.fub-isa-web.pages.dev`** (`Uploaded 0 files (4 already uploaded)`, `_redirects` uploaded), production custom domain **`isa-web.theperry.group`** unchanged + serving the new bundle.
- **Pytest fix:** [tests/test_corrected_apis.py](tests/test_corrected_apis.py) and [tests/test_people_unclaimed.py](tests/test_people_unclaimed.py) were the only two live-FUB-API test files lacking **`pytestmark = pytest.mark.integration`**, so the `pyproject.toml` default **`-m not integration and not slow`** didn't deselect them and CI saw `1 failed, 3 errors`. Added the marker to both. Local **`pytest -q --no-cov`**: **182 passed, 165 deselected, zero failures**. CI confirmed identical result.
- **New Pages auto-deploy workflow:** [.github/workflows/deploy-fub-isa-web.yml](.github/workflows/deploy-fub-isa-web.yml) — mirrors the Worker workflow structure (Node 24 / npm 11 / **`actions/checkout@v5`** / **`actions/setup-node@v5`**, friendly fork-safe **`Require Cloudflare API token`** guard, concurrency group **`deploy-fub-isa-web`**). Path filter: **`apps/web/**`** / **`packages/**`** / **`package-lock.json`** / its own file. Steps: checkout → setup-node → `npm ci` → `npm run typecheck` → `npm --workspace apps/web run test` → `npm run build:web` → token guard → `npm run deploy:web` (which is `wrangler pages deploy dist --project-name fub-isa-web --branch=main --commit-dirty=true`). Forwards both **`CLOUDFLARE_API_TOKEN`** and **`CLOUDFLARE_ACCOUNT_ID`** env to wrangler.
- **Worker workflow tweak:** [.github/workflows/deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml) **`Deploy Worker (Cloudflare)`** step now also forwards **`CLOUDFLARE_ACCOUNT_ID`** env (defensive — wrangler will pick the token's bound account if absent, but explicit is clearer for future multi-account scenarios).
- **Repo secrets on `johnbarry-tpg/follow-up-boss`:** **`CLOUDFLARE_API_TOKEN`** + **`CLOUDFLARE_ACCOUNT_ID`** (`2b2afe6fab9768426c7b7c2b97a02d94`). Set via `gh secret set ... ` reading from stdin so the token literal never appeared in GH Actions logs.
- **Token rotation pending:** the original token was pasted in chat and must be rolled in the Cloudflare dashboard (Account → API Tokens → roll). After rotation, re-run `gh secret set CLOUDFLARE_API_TOKEN --repo johnbarry-tpg/follow-up-boss` with the new value (via stdin) and re-trigger one workflow to confirm. Tracked in plan TODO `rotate-token`.
- **Smoke:** `GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz` → **200**; `GET https://isa-web.theperry.group/` → **200**; `GET https://isa-web.theperry.group/api/auth/me` (no cookie) → **401** **`auth_required`** (cookieGuard alive).
- **Out of scope (intentional):** auto-running `wrangler d1 migrations apply --remote` from CI (still operator-run via `npm run migrate:remote`); cosmetic stderr line in API Vitest (`settings: failed to parse value_json for key=minCallDurationSeconds` from a `console.warn` in a fixture, not a failure). Add separate ADRs if either should change.
- **Commits:** **`4dba25e`** (test markers + new Pages workflow + Worker workflow tweak).

## Reflection (2026-05-02 PM — CI: deploy npm-ci + Node 20 warning fixes)

- **Symptom:** **`Deploy fub-isa-api`** GH Action red — `Install dependencies` step failed `npm ci` with **`Missing: @emnapi/runtime@1.10.0 from lock file`**, plus a Node 20 deprecation warning naming **`actions/checkout@v4`** + **`actions/setup-node@v4`**.
- **Root cause:** Lockfile referenced **`@emnapi/runtime@1.10.0`** as a transitive of **`@rolldown/binding-wasm32-wasi`** (and as a peer of **`@napi-rs/wasm-runtime`**) but lacked a top-level **`node_modules/@emnapi/runtime`** entry. macOS arm64 hosts skip those Linux/wasm bindings, so npm 11 silently accepted the lockfile locally; Linux x64 runners hit the missing entry. Local regen on darwin/npm 11 stripped the cross-platform Rolldown binaries (host-only resolver), so neither in-place fix worked from the dev box.
- **Fix:** [`package-lock.json`](package-lock.json) — surgical injection of the **`node_modules/@emnapi/runtime`** entry exactly as npm would generate it (verified via clean local regen + **`npm ci --dry-run`** which now reports "added 2 packages" instead of erroring); preserves all platform-specific Rolldown bindings. [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) + [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — bumped **`actions/checkout`** v4→v5, **`actions/setup-node`** v4→v5 (both ship native Node 24), **`actions/setup-python`** v5→v6 (also Node 24); bumped **`node-version`** "22"→"24" in both Node jobs to match the lockfile generator's npm 11; dropped the now-redundant **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24`** opt-in env block.
- **Verification (CI run [25267149834](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267149834)):** Linux x64 / Node v24.14.1 / npm 11.11.0 — **`Install dependencies`** ✅, **`Typecheck`** ✅, **`Test API (Vitest)`** ✅, **`Test web (Vitest)`** ✅, **`Setup Python 3.11`** ✅, **`Install Python dev extras`** ✅. Annotations contain **zero** Node 20 warnings.
- **Residual (out-of-scope):** **`Pytest`** step still red because the SDK live-API tests need **`FOLLOW_UP_BOSS_API_KEY`** / **`X_SYSTEM`** / **`X_SYSTEM_KEY`** secrets that aren't wired into Actions. This blocks the actual **`Deploy Worker (Cloudflare)`** step; track separately if remote auto-deploy on push is desired (alternatives: gate pytest behind those secrets, mark the live tests as `requires_api_key` and skip in CI, or run pytest in a separate workflow). Manual **`npm run deploy:api`** / **`npm run deploy:web`** from a developer machine is unaffected.
- **Commits:** **`f12f2a7`** (workflow bumps) → **`f0bb4f5`** (lockfile entry) → **`5dcf8a3`** (setup-python v6).

## Reflection (2026-05-02 PM — Cloudflare deploy: condition rewrite live)

- **Git:** **`main`** **`548c6b2`** already on **`origin/main`** ("Hephaestus: complete rewrite of performance condition assignment logic"); working tree clean at deploy time.
- **D1:** **`npm run migrate:remote`** — **No migrations to apply!**
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`c091ad8a-e2e4-4d69-a5c9-8a96f9bf3e9b`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** (zone **`theperry.group`**); cron **`* * * * *`** + **`0 12 * * *`**.
- **Pages:** **`npm run build:web`** (bundle **`assets/index-DS3zwfmM.js`** 318.40 KiB / gzip **97.08 KiB**, **`TransferPaceChart-BKuv3SFd.js`** 425.39 KiB / gzip **116.15 KiB**) + **`npm run deploy:web`** → preview alias **`https://965b0eca.fub-isa-web.pages.dev`**; production custom domain **`https://isa-web.theperry.group`** unchanged.
- **Pre-flight:** **`npm run typecheck`** clean; prior session ran **`npm --workspace apps/api run test`** (**318** green) and **`npm --workspace apps/web run test`** (**18** green) on the same source tree.
- **Smoke:** **`GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** → **200** **`{"ok":true}`**; **`GET https://isa-web.theperry.group/api/auth/me`** (no cookie) → **401** **`{"error":"auth_required"}`** (cookieGuard alive); **`GET https://isa-web.theperry.group/api/stats/health/full`** (no cookie) → **401** (gate alive on protected routes); **`GET https://isa-web.theperry.group/`** **200** **496 B** HTML loading the new **`index-DS3zwfmM.js`**; **`GET https://fub-isa-web.pages.dev/`** **200** fallback.
- **Webhooks:** **`register:webhooks`** not re-run (Worker URL unchanged).
- **Operator-visible result:** badge tree **`condition_assignment_full_rewrite_d593d99a`** is now live — Non-Existence is gated to **insufficient data (n=1)** + **collapsed (`thisWeek ≤ floor + 5%·range`)**; one-bad-week stays in **Danger**; Affluence keeps reporting + appends **`⚠`** when 3-vs-3 trend disagrees; Power needs **`n ≥ 8`** with last 4 finite medians in the top-15% band and a flat 3-vs-3 trend.

## Reflection (2026-05-02 PM — BUILD, condition assignment full rewrite)

- **Shipped:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — `assignPerformanceCondition` rewritten end-to-end per operator audit (`condition_assignment_full_rewrite_d593d99a` plan). New enum value **`non_existence_new`** (distinct from `non_existence`); single-source `range = scaleCeiling − scaleFloor`; hybrid range / `computeHybridBadgeSlopeRange` / `sustainedHighRun` / `POWER_STREAK_BUCKETS_DAILY` / `granularity` / `chartDomainFloor`/`chartDomainCeiling` / `teamTotalsForTrend` / `projectionBuckets` parameters and helpers **removed**. Explicit gates in this order: No Data → Non-Existence (New) → zero-range Emergency → Collapsed Non-Existence (`thisWeek ≤ floor + 5%·range`) → slope band (Danger/Emergency/Normal/Affluence, no steep-NE path). Power = `n ≥ 8` + last 4 in top-15% + `|3-vs-3 trendDelta| < 5%`; Power Change only when *also* Power-eligible. Result adds `reason: string` and `trendConfirms: boolean | null` (with `⚠` suffix on contradiction). [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) caller updated (drops `chartDomain*` + `granularity`); CSS map adds `non_existence_new`; render guard at L246 uses the new condition value. Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts) replaced with the 12 Step 4 scenarios + Power Change power-eligibility coverage. [`validation.ts`](apps/api/src/services/validation.ts) `pace_chart` caveat rewritten to match the new spec. ADR [decisions.md](memory-bank/decisions.md) **2026-05-02 (PM)** supersedes badge tree v2.
- **Root cause for over-firing Non-Existence:** window-derived `dataSpan` collapsed to ~1 on stable teams (e.g. 4–5 transfers/day), so `histMinData + 0.05·dataSpan ≈ 4.05` caught the legitimate low-side day at 4. Single-source `range = scaleCeiling − scaleFloor` (recent-history universe from `computePerformanceScale`) gives a stable, generous denominator. Removing the steep-slope `≤ −0.15 → non_existence` path means a one-bad-week stays in **Danger**, not Non-Existence.
- **Behavior changes operators will see:** Power can now fire after 4 calendar weeks of top-band (was 28 days); flagged as a follow-up if it reads too eagerly. Affluence no longer downgrades to Normal when grouped Δ% is negative — operators see Affluence + the new `⚠` glyph when 3-vs-3 trend disagrees. Hourly windows can now produce Power.
- **Verification:** queued — operator runs **`npm run typecheck`**, **`npm --workspace apps/api run test`**, **`npm --workspace apps/web run test`** before deploy.
- **Deploy:** **`deploy:web`** (shared package ships with web bundle) + **`deploy:api`** (audit caveats in `validation.ts` ship with Worker).

## Reflection (2026-05-02 — Cloudflare deploy: Worker + Pages, pace badge train live)

- **Git:** workspace **`419cbe3`** at deploy time (Pages **`--commit-dirty=true`** if tree dirty).
- **D1:** **`npm run migrate:remote`** — **No migrations to apply**.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`773056b5-c437-4c13-8228-a40b78c221c5`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**.
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://9f4b05fc.fub-isa-web.pages.dev`**; production custom domain **`https://isa-web.theperry.group`** unchanged.
- **Pre-flight:** **`npm run typecheck`**; **`npm run test`** (**apps/api** **309**); **`npm --workspace apps/web run test`** **18**.
- **Smoke:** **`GET /healthz`** **200**; **`/`** **`isa-web.theperry.group`** **200**; **`GET /api/auth/me`** same-origin **401**.
- **Webhooks:** **`register:webhooks`** not re-run (Worker URL unchanged).

## Reflection (2026-05-02 — BUILD, pace badge decision tree v2)

- **Shipped:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — hybrid **`computeHybridBadgeSlopeRange`** denominator; strict **`relativeSlopeToCondition`** bands (inclusive **≤ −0.15 / ≤ −0.10**); **Non-Existence (Collapsed)** floor rule; Affluence downgrade when grouped **`deltaPct < −2`**; **Power** = **28** consecutive daily buckets ≥ **0.85 × histRef** (**`hour`** disables Power); **`sustainedHighRun`**. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) passes **`granularity`**. Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). ADR [decisions.md](memory-bank/decisions.md) **2026-05-02**; [`validation.ts`](apps/api/src/services/validation.ts) **`pace_chart`** caveat.
- **Verification:** **`npm run typecheck`**; **`npm run test`** (**apps/api** **309**); **`npm --workspace apps/web run test`** **18**.

## Reflection (2026-05-03 — BUILD, pace chart scale + badge spec)

- **Shipped:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — **`divisionLabel`** **`events/day`**; **`alignPaceChartYDomain`**; **`assignPerformanceCondition`** **`histMax`** = **`max(scaleCeiling, chartDomainCeiling)`** for Power sustained-high. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) — **`YAxis`** **`ticks`** + reconciled **`yMax`** after clamps. ADR [decisions.md](memory-bank/decisions.md) **2026-05-03**; [`validation.ts`](apps/api/src/services/validation.ts) **`pace_chart`** caveats.
- **Verification:** **`npm run typecheck`**; **`npm run test`** (**apps/api** **306**); **`npm --workspace apps/web run test`** **18**.

## Reflection (2026-05-02 — Cloudflare deploy: Hephaestus ISA dashboard live)

- **Git:** **`main`** **`94bbb65`** pushed **`origin/main`** (chart fidelity + DV audit + receiving-agent % parity + tests + memory bank).
- **D1:** **`npm run migrate:remote`** — **No migrations to apply** (remote already through **0012**).
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** Current Version ID **`f9a0fc96-0564-4b05-8763-8e1c9c9fc65e`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`** (zone **`theperry.group`**).
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://3da82871.fub-isa-web.pages.dev`**; production custom domain **`https://isa-web.theperry.group`** unchanged.
- **Pre-flight:** **`npm install`**; **`npm run typecheck`**; **`npm run test`** (**apps/api** **303**); **`npm --workspace apps/web run test`** **18**.
- **Smoke:** **`GET /healthz`** **200**; **`/`** on **`isa-web.theperry.group`** and **`3da82871.fub-isa-web.pages.dev`** **200**; **`GET https://isa-web.theperry.group/api/auth/me`** **401** (Worker reached on same-origin **`/api/*`**).
- **Webhooks:** **`register:webhooks`** not re-run (Workers webhook URL unchanged).

## Reflection (2026-05-02 — REFLECT, Hephaestus visualization + math integrity program)

- **Closed:** Dashboard viz audit **DV-001–DV-012**; chart fidelity items **CV-PACE-001/002/003**, **CV-HM-001/002**, **CV-LB-001**, **CV-TT-001**; math integrity **MATH-001** / **MATH-004** (receiving leaderboard % parity + [`validation.ts`](apps/api/src/services/validation.ts) `chartDomain*` / agent caveat). Plan files were **not** edited per workflow.
- **Verification:** **`npm run typecheck`**; **`npm --workspace apps/web run test`** **18**; **`npm run test`** (**apps/api** **303**); **`python3 -m pytest -q --no-cov`** **186**.
- **Production:** Worker + Pages deployed **2026-05-02** — see § **Cloudflare deploy: Hephaestus ISA dashboard live** above. Optional manual chart spot-checks / axe / visual regression remain **out of repo**.
- **Residual (accepted):** Line-chart pace **Y** may stay above zero without threshold bands (documented policy); grouped-trend anchor indices use **rounded** bucket positions (**MATH-003** deferred without repro); gauge arc still saturates above cap while numbers + **Above cap** carry truth (**CV-GAUGE-001**).
- **Traceability:** ADRs [decisions.md](memory-bank/decisions.md) **2026-05-02**; Done [progress.md](memory-bank/progress.md); logs [sessions.md](memory-bank/sessions.md).

## Reflection (2026-05-02 — BUILD, math / statistical chart integrity)

- **Shipped:** [`AgentReceiveLeaderboard.tsx`](apps/web/src/components/AgentReceiveLeaderboard.tsx) — **Share** / **Acceptance** **`pctDisplay`** + **`pctExactTitle`** (parity with ISA [`Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx)); [`validation.ts`](apps/api/src/services/validation.ts) pace caveat **`chartDomainFloor`/`chartDomainCeiling`** + agent leaderboard caveat; Vitest [`AgentReceiveLeaderboard.test.tsx`](apps/web/src/components/AgentReceiveLeaderboard.test.tsx).
- **Verification:** **`npm run typecheck`**; **`npm --workspace apps/web run test`** **18**; **`npm run test`** (**apps/api** **303**); **`python3 -m pytest -q --no-cov`** **186** passed.
- **Memory:** ADR [decisions.md](memory-bank/decisions.md); [progress.md](memory-bank/progress.md); [sessions.md](memory-bank/sessions.md).
- **Deploy:** **`deploy:web`** when shipping SPA.

## Reflection (2026-05-02 — BUILD, chart fidelity audit Phase 0–3)

- **Shipped:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — **`chartDomainFloor`/`chartDomainCeiling`** for relative slope; **`computeGroupedSixBucketTrend`** sparse-safe halves (≥2 finite per side, no null-as-zero); [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) passes rendered **`yMin`/`yMax`**, **linear** Line/Area, shared-tooltip sort + note; [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) **24h color-scale** copy + **Σ 8–20** column; [`Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx) **% of target** one decimal + **`title`** precision.
- **Verification:** **`npm run typecheck`**; **`npm --workspace apps/web run test`** **16**; **`npm run test`** (**apps/api** **303**); **`python3 -m pytest -q --no-cov`** **186** passed.
- **Memory:** ADR [decisions.md](memory-bank/decisions.md) **2026-05-02** chart fidelity; [progress.md](memory-bank/progress.md).
- **Deploy:** Operator **`deploy:web`** when shipping SPA (shared package ships with web bundle).

## Reflection (2026-05-02 — BUILD, dashboard data visualization audit DV-001–DV-012)

- **Shipped:** Removed unused **`TransferChart.tsx`**; **`Dashboard`** section **Transfer & handoff performance funnel** + subtitle; **`TransferPaceChart`** — optional **Show legend** / **Shared bucket tooltip** (defaults off), ISA smoothed lines use **`colorForIsa`** + [`paceChartLineStyle`](apps/web/src/lib/paceChartLineStyle.ts) dash/opacity when grouped trend declining (`deltaPct < -2`), footnote on categorical X-axis; **`TransferHandoffFunnel`** bar width **`max(4px, cohort%)`**, tooltip cohort share line, warnings button **SVG** + **`aria-label`**: `Open funnel warnings (N)`; **`IsaCommunicationVolume`** **Above cap** line when value > max; **`HourlyHeatmap`** slate→sky intensity + **0** in cells; **`TrendSparkline`** **`sr-only`** numeric blurb.
- **Verification:** **`npm run typecheck`**; **`npm --workspace apps/web run test`** **16**; **`npm run test`** (**apps/api** **301**); **`pytest -q --no-cov`** green.
- **Memory:** [decisions.md](memory-bank/decisions.md) ADR **2026-05-02**; [progress.md](memory-bank/progress.md) Done bullet.
- **Deploy:** **`deploy:web`** only (no Worker / D1). Operator manual 10-scenario spot-check optional per audit plan.

## Reflection (2026-05-02 — REFLECT, dashboard data visualization audit closeout)

- **Completeness:** Plan waves **A–D** delivered; **DV-001–DV-012** resolved as coded (dead chart removal, funnel copy + SVG warnings + proportional bars with **4px** visibility floor + cohort-share tooltip, pace legend/tooltip toggles + **`colorForIsa`** smoothed strokes + decline dash/opacity + categorical-axis footnote, comm gauges **Above cap**, heatmap slate→sky + explicit **0**, sparkline **`sr-only`** summary). **`apps/web` Vitest 16**; **`npm run typecheck`**; **`apps/api` Vitest 301**; **`pytest`** green (re-verified **2026-05-02**).
- **Plan deltas:** **DV-003** hybrid “chip-aware filter” not added as separate UI — **`GET /api/stats/pace`** already respects **`isaIds`**; **legend off by default** addresses overload when many ISAs are unfiltered.
- **Deferred / operator:** **`deploy:web`** when shipping SPA; audit **10 manual chart scenarios**, axe/Lighthouse, visual regression — **not** automated here.
- **Risks / watch:** **`TransferPaceChart`** still has no dedicated component test (integration risk is low given typecheck + smoke); shared tooltip sorts by smoothed with missing → **-1** (appears at bottom — acceptable).
- **Artifacts:** ADR [decisions.md](memory-bank/decisions.md) **2026-05-02**; session [sessions.md](memory-bank/sessions.md).

## Reflection (2026-05-01 — Cloudflare deploy: API + Pages)

- **D1:** **`migrate:remote`** — no pending migrations; **`d1_migrations`** lists **`0001`**…**`0012_isa_outbound_messages.sql`** applied on **`fub-isa`**.
- **Worker:** **`npm run deploy:api`** → **`fub-isa-api`** version **`5f21afc4-281a-4196-9e94-26514f9a9069`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, route **`isa-web.theperry.group/api/*`**).
- **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://cd647961.fub-isa-web.pages.dev`** (production custom domain **`https://isa-web.theperry.group`** unchanged).
- **Smoke:** **`GET /healthz`** Workers URL **200**; **`/`** on **`isa-web.theperry.group`** and **`*.pages.dev`** **200**. **`register:webhooks`** not re-run (Workers webhook URL unchanged).

## Reflection (2026-05-01 — pace chart zero as zero, daily only)

- **Shipped:** [`computeIsaPace`](apps/api/src/services/pace.ts) splits **math** (`count===0 -> null`, drives OLS `trend` + team median/P25/P75) vs **display** (`raw` / `smoothed`). **Daily** per-ISA lines plot **0** on empty buckets; **hourly** keeps gaps on zeros. [`stats.ts`](apps/api/src/routes/stats.ts) `/pace` docstring; [`validation.ts`](apps/api/src/services/validation.ts) + [validation-report.md](memory-bank/validation-report.md) `pace_chart` + conflict log; Vitest in [`stats-pace-metric.test.ts`](apps/api/test/stats-pace-metric.test.ts). ADR [decisions.md](memory-bank/decisions.md).
- **Deploy:** **`deploy:api`** only (no D1, no Pages). Operator: run **`npm run deploy:api`** from repo root when ready.

## Reflection (2026-05-01 — ISA Communication Volume live clock)

- **Fix:** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) — **“Last updated: Ns ago”** uses **`now`** state (updated every 1s via `setInterval`) and **`secsAgo` from `now - lastOkAt`**, replacing **`tick` + `void tick`** (dead render read).

## Reflection (2026-05-01 — REFLECT, ISA Communication Volume follow-ups)

- **Current UX:** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) — collapse is **user-controlled** (header toggle); **`sessionStorage`** key **`hephaestus_comm_volume_collapsed`** means **each new browser tab/session opens expanded** unless the user collapses in that tab — not “collapsed all the time.” When collapsed, **errors**, **Day/Week team totals**, loading text, and **expand hints** still render (~386–414) so the block does not look empty.
- **Tests:** `apps/web` Vitest **11** ([`IsaCommunicationVolume.test.tsx`](apps/web/src/components/IsaCommunicationVolume.test.tsx) + existing funnel tests).
- **Production drift:** If **`isa-web`** predates this SPA commit, run **`deploy:web`** so operators see the collapsed-band behavior.
- **Optional (not implemented):** Cross-session collapse preference via **`localStorage`** + **new key** (e.g. **`hephaestus_comm_volume_collapsed_v2`**, **`removeItem` when expanded**) avoids legacy **`localStorage`** **`=1`** trapping users collapsed forever.
- **Still deferred:** Historical email/SMS backfill — [`progress.md`](memory-bank/progress.md) Deferred.

## Reflection (2026-05-01 — ISA Communication Volume collapsed UX)

- **Problem:** Gauges and errors lived only inside **`!collapsed`**, so a persisted collapsed header looked like a missing feature; API errors were invisible when collapsed.
- **Fix:** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) — when **collapsed**, show **rose error banner** if fetch failed; **Day/Week team totals** line + “Click to expand for per-ISA gauges” when data OK; **loading** line + hint **“Click the header…”** when no data or error. Collapse preference moved from **`localStorage`** to **`sessionStorage`** (**`hephaestus_comm_volume_collapsed`**) so each browser session starts **expanded**.
- **Tests:** [`IsaCommunicationVolume.test.tsx`](apps/web/src/components/IsaCommunicationVolume.test.tsx) — expanded gauge labels; collapsed totals + collapsed error (`apps/web` Vitest **11**, was **8**).

## Reflection (2026-05-01 — REFLECT, ISA Communication Volume)

- **Complete:** Feature shipped end-to-end — D1 **`isa_outbound_messages`**, webhook ingest ([`handlers-comms.ts`](apps/api/src/webhooks/handlers-comms.ts)), **`GET /api/stats/communication-volume`**, shared **`communicationTargets`** + Settings modal, [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) on the dashboard, Vitest coverage ([`communication-volume.test.ts`](apps/api/test/communication-volume.test.ts)). Production rollout logged in the section below (**Worker `a87a5fb6-…`**, webhooks **260/261**, Pages **`4dfa1641…`**).
- **Behaves as designed:** Email and SMS counts accumulate from **webhook go-live** forward; **calls** still come from the existing **`calls`** table + **`raw_json.userId`**. **`PRIMARY KEY (channel, fub_resource_id)`** makes ingest idempotent. Single-chip vs multi-chip rank semantics (full roster vs filtered) are intentional.
- **Risks / watch:** Outbound **email** detection is **heuristic** (`type` string markers in [`handlers-comms.ts`](apps/api/src/webhooks/handlers-comms.ts)); production may need **`OUTBOUND_EMAIL_MARKERS`** expanded if FUB uses unexpected labels. **`GET /events/{id}`** must stay aligned with **`emailsCreated`** resource IDs.
- **Not built (explicit gap):** **Historical backfill** for email/SMS — possible via FUB **`GET /events`** pagination (email) and likely **per-person** **`GET /textMessages`** for SMS (no Worker `FubClient` list helpers today); belongs in a **one-off script** with rate limiting, not in-request Worker paths. Python SDK already has [`Events.list_events`](follow_up_boss/events.py) / [`TextMessages.list_text_messages`](follow_up_boss/text_messages.py) as reference.
- **Operator hygiene:** Wrangler **3.114** warns to upgrade to **4.x** — non-blocking; plan a devDependency bump when convenient. Optional smoke: compare dashboard communication totals to FUB for one ISA after sufficient live webhook volume.

## Reflection (2026-05-01 — ISA Communication Volume, production deploy)

- **Remote D1:** **`migrate:remote`** applied **`0012_isa_outbound_messages.sql`** (Wrangler **3.114.17**).
- **Worker:** **`deploy:api`** → **`fub-isa-api`** version **`a87a5fb6-fe02-4269-a226-8f5cbd2752f5`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`).
- **Webhooks:** **`register:webhooks`** with **`WORKER_URL=https://fub-isa-api.tpg-cloudflare.workers.dev`** — **`emailsCreated`** **id=260**, **`textMessagesCreated`** **id=261** (other eight events unchanged).
- **Pages:** **`deploy:web`** → **`https://4dfa1641.fub-isa-web.pages.dev`** / production custom domain **`https://isa-web.theperry.group`** (same Pages project **`fub-isa-web`**).

## Reflection (2026-05-01 — ISA Communication Volume)

- **Shipped:** D1 **`0012_isa_outbound_messages`** + webhooks **`emailsCreated`** / **`textMessagesCreated`** ([`handlers-comms.ts`](apps/api/src/webhooks/handlers-comms.ts)); **`GET /api/stats/communication-volume`** ([`communication-volume.ts`](apps/api/src/services/communication-volume.ts)); settings **`communicationTargets`** + modal fields; SPA [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) between KPIs and pace (collapse, 45s/5m visibility polling, day/week anchored on **`range.toIso`**). Single ISA chip fetches **full** roster for rank badges; multi-chip ranks within selection.
- **Verification:** `npm run typecheck`; `apps/api` Vitest **299** (+`test/communication-volume.test.ts`); `apps/web` Vitest **8**; `python3 -m pytest --no-cov` **186** passed.
- **Deploy:** operator **`migrate:remote`** + **`deploy:api`** + **`register:webhooks`** (new events) + **`deploy:web`**. Email/SMS counts are forward-looking from webhook go-live.

## Reflection (round-2 rollout complete — AUD-012..019 + AUD-008)

- **Commits:** `44d5da2` (SDK pytest/MCP/people) → `c60109a` (README) → `680b70f` (CI Python matrix) → `f5957ff` (api Vitest 4) → `a21466e` (web plugin-react 5 + Vitest logLevel) → `ac675e2` (deploy inline gate) → closeout docs.
- **Deploys:** Worker **`3d70ebf6-db7d-4344-9553-ac820993ee95`** (`deploy:api` after Vitest bump); Pages **`8bbc7db4`** (`deploy:web` after plugin-react); **`/healthz`** **200**; **`isa-web.theperry.group/`** **200**.
- **Ledger:** [audit-2026-05-01-round2.md](audit-2026-05-01-round2.md) § **Closeout (post-rollout)**.
- **Note:** AUD-016 uses early `warnings.filterwarnings` in `tests/conftest.py` because urllib3 fires at import time before pytest’s ini filters apply.

## Reflection (2026-05-01 — full codebase debug sweep **round 2**)

- **Ledger:** [audit-2026-05-01-round2.md](audit-2026-05-01-round2.md) — **8** new findings (**AUD-012**–**AUD-019**): **P0=0**, **P1=0**, **P2=1**, **P3=7**. **AUD-008** was carryover at sweep time — **closed** in the rollout above.
- **Baseline:** Vitest **294** (`apps/api`) + **8** (`apps/web`); **`npm run typecheck`** green; **`pytest`** **186** passed (`--no-cov` run); web stderr still shows **`esbuild`/`oxc`** deprecation (**AUD-008**).
- **Regression pass (round-1 edits):** QA summary **`active = 1`** joins, **`messageFromUnknown`** wiring, Python **`verify_fub_webhook_signature`** vs Worker **`verify.ts`**, MCP ImportError **`logging`** — **no regressions** flagged.
- **Densest new themes:** CI/deploy ergonomics (**AUD-013**, **AUD-014**), Vitest major skew (**AUD-012**), toolchain drift vs majors (**AUD-015** + **AUD-008**), README **`npm test`** gap (**AUD-017**), MCP **`print`** straggler (**AUD-018**).
- **Remediation plan:** [audit-remediation-plan-2026-05-01-round2.md](audit-remediation-plan-2026-05-01-round2.md).

## Reflection (2026-05-01 — phased AUD-001–011 rollout complete)

- **Sequence:** **A** `a7d7cd1` (memory-bank ledger) → **B** `7fbf0b0` Worker **`b3bff3ac-691e-476b-b5e3-5f1d27cd75cf`** (AUD-004 qa-summary **`active = 1`**) → **C** `6659ad8` Worker **`8826c58a-f0c0-4efc-9963-d9c3a272d6ce`** (AUD-005 **`messageFromUnknown`**, AUD-010 funnel JSDoc) → **D** `71a897c` Pages **`5acd13b9`** (AUD-007 **`VITE_FUB_APP_BASE`**) → **E** `fa2ac5a` SDK (AUD-002/003/006/011, no PyPI) → **F** `edb05b2` CI + README (AUD-001/009) → **G** closeout commit.
- **Smoke:** **`fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200**; `/api/*` on custom domain **401** without auth cookie (expected).
- **Ledger:** [audit-2026-05-01.md](audit-2026-05-01.md) § **Closeout (post-rollout)**.

## Reflection (2026-05-01 — BUILD, audit remediation AUD-001–011)

- **Shipped:** **AUD-002/003** pond test fix (`follow_up_boss.enhanced_people.time.time` patch + clearer pond assertion); **AUD-004** `computeQaSummary` **`isas.active = 1`** joins + Vitest assertion on SQL; **AUD-007** optional **`VITE_FUB_APP_BASE`** in [`apps/web/src/lib/fub.ts`](apps/web/src/lib/fub.ts), [`vite-env.d.ts`](apps/web/src/vite-env.d.ts), [`.env.example`](.env.example), [README.md](README.md), [DEPLOY.md](DEPLOY.md); **AUD-005** Worker [`messageFromUnknown`](apps/api/src/lib/errors.ts) wired in [`stats.ts`](apps/api/src/routes/stats.ts), [`ai.ts`](apps/api/src/routes/ai.ts), [`index.ts`](apps/api/src/index.ts); **AUD-006** [`verify_fub_webhook_signature`](follow_up_boss/webhook_utils.py) + [`tests/test_webhook_signature.py`](tests/test_webhook_signature.py) + package export; **AUD-009** [`.github/workflows/ci.yml`](.github/workflows/ci.yml); **AUD-010** funnel route docstring; **AUD-011** [`mcp_server.py`](follow_up_boss/mcp_server.py) ImportError path uses **`logging`**; **AUD-001** README pytest / **`pytest-cov`** note.
- **Verification:** Vitest **294** (`apps/api`, +1 qa-summary case) + **8** web; **`npm run typecheck`** green; **`pytest`** **186 passed** (with **`pip install -e ".[dev]"`** on Python **3.9** runner).
- **Deploy footprint:** **`deploy:api`** when shipping QA summary SQL / Worker error helper / docstring; **`deploy:web`** when shipping FUB base env. CI-only / SDK-only changes need no Wrangler.

## Reflection (2026-05-01 — full codebase debug sweep)

- **Ledger:** [audit-2026-05-01.md](memory-bank/audit-2026-05-01.md) — **11** findings (**P0=0**, **P1=0**, **P2=3**, **P3=8**). Densest areas: Python test harness (`AUD-002`), QA summary SQL vs active-roster contract (`AUD-004`), SPA FUB host (`AUD-007`). No sweep-time blockers.
- **Automated baselines (pre-remediation sweep):** Vitest **293** + **8**; **`pytest`** needed **`pytest-cov`** from **`[dev]`** (`AUD-001`); one failing pond test (`AUD-002`) — fixed in **BUILD, audit remediation** above.

## Reflection (2026-05-01 — `AUTH_USERS_JSON` full overwrite, three accounts)

- **Done:** Replaced Worker secret **`AUTH_USERS_JSON`** on **`fub-isa-api`** via **`printf '%s' '<json>' | npx wrangler secret put AUTH_USERS_JSON`** from **`apps/api`** (Wrangler **3.114.17**). Array is exactly three records: **`john@theperry.group`**, **`john.barry@theperry.group`**, **`isa-auditor@theperry.group`** (PBKDF2 hashes operator-supplied). Prior roster intentionally overwritten.
- **Smoke (automated):** **`POST /api/auth/login`** on **`https://isa-web.theperry.group`** with a deliberate wrong password → **401** `{"error":"invalid_credentials"}` for **each** email (confirms login path + user list loaded); **`GET /api/auth/me`** without cookie → **401**; **`GET /`** → **200**. Plaintext password success not exercised here (no secrets in agent env).

## Reflection (2026-05-01 — GitHub Actions `deploy-fub-isa-api`)

- **CI workflow:** [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) — top-level **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true`** (addresses GitHub’s Node 20 action-runtime deprecation notice), **`node-version: "22"`** for `actions/setup-node`, and a **Require Cloudflare API token** step that fails fast with a clear `::error` when **`secrets.CLOUDFLARE_API_TOKEN`** is unset (forks do not inherit upstream secrets). **Local check this session:** `npm ci` → exit **0**; typical fork **`exit 1`** on deploy is still **empty/missing token** until the secret is added on the fork or CI is disabled in favor of manual Wrangler.

## Reflection (2026-05-01 — Pages deploy, Open in FUB SPA)

- **SPA only:** **`npm ci`**, **`npm run typecheck`**, **`npm run build:web`**, **`npm run deploy:web`**. No **`deploy:api`**, no D1 migration.
- **Git `main`:** **`7fe861f`** — visible **Open in FUB** link in [`FubLeadLink.tsx`](apps/web/src/components/FubLeadLink.tsx) (Transfer detail + Live Feed).
- **Pages production tail:** **`https://65352898.fub-isa-web.pages.dev`**; custom domain **`https://isa-web.theperry.group`**. Smoke: **`/`** **200**; production JS bundle contains **`Open in FUB`**. Prior same-day Pages snapshot **`https://6ebea946.fub-isa-web.pages.dev`** (full-stack sync at git **`935e297`**) is **superseded** for the SPA asset only; Worker **`b9f98cf0-…`** unchanged.

## Reflection (2026-05-01 — REFLECT, Open in FUB + Pages deploy)

- **Complete:** Visible CRM link ships only through [`FubLeadLink.tsx`](apps/web/src/components/FubLeadLink.tsx) (`href` / `title` = [`fubLeadUrl`](apps/web/src/lib/fub.ts)); mounted from [`TransferTable.tsx`](apps/web/src/components/TransferTable.tsx) and [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx). Repo tip **`3d8eec8`** on **`main`**; **`origin/main`** aligned (`git status` clean). Deploy plan scope respected (Pages only; plan file untouched).
- **Verified this round:** `npm ci`, `npm run typecheck`, `npm run build:web`, `npm run deploy:web`; prod **`/`** **200** + bundle string **Open in FUB**. Full apps/api Vitest **293** was **not** re-run on the SPA-only deploy path (same risk as any Pages-only publish; acceptable until API/types change).
- **Honest gaps / follow-ups:** [`apps/web/src/lib/fub.ts`](apps/web/src/lib/fub.ts) FUB host remains account-hardcoded (**`theperry2.followupboss.com`**); multi-tenant or subdomain drift would need env/config. Call **transcripts** still FUB-in-app only (API restriction documented earlier). Operator UX: optional logged-in click test of **Open in FUB** on a real row (automated smoke used curl + bundle grep only).

## Reflection (2026-05-01 — Cloudflare production sync, current repo)

- **Pre-flight:** **`npm ci`**, **`npm run typecheck`**, **`npm run test`** (apps/api Vitest **293**). Git **`935e297`** on **`main`**.
- **D1:** **`npm run migrate:remote`** — no pending migrations.
- **Deploy:** **`deploy:api`** → Worker **`fub-isa-api`** version **`b9f98cf0-9a86-4412-a43f-c68451cac903`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`). **`build:web`** + **`deploy:web`** → Pages **`https://6ebea946.fub-isa-web.pages.dev`** (paired with that Worker push). Smoke: **`GET /healthz`** **200**; **`/`** on custom domain **200**. **Worker `b9f98cf0-…`** remains the **current** API tail at reflect time; **Pages** for **`isa-web.theperry.group`** was **superseded** later the same calendar day by **`65352898`** (**Reflection (2026-05-01 — Pages deploy, Open in FUB SPA)**). Older Worker **`c57a13e4-…`** / Pages **`1c103fba…`** (2026-04-30) are earlier milestones.
- **SPA (2026-05-01):** Transfer detail + Live Feed — visible **Open in FUB** text link (profile `href` from [`fubLeadUrl`](apps/web/src/lib/fub.ts); full URL on hover via `title`) in [`FubLeadLink.tsx`](apps/web/src/components/FubLeadLink.tsx), replacing icon-only affordance.

## Reflection (2026-04-30 — BUILD, pace window independence + condition model)

- **Deploy (2026-04-30, tail snapshot):** `npm run migrate:remote` — no pending migrations. **`deploy:api`** → Worker **`fub-isa-api`** version **`c57a13e4-f0ab-46e8-a2aa-2b305e554c2d`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`). **`build:web`** + **`deploy:web`** → Pages **`https://1c103fba.fub-isa-web.pages.dev`** (production custom domain **`https://isa-web.theperry.group`**). Smoke: **`/healthz`** 200; **`/`** on custom domain 200. Each Wrangler publish mints a **new** Worker version id — this entry is the **last** one logged for the calendar day in this file; older ids in sections below are **not** “later deploys,” they are **earlier** milestone snapshots that this tail deploy superseded in production.
- **2026-04-30 Worker `deploy:api` order (oldest → newest, aligned to [progress.md](memory-bank/progress.md) Done-list precedence):** **`451a4169-b14c-4673-865d-01235879d7f3`** (receiving-agent cohort + reconcile CTE) → **`24cbe65d-2944-4a58-bf54-f198ac1e6694`** (quality-funnel redeploy / clean Source **`0e12c78`**) → **`9084ab1a-4ae5-4dfd-b34d-5806e6f64546`** (scheduled TE backfill cron wiring) → **`df3d7f0f-64ac-4101-9781-9cf8f22aabf5`** (transfer-handoff funnel **`verify_deploy`**, migration **`0011`**, webhooks **255–259**) → **`c57a13e4-f0ab-46e8-a2aa-2b305e554c2d`** (pace-window independence + condition model; **tail / current** id in this log). Pages preview URLs track each paired publish (`33a6b486` → `c129f240` → … → `b6d52d27` → **`1c103fba`**).

- **Pace vs KPI range:** [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) — global `range` from [`defaultRange()`](apps/web/src/components/RangeControls.tsx); separate **`paceWindow`** + split fetches (KPI bundle vs `api.pace`); `paceLoading` for chart skeleton. Preset `<select>` only [`setPaceWindow(paceWindowFromPreset(id))`](apps/web/src/lib/paceViewPresets.ts). **Spans:** individual 4×7d, department 8×7, division 13×7, chiefs 26×7, president 52×7; **daily** granularity for all; **`maxWeeksForPreset`** replaces fixed 13-week trim. **Titles:** Transfer vs Handoff **Volume** pace + pace-window subtitle.
- **Shared:** [`assignPerformanceCondition`](packages/shared/src/performance-chart-math.ts) + [`relativeSlopeToCondition`](packages/shared/src/performance-chart-math.ts); `PerformanceCondition` adds `insufficient_data`, `power_change`; removed **`classifyPerformanceCondition`**. [`PacePersonnelChange`](packages/shared/src/types.ts) + **`personnel_changes?: []`** on [`PaceResponse`](packages/shared/src/types.ts); [`stats.ts`](apps/api/src/routes/stats.ts) pace payload. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) wires assigner, badge label/suffix, hide trend when `showTrendLine` false, **`maxTrimWeeks`** prop.
- **Tests:** [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts) rewritten (14 cases). Vitest **293** api + **8** web; `npm run typecheck`; **`npm run build:web`** green. **ADR:** [decisions.md](memory-bank/decisions.md) independent pace + personnel_changes; [validation.ts](apps/api/src/services/validation.ts) pace caveats.

## Reflection (2026-04-30 — BUILD, Transfer & handoff performance funnel replaces quality funnel)

- **Plan:** [`/.cursor/plans/transfer-handoff-performance-funnel_b7f776cf.plan.md`](.cursor/plans/transfer-handoff-performance-funnel_b7f776cf.plan.md) (not edited). **Migration:** [`apps/api/migrations/0011_funnel_outcome_tables.sql`](apps/api/migrations/0011_funnel_outcome_tables.sql) — `fub_appointments`, `fub_deals`, `lead_stage_events`, `lead_assignments`, `pipeline_stage_map`, `lead_stage_map` (seeded with sensible defaults), `appointment_outcome_map`. **Webhooks:** new handlers in [`handlers-outcomes.ts`](apps/api/src/webhooks/handlers-outcomes.ts) for `appointmentsCreated`/`Updated`, `dealsCreated`/`Updated`, `peopleStageUpdated`; existing `peopleUpdated` handler in [`handlers.ts`](apps/api/src/webhooks/handlers.ts) now appends `lead_assignments` rows when `assignedUserId` flips, sourced via new `Db.getLastSeenAssignedUserId` in [`d1.ts`](apps/api/src/services/d1.ts). FUB client extended in [`fub.ts`](apps/api/src/services/fub.ts) with `getAppointment`, `getDeal`, and a paginated `listResourceDelta`. Subscriptions registered via [`register-webhooks.mjs`](apps/api/scripts/register-webhooks.mjs); manager-editable maps seeded by [`bootstrap-pipeline-maps.mjs`](apps/api/scripts/bootstrap-pipeline-maps.mjs). **Cron:** new hourly safety-net [`sweepFunnelOutcomes.ts`](apps/api/src/cron/sweepFunnelOutcomes.ts) wired into [`index.ts`](apps/api/src/index.ts).

- **Backend services:** [`transfer-handoff-funnel.ts`](apps/api/src/services/transfer-handoff-funnel.ts) — combined cohort (live + handoff dedup per `funnelEntryDedupRule`), 12-stage evaluation with strict monotonicity, `byIsa` segments + live/handoff sub-counts, and `entryKind` toggle. `evaluatePerson` reads call rows in full and only counts a `qualifying_call` whose `called_at >= entry_at` and `duration_seconds >= settings.minCallDurationSeconds`. [`funnel-warnings.ts`](apps/api/src/services/funnel-warnings.ts) emits the eight rules (`unmapped_*`, `cohort_without_assignment`, `negative_funnel_step`, `stale_webhook_pipeline`, `commission_without_close`, `close_without_in_contract`). [`transfer-handoff-funnel-diagnostics.ts`](apps/api/src/services/transfer-handoff-funnel-diagnostics.ts) reports source-table counts, map coverage, and webhook freshness. **Settings:** [`settings.ts`](apps/api/src/services/settings.ts) + [`settings.ts` route](apps/api/src/routes/settings.ts) + [`packages/shared/src/dashboard-config.ts`](packages/shared/src/dashboard-config.ts) gain `funnelEntryDedupRule` (`live_wins` default), `funnelHandoffAssignmentWindowMinutes` (60), `funnelHandoffRetentionMinutesForAccepted` (60). **Routes:** `GET /api/stats/transfer-handoff-funnel`, `GET /api/stats/transfer-handoff-funnel/cohort`, `GET /api/admin/transfer-handoff-funnel-diagnostics`, `GET /api/admin/funnel-warnings`, `GET/PUT /api/admin/funnel-maps[/pipeline-stage|/lead-stage|/appointment-outcome]` in [`stats.ts`](apps/api/src/routes/stats.ts) and [`admin.ts`](apps/api/src/routes/admin.ts).

- **Frontend:** [`TransferHandoffFunnel.tsx`](apps/web/src/components/TransferHandoffFunnel.tsx) — vertical SVG funnel, centered bars width-proportional to `count / cohort_total`, per-ISA color segments via [`colorForIsa`](apps/web/src/components/paceChartColors.ts) with darker-live / lighter-handoff micro-bands when `entryKind=both`. Entry-kind toggle, warnings pill (red badge → modal), drill-down side panel deep-linked to FUB. Replaces `QualityFunnel.tsx` mount in [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx). API client extended in [`api.ts`](apps/web/src/lib/api.ts) with `transferHandoffFunnel`, `transferHandoffFunnelCohort`, `transferHandoffFunnelDiagnostics`, `funnelWarnings`. Shared types added in [`packages/shared/src/types.ts`](packages/shared/src/types.ts) (`FunnelEntryKind`, `FunnelStageStatus`, `FunnelByIsaSegment`, `FunnelStage`, `TransferHandoffFunnelResponse`, `FunnelCohortResponse`, `FunnelCohortPerson`, `FunnelWarningKind`, `FunnelWarning`, `FunnelWarningsResponse`, `TransferHandoffFunnelDiagnostics`).

- **Decommissioned:** `apps/web/src/components/QualityFunnel.tsx`, `apps/api/src/services/quality-funnel.ts`, `apps/api/test/quality-funnel.test.ts`, `apps/web/src/lib/api.ts#qualityFunnel`, `GET /api/stats/quality-funnel`, `QualityFunnelResponse` / `QualityStage` / `QualityFunnelDiagnostics` shared types. `GET /api/admin/quality-funnel-diagnostics` removed — use `transfer-handoff-funnel-diagnostics`. The `quality_stages` D1 catalog table is intentionally left in place (harmless static data; dropping it would require a destructive migration). [`validation.ts`](apps/api/src/services/validation.ts) finding `quality_funnel` replaced by `transfer_handoff_funnel`; [`validation.test.ts`](apps/api/test/validation.test.ts) updated.

- **Tests:** [`transfer-handoff-funnel.test.ts`](apps/api/test/transfer-handoff-funnel.test.ts) — 27 cases covering cohort dedup rules, full happy-path 12-stage advancement, monotonicity invariant, per-ISA segment sums, settings integration, entry-kind toggles, handoff retention demotion. [`handlers-outcomes.test.ts`](apps/api/test/handlers-outcomes.test.ts) — 8 cases on appointment + deal upsert paths (mapped + unmapped). [`funnel-warnings.test.ts`](apps/api/test/funnel-warnings.test.ts) — 9 cases (every warning rule). [`transfer-handoff-funnel-diagnostics.test.ts`](apps/api/test/transfer-handoff-funnel-diagnostics.test.ts) — 6 cases (source counts, map coverage, webhook freshness, cohort_total threading). **Frontend:** new [`TransferHandoffFunnel.test.tsx`](apps/web/src/components/TransferHandoffFunnel.test.tsx) (8 cases) + Vitest setup ([`apps/web/vite.config.ts`](apps/web/vite.config.ts) test block, [`apps/web/src/test/setup.ts`](apps/web/src/test/setup.ts) with `@testing-library/jest-dom` matchers). Frontend devDeps added: `vitest`, `@vitest/coverage-v8`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`. **Counts:** Vitest **286/286** in apps/api; **8/8** in apps/web. **Typecheck:** `apps/api typecheck` + `apps/web typecheck` green. **Web build:** clean.

- **Memory-bank:** new ADR + replaced finding [`decisions.md`](memory-bank/decisions.md), runbook [`transfer-handoff-funnel-runbook.md`](memory-bank/transfer-handoff-funnel-runbook.md), this reflection, [`progress.md`](memory-bank/progress.md) Done bullet, [`validation-report.md`](memory-bank/validation-report.md) §`transfer_handoff_funnel`.

- **Deploy (`verify_deploy`, 2026-04-30 — milestone; superseded later same day only by pace-window tail **`c57a13e4…`**; **`9084ab1a…`** TE-cron publish was **earlier** same day per [progress.md](memory-bank/progress.md)):** Remote D1 migration **`0011_funnel_outcome_tables.sql`** applied. **`deploy:api`** Worker **`fub-isa-api`** version **`df3d7f0f-64ac-4101-9781-9cf8f22aabf5`** (`https://fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`). **`deploy:web`** Pages **`https://b6d52d27.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. **`register-webhooks.mjs`** registered **appointmentsCreated** / **appointmentsUpdated** / **dealsCreated** / **dealsUpdated** / **peopleStageUpdated** (FUB webhook ids **255–259**). **`bootstrap-pipeline-maps.mjs --remote --pull-stages`** executed **27** INSERTs (team returned **0** appointment outcomes). **`smoke-funnel-webhooks.mjs`** production synthetic deliveries: **200** + **`processed=1`** / **`failed=1`** each (expected — synthetic ids 404 on FUB GET); **`webhook_log`** shows fresh **`received_at`**. **`bootstrap-pipeline-maps.mjs`** fixed **`--file`** path relative to **`cwd: apps/api`**.

## Reflection (2026-04-30 — BUILD, ISA pace chart metric + view presets)

- **API:** [`GET /api/stats/pace`](apps/api/src/routes/stats.ts) **`metric=successful|handoff`** (default successful); [`computeIsaPace`](apps/api/src/services/pace.ts) + [`PACE_METRIC_TO_TAG`](packages/shared/src/pace-metric.ts); [`PaceResponse`](packages/shared/src/types.ts) **`paceMetric`**, **`thresholdBandsApplicable`**. **SPA:** [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) metric toggle + [`paceViewPresets.ts`](apps/web/src/lib/paceViewPresets.ts) (localStorage **`hephaestus_pace_view_preset`**); [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) — [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) scale/trend/badge/declines, 13-week trim CTA, bands off when handoff; leaderboard subtitle when chart ≠ successful. **Tests:** [`stats-pace-metric.test.ts`](apps/api/test/stats-pace-metric.test.ts), [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). **`validateSettingValue`** exhaustiveness default in [`settings.ts`](apps/api/src/routes/settings.ts) (fixes `SettingsKey` switch vs `SETTINGS_KEYS`). Vitest **255**; **`npm run typecheck`** + **`build:web`** green. ADR [decisions.md](memory-bank/decisions.md). **Deploy:** operator **`deploy:api`** + **`deploy:web`** (no migration); prod smoke: pace Handoff vs Successful + heatmap `handoff` row totals sanity.

## Reflection (2026-04-30 — BUILD, scheduled TE backfill cron)

- **Cron:** [`backfillTransferEventsScheduled.ts`](apps/api/src/cron/backfillTransferEventsScheduled.ts) — daily **`0 12 * * *` UTC** (`CRON_TE_BACKFILL_DAILY`), [`index.ts`](apps/api/src/index.ts) branches `event.cron`; **`TE_BACKFILL_SCHEDULED_ENABLED`** default **`false`** in [`wrangler.toml`](apps/api/wrangler.toml); skips **`ENVIRONMENT=development`**. Service [`maxInserts`](apps/api/src/services/backfill-transfer-events-from-log.ts) cap; shared type **`truncated`** — [`packages/shared/src/types.ts`](packages/shared/src/types.ts). Tests: [`backfill-transfer-events-scheduled.test.ts`](apps/api/test/backfill-transfer-events-scheduled.test.ts). Docs: [`DEPLOY.md`](DEPLOY.md), [decisions.md](memory-bank/decisions.md). **Rollout:** set `TE_BACKFILL_SCHEDULED_ENABLED=true`, redeploy, `wrangler tail` for `te_backfill_scheduled`.

## Reflection (2026-04-30 — BUILD, KPI vs QA gap / TE backfill)

- **Plan:** `.cursor/plans/kpi_vs_transfer_qa_gap_45d202ab.plan.md` (not edited). **Service:** [`backfill-transfer-events-from-log.ts`](apps/api/src/services/backfill-transfer-events-from-log.ts). **Admin:** `POST /api/admin/backfill-transfer-events-from-log` in [`admin.ts`](apps/api/src/routes/admin.ts) (`apply` throttle mirrors reconcile). **SPA:** [`BackfillTransferEventsButton.tsx`](apps/web/src/components/BackfillTransferEventsButton.tsx), [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) `refreshTransferQaSlice`, subtitles + KPI tooltip ([`kpi-manager-tooltips.ts`](packages/shared/src/kpi-manager-tooltips.ts)). **Validation:** finding `transfer_qa_queue_vs_kpi` + conflict_log entry in [`validation.ts`](apps/api/src/services/validation.ts). **Tests:** [`test/support/reconcile-transfers-mock-env.ts`](apps/api/test/support/reconcile-transfers-mock-env.ts) extracts **`makeEnv`** (fixes accidental double-registration when backfill test imported `reconcile-transfers.test.ts`); mock **`DB.batch`** uses **`all()`** so `readScalar` sees SELECT results. Vitest **239**; root **`npm run typecheck`** + **`npm test`** green. **Memory-bank:** [decisions.md](memory-bank/decisions.md), [validation-report.md](memory-bank/validation-report.md), [progress.md](memory-bank/progress.md), [sessions.md](sessions.md).

## Reflection (2026-04-30 — BUILD, heatmap metrics hardening)

- **Shared heatmap metrics:** [`packages/shared/src/heatmap-metrics.ts`](packages/shared/src/heatmap-metrics.ts) holds **`METRIC_TO_TAGS`** (`satisfies Record<HeatmapMetric, …>`), **`parseHeatmapMetric`** (`Object.hasOwn`, unknown → `successful`), **`HEATMAP_METRIC_SELECT_STRUCTURE`** / **`HEATMAP_METRIC_VALUES`** (dropdown from `KPI_TOOLTIP_DEFINITIONS` + legacy **All workflow touches**), **`heatmapMetricKindLabel`**. Worker [`heatmap.ts`](apps/api/src/services/heatmap.ts) imports map from shared (re-exports for existing imports); [`stats.ts`](apps/api/src/routes/stats.ts) uses **`parseHeatmapMetric`**. SPA [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) renders `<select>` from shared structure; subtitle documents first-occurrence, active ISA scope, **`all`** vs tiles. [`validation-report.md`](memory-bank/validation-report.md) §`hourly_heatmap`, [`validation.ts`](apps/api/src/services/validation.ts), [decisions.md](memory-bank/decisions.md) updated. Tests: **`parseHeatmapMetric`** + **`GET /hourly-heatmap`** bogus metric route cases in [`heatmap.test.ts`](apps/api/test/heatmap.test.ts). Vitest **234/234**; `npm run typecheck`; `npm run build:web` green.

## Reflection (2026-04-30 — BUILD)

- **Quality funnel stages 2–4 fix + visual rewrite:** Diagnosed why the Transfer Quality Funnel was showing only stage 1 in production: [`loadTransferEventsByPerson`](apps/api/src/services/quality-funnel.ts) had an `INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1` plus an optional `te.isa_user_id IN (filterIsaIds)` chip filter. `te.isa_user_id` is the literal assignee at `openTransferEvent` time (often FUB's post-transfer receiving agent, auto-upserted as `active = 0`), while the cohort uses read-time `buildCteFragment` re-attribution to the active-ISA caller — so the cohort admitted persons whose every TE row was then dropped by the active join, zeroing stages 2–4. Fixed by removing both filters; the cohort's `requireActiveIsa: true` is now the single active-ISA gate, mirroring the 2026-04-30 receiving-agent cohort fix on the TE side. Added two regression Vitest cases (`counts downstream stages even when te.isa_user_id is inactive`, `counts downstream stages under chip filter even when te.isa_user_id differs from the chip`) and updated the funnel SQL mock to honor the new shape. Validation caveat in [`validation.ts`](apps/api/src/services/validation.ts) and [`validation-report.md`](memory-bank/validation-report.md) updated. Vitest **241/241**. Stages 5–12 stay as honest "Not tracked yet" placeholders this round — FUB has the webhooks (`appointmentsCreated/Updated`, `dealsCreated/Updated`, `peopleStageUpdated`) and the Python SDK already wraps the resources, but the build is deferred and the roadmap is documented in the new ADR. **Visual:** [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) rewritten — vertical funnel with width-proportional bars (verified=teal/triangle, pending=ghosted "Not tracked yet"+grey-dot), inside-bar count + conversion-from-previous, source on far right, rich hover tooltip including `% from top` derived client-side from stage 1, plus a collapsible "Stage-to-stage drop-off" panel rendering 100%-stacked teal/coral fallout bars per consecutive verified pair. No API or shared-type changes; props (`fromIso, toIso, isaIds`) preserved. Plan: `.cursor/plans/funnel-fix-and-visual_5b5bc980.plan.md`. **Deploy:** `deploy:api` + `build:web` + `deploy:web` (no D1 migration); spot-check `/api/admin/quality-funnel-diagnostics` for `persons_with_anchor_transfer` ≫ `persons_without_anchor_transfer` and `anchor_with_agent_id` ≈ stage 2 count. **Deploy IDs (2026-04-30 milestone, before transfer-handoff funnel + later tails):** Worker **`24cbe65d-2944-4a58-bf54-f198ac1e6694`** (replaces `2628d8ee`); Pages **`https://c129f240.fub-isa-web.pages.dev`** with Source `0e12c78` (replaces `9a391ce7` whose Source label pointed at parent commit `7c486fc`). Smoke: `/healthz` 200, `/api/admin/quality-funnel-diagnostics` 401 (gated), `isa-web.theperry.group` 200, same-origin `/api/auth/me` 401.

- **Hourly heatmap per-KPI metric dropdown:** [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) now renders an `<optgroup>`-structured `<select>` with 9 values mirroring `KPI_TOOLTIP_GROUPS`: **`all`** (aggregate over all 7 `ISA_TAGS`), seven per-KPI options (`successful`, `attempted_unavailable`, `unsuccessful`, `working`, `recycled`, `viewed`, `handoff` — each = one `IsaTag`), plus legacy **`touches`** (4 workflow tags) retained for backward-compat URLs. Shared [`HeatmapMetric`](packages/shared/src/types.ts) union; `METRIC_TO_TAGS` lookup in [`heatmap.ts`](apps/api/src/services/heatmap.ts) replaces the binary `successful`/`touches` branch; [`stats.ts`](apps/api/src/routes/stats.ts) `/hourly-heatmap` parses the 9-value union (unknown → `successful`). [`validation.ts`](apps/api/src/services/validation.ts) heatmap caveat copy updated. Two new Vitest cases in [`heatmap.test.ts`](apps/api/test/heatmap.test.ts) exercise `metric: "all"` and `metric: "recycled"`; legacy `successful` / `touches` cases unchanged because `METRIC_TO_TAGS` preserves their tag sets. Vitest **230/230**; root `npm run typecheck` + web build green. Plan: `.cursor/plans/heatmap-granular-metrics_4551783e.plan.md`. **Deploy:** `deploy:api` + `build:web` + `deploy:web` (no D1 migration).

- **Receiving agents leaderboard vs KPI:** [`computeReceivingAgentLeaderboard`](apps/api/src/services/receiving-agent-leaderboard.ts) cohort now uses [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) (`ISA_TRANSFER_SUCCESSFUL`, same `buildCteFragment` re-attribution as KPIs / ISA leaderboard). [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) uses the same CTE for `filtered_first` so `isaGeneratedTotal` stays aligned. Tests: mock bind strip for CTE tag placeholder in [`reconcile-transfers.test.ts`](apps/api/test/reconcile-transfers.test.ts), [`validation.test.ts`](apps/api/test/validation.test.ts); [`receiving-agent-leaderboard.test.ts`](apps/api/test/receiving-agent-leaderboard.test.ts) cohort matcher. Vitest **228/228**; `npm run typecheck` green. ADR [decisions.md](decisions.md) 2026-04-30. **Deploy (2026-04-30):** **`deploy:api`** → Worker **`fub-isa-api`** version **`451a4169-b14c-4673-865d-01235879d7f3`**; **`build:web`** + **`deploy:web`** → Pages preview **`https://33a6b486.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`**. Git **`b04726a`** on **`origin/main`**.

## Reflection (2026-04-29 — REFLECT)

- **Hourly heatmap color scale (follow-up):** SPA [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) memo **`hottest`** now scans **`row.cells` (full 0–23)** for max count; **`intensity = count / hottest`** still drives visible cells **8–20** only. Fixes overly bright cells when the dataset’s true peak fell outside the display window (denominator had been max-over-visible-only). Commit **`6f64902`**. No Worker / D1 change.
- **Deploy (heatmap color scale):** **`build:web`** + **`deploy:web`** only → Pages preview **`https://8cd19f30.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`**.
- **Hourly heatmap (earlier same day):** Shared [`ISA_HEATMAP_TOUCH_TAGS`](packages/shared/src/tags.ts) (`ISA-VIEWED`, `ISA-WORKING`, `ISA-RECYCLE`, `ISA-HANDOFF`) drives **`metric=touches`** (excludes `ISA_TRANSFER_*` outcomes); [`computeHourlyHeatmap`](apps/api/src/services/heatmap.ts) sets **`requireActiveIsa: true`** with pace/leaderboard. SPA: **hours 8–20** display window; row/footer totals sum that slice; ISA label column readable (no `table-fixed`/truncate squeeze). [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) section subtitle; [`stats.ts`](apps/api/src/routes/stats.ts) `/hourly-heatmap` docstring; [`validation.ts`](apps/api/src/services/validation.ts) hourly finding caveat; [`heatmap.test.ts`](apps/api/test/heatmap.test.ts) touches + inactive-ISA cases updated.
- **Deploy (full heatmap feature):** `build:web` + **`deploy:api`** + **`deploy:web`** → Worker **`fub-isa-api`** version **`0875086a-f646-40a5-a153-1b4ff372bf58`** (`fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`); Pages preview **`https://6cb4cd80.fub-isa-web.pages.dev`** (superseded for SPA asset by **`8cd19f30`** after color-scale deploy).
- **Verification:** Vitest **228/228** on full heatmap work; color-scale follow-up: `npm run typecheck` + web build + Pages deploy. **Remote D1:** no migration.
- **Repo tip at reflect:** **`6f64902`**.
- **Cross-links:** [sessions.md](sessions.md) (2026-04-29 REFLECT); [progress.md](progress.md); [validation-report.md](validation-report.md) §`hourly_heatmap` (color intensity wording).

## Reflection (2026-04-28 — REFLECT)

- **VAN:** Read all mandatory memory-bank files per [.cursorrules](../.cursorrules): [projectBrief.md](projectBrief.md), [techContext.md](techContext.md), this file, [progress.md](progress.md), [decisions.md](decisions.md), [sessions.md](sessions.md); plus [validation-report.md](validation-report.md) and [v2-password-reset-plan.md](v2-password-reset-plan.md). Summarized repo state and optional next steps.
- **ISA leaderboard vs range selection:** Confirmed in tree (no code edits this session): [`Dashboard.tsx`](../apps/web/src/pages/Dashboard.tsx) passes **`isaIds: range.isaIds`** into [`api.leaderboard`](../apps/web/src/lib/api.ts), which adds **`isaIds=`** (comma-separated) when chips are selected; [`GET /api/stats/leaderboard`](../apps/api/src/routes/stats.ts) parses **`isaIds`** (and legacy **`isaId`**) into **`filterIsaIds`** for [`computeIsaLeaderboardCounts`](../apps/api/src/services/tag-events-log.ts), [`computeIsaPace`](../apps/api/src/services/pace.ts), and local helper **`loadActiveLeaderboardRoster`** in [`stats.ts`](../apps/api/src/routes/stats.ts) (`computeIsaLeaderboardCounts` / pace drive counts; roster helper loads zero-fill rows). Same intent as wiring an ISA filter for an external fix narrative; this repo uses multi-chip **`isaIds`**, not only singular **`isaId`**. **UX note:** with **no chips** selected, the client omits `isaIds` and the API scopes to **all active ISAs** (zero-fill roster); narrowing requires selecting ISAs in range controls.
- **ISA Live Transfer Pace — extra names (e.g. agents on chart):** Closed. Cause was first-occurrence SQL joining the full `isas` roster without **`isas.active = 1`** for pace; [`computeIsaPace`](apps/api/src/services/pace.ts) now passes **`requireActiveIsa: true`** so series match **Manage ISAs** (inactive rows from FUB user sync stay `active = 0` and are excluded). User confirmed production behavior; **no debug instrumentation** remains in the repo.
- **Deploy:** Pushes to **`johnbarry-tpg/follow-up-boss`** ran **Deploy fub-isa-api** but the job failed (**missing `CLOUDFLARE_API_TOKEN` secret** on the fork). Production was updated via **manual** `npm run deploy:api` and `npm run deploy:web` after Wrangler OAuth login. **Follow-up:** add `CLOUDFLARE_API_TOKEN` to fork repo secrets (Workers Scripts Edit + D1) or merge to **`upstream`** where CI may already be configured — otherwise rely on manual deploys.
- **Stale IDs in memory-bank:** Older Worker version UUIDs and Pages preview URLs below are **historical snapshots**; use Cloudflare dashboard or `wrangler deployments list` for the live version.
- **Repo tip at reflect time:** `540e7dd` — *fix(api): update ISA roster handling and improve bucket enumeration*.
- **Cross-links:** Session log in [sessions.md](sessions.md) (2026-04-28 entry); pace-chart verification + CI note in [progress.md](progress.md). This reflection ships in the **2026-04-28** memory-bank commit with those updates.
- **Transfer quality funnel cohort alignment (2026-04-28, REFLECT):** [`computeVerifiedStages`](apps/api/src/services/quality-funnel.ts) stage 1 now calls [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) for `ISA_TRANSFER_SUCCESSFUL` with the same options as [`computeIsaPace`](apps/api/src/services/pace.ts) (`joinIsaRoster`, `requireActiveIsa`, `isaIds`) so **`buildCteFragment`** re-attribution and chip filters match Pace/leaderboard. [`loadTransferEventsByPerson`](apps/api/src/services/quality-funnel.ts) adds **`src.active = 1`**. [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) explains bar widths vs stage 1; [`validation.ts`](apps/api/src/services/validation.ts) formula updated. Vitest fake DB matches `WITH first_occurrence_raw` SQL. Related branch work: [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) defaults **`restrictToActiveIsaRoster: true`** (stats route passes it explicitly); `/leaderboard` drops defensive extra rows for off-roster ISA ids; receiving-agent display slots **`min(N, 15, max(5, ceil(N×10%)))`**; [`computeIsaLeaderboardCounts`](apps/api/src/services/tag-events-log.ts) **`requireActiveIsa: true`**; reconciliation footer copy when agent-received is zero.
- **Cloudflare at REFLECT:** Remote D1 migrations **none pending**. Worker **`fub-isa-api`** version **`86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**; Pages **`fub-isa-web`** preview **`https://d073f5b6.fub-isa-web.pages.dev`** (production **`isa-web.theperry.group`** follows Pages Production). Repo tip at this reflect: **`d13a313`**.

## Current Focus

**ISA leaderboard validity fix (2026-04-27):** Leaderboard, KPI tiles, pace chart, hourly heatmap, quality funnel, and reconciliation SQL now require **`isas.active = 1`** in addition to the INNER JOIN (`requireActiveIsa: true` on `buildFromClause`; `restrictToActiveIsaRoster` on `reconcileTransfers`). The `/leaderboard` route **zero-fills** the curated active roster (or `active-roster ∩ isaIds`) so every chip-eligible ISA renders even with no first-occurrence activity, with `successful = 0`, `pct_of_target = 0`, `trend_slope = null`, `sparkline = []`. `computeIsaPace`'s force-include pass now seeds the active roster too, so the chart legend matches leaderboard rows. Empty-state copy in [Leaderboard.tsx](apps/web/src/components/Leaderboard.tsx) points at **Manage ISAs**. Reverses the 2026-04-28 "roster, not active" entry; auto-upserts of `peopleUpdated.assignedUserId` (receiving agents, sync placeholders) stay `active = 0` and disappear from KPI views by default. Vitest 223/223 green; `tsc --noEmit` and `vite build` clean. **Production live:** Worker version **`18a38e71-9317-4b96-84f2-23db9c425645`** (`fub-isa-api.tpg-cloudflare.workers.dev`, `isa-web.theperry.group/api/*`); Pages **`https://89c8353b.fub-isa-web.pages.dev`** (production custom domain `https://isa-web.theperry.group`). Operator follow-up: open Manage ISAs once and confirm `active = 1` on each real ISA — auto-upserts stay inactive and disappear from the dashboard.

**ISA Live Transfer Pace attribution + UX (2026-04-27):** `peopleTagsCreated` now credits **`previousAssignedUserId`** (from `leads.last_seen_assigned_user_id` before overwrite) for tags in `addedIsaTags`, via [`creditIsaUserIdForTag`](apps/api/src/lib/isa-attribution.ts)—fixes pace chart / leaderboard crediting receiving-agent assignees when FUB reassigned in the same snapshot. [`TransferPaceChart`](apps/web/src/components/TransferPaceChart.tsx): smoothed lines default on; raw/trend optional; top 8 ISAs by volume when more than eight series unless user expands. Deploy Worker + Pages after merge; historical `tag_event_log` rows keep prior attribution unless a future re-attribute script runs ([memory-bank/decisions.md](memory-bank/decisions.md)).

**Roster KPI alignment (2026-04-28, SUPERSEDED 2026-04-27):** Original alignment removed `active = 1` from KPI joins so inactive-roster real assignees would not be silently dropped. The 2026-04-27 ISA leaderboard validity fix (above) reverses this contract because the `peopleUpdated.assignedUserId` auto-upsert path admits non-ISAs to `isas` with `active = 0`, surfacing receiving agents and placeholders as ISA rows. Active flag is now the validity gate. Worker version **`2a340124-4aa6-429b-bcb5-87b5d4c9a52e`** corresponds to the superseded contract.

**Git and deploy (2026-04-27):** `main` on `origin` includes the ISA dashboard stack (optional QA summary + history helper landed in `a4da74f`). **Cloudflare Pages Production** builds from **`main`**; the SPA is served at `https://isa-web.theperry.group` and `fub-isa-web.pages.dev`. **Latest manual deploy** (same session as memory-bank update): Worker version **`b5ff1603-96d1-4a57-91ff-b4415514865a`** (`fub-isa-api.tpg-cloudflare.workers.dev`, same-origin `isa-web.theperry.group/api/*`), Pages deployment **`https://c3e3b3a4.fub-isa-web.pages.dev`** (preview URL from `wrangler pages deploy`; production custom domain tracks `main`). FUB **webhook** subscriptions still point at `*.workers.dev` (ids 250 / 251 / 252).

**Product snapshot:** Canonical workflow tags (`ISA-VIEWED` / `ISA-WORKING` / `ISA-RECYCLE` / `ISA-HANDOFF`) and first-occurrence `tag_event_log` KPIs; cookie auth; v2 self-service password reset **deferred** ([v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md)). Long-form timelines, version IDs, and audit details are in [memory-bank/progress.md](memory-bank/progress.md) and [memory-bank/decisions.md](memory-bank/decisions.md).

## Last Completed

- **Transfer quality funnel + roster alignment + Cloudflare (2026-04-28, REFLECT).** Quality funnel stage 1 uses [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) (Pace-aligned cohort); TE load requires active ISA on join; UI copy + validation text; tests updated (`WITH first_occurrence_raw` mock). **`npm run migrate:remote`** — no migrations pending. **`npm run deploy:api`** → Worker **`86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**; **`build:web`** + **`deploy:web`** → Pages **`https://d073f5b6.fub-isa-web.pages.dev`**. Vitest **228/228**; root **`npm run typecheck`** green at reflect time (`d13a313`).

- **Cloudflare deploy + ISA leaderboard copy (2026-04-28).** Remote D1 migrations: none pending. Deployed Worker **`fub-isa-api`** (version **`181cdbe7-e677-4498-ad8d-25a515bf004b`**). Built and deployed Pages **`fub-isa-web`** (preview **`https://ace3ad02.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`** follows Production). [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx): ISA leaderboard section title is **“all active ISAs”** when no chips are selected and **“selected ISAs”** when `range.isaIds.length > 0`. Live `/api/stats/*` returns **401** without auth cookie—confirm `leaderboard?…&isaIds=` in DevTools when logged in.

- **ISA Live Transfer Pace roster + manager chart (2026-04-28).** [`computeIsaPace`](apps/api/src/services/pace.ts) uses **`requireActiveIsa: true`** for successful-transfer first-occurrence rows so series match curated active ISAs (no extra lines from inactive assignees). Rolling-mean window **clamped to 3–5 buckets**. [`TransferPaceChart`](apps/web/src/components/TransferPaceChart.tsx): always-on raw + smoothed per ISA, bold team median, faint stretch/exceptional reference lines, P25–P75 band; **custom tooltip** (threshold + team spread copy); removed top-8 cap, Raw/Trend toggles, and team-median OLS line from the chart. Vitest **228/228**; `npm run typecheck` + `npm run build:web` green. **Production:** Manual Wrangler deploy published commits that already contained this work (fork CI lacked `CLOUDFLARE_API_TOKEN`); user confirmed non-ISA leak resolved. **2026-04-28 REFLECT** ([sessions.md](sessions.md)) did not edit application source—it updated memory-bank and verified leaderboard wiring only.

- **`pickAnchoredTransferEvent` tie-break fix (quality funnel anchor).** [`pickAnchoredTransferEvent`](apps/api/src/services/quality-funnel.ts) compared equidistant `transfer_events` candidates against a stale `bestId` from the first `inWindow` row; tie-break now uses `best.transfer_event_id` after each champion update. Regression tests in [`apps/api/test/quality-funnel.test.ts`](apps/api/test/quality-funnel.test.ts) (equidistant after a closer row wins; full three-way tie → minimum id). Full `apps/api` Vitest **225/225** green at the time. **Shipped** with the 2026-04-28 funnel cohort + Cloudflare deploy (**Worker `86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**).

- **ISA leaderboard validity fix (2026-04-27, deployed).** Plan source: [.cursor/plans/isa_leaderboard_validity_fix_9fcd2d2a.plan.md](.cursor/plans/isa_leaderboard_validity_fix_9fcd2d2a.plan.md). Restored `isas.active = 1` as the KPI / chart / leaderboard / heatmap / funnel / reconciliation validity gate via a new `requireActiveIsa` flag on [`FirstOccurrenceQueryOptions`](apps/api/src/services/tag-events-log.ts) (default callers flipped to `true`); `reconcileTransfers` switched its option to `restrictToActiveIsaRoster`; manual `INNER JOIN isas …` clauses in [agent-pace.ts](apps/api/src/services/agent-pace.ts), [qa-summary.ts](apps/api/src/services/qa-summary.ts), [quality-funnel.ts](apps/api/src/services/quality-funnel.ts), [receiving-agent-leaderboard.ts](apps/api/src/services/receiving-agent-leaderboard.ts), and the agent-rows query in [stats.ts](apps/api/src/routes/stats.ts) all gained `AND … active = 1`. The `/leaderboard` route gained a `loadActiveLeaderboardRoster` helper and **zero-fills** every active ISA (or `active-roster ∩ isaIds`) with `successful = 0`, `pct_of_target = 0`, `trend_slope = null`, `trend_direction = null`, `sparkline = []` when no first-occurrence rows exist. [`computeIsaPace`](apps/api/src/services/pace.ts) gained `loadActiveRosterForSeed` so chart legends match leaderboard rows. Empty-state copy in [Leaderboard.tsx](apps/web/src/components/Leaderboard.tsx) points at Manage ISAs. Tests: new [leaderboard-zero-fill.test.ts](apps/api/test/leaderboard-zero-fill.test.ts) (active-only roster, intersection with chips, zero-fill shape); flipped/extended assertions in `tag-event-log`, `heatmap`, `quality-funnel`, `reconcile-transfers`, `validation`, and `agent-pace` tests. Verification: `npm --workspace apps/api run test` 223/223 green; `npm run typecheck` clean; `npm run build:web` clean. Production deploy (2026-04-27): Worker version **`18a38e71-9317-4b96-84f2-23db9c425645`**; Pages **`https://89c8353b.fub-isa-web.pages.dev`** (production custom domain `https://isa-web.theperry.group`). Decision: [memory-bank/decisions.md](memory-bank/decisions.md) `2026-04-27: Real-ISA validity for KPI / chart / leaderboard / heatmap / funnel = isas.active = 1` (supersedes the 2026-04-28 roster-only contract). Operator follow-up: open Manage ISAs once and toggle `active = 1` on each real ISA.

- **ISA pace chart attribution + readability (2026-04-27).** Prior-assignee credit for newly added ISA tags in [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts); [`Db.upsertLeadFromPerson`](apps/api/src/services/d1.ts) returns `previousAssignedUserId`; [`GET /api/stats/pace`](apps/api/src/routes/stats.ts) docstring aligned with `tag_event_log`. Chart toggles + top-8 cap in [`TransferPaceChart`](apps/web/src/components/TransferPaceChart.tsx). Vitest 194/194; `npm run typecheck`; web build green. Decision: [memory-bank/decisions.md](memory-bank/decisions.md) `2026-04-27: ISA workflow credit uses prior lead assignee…`.

- **ISA roster KPI alignment (2026-04-28, SUPERSEDED 2026-04-27).** Replaced `joinActiveIsas` / `activeIsasOnly` with roster-scoped joins ([apps/api/src/services/tag-events-log.ts](apps/api/src/services/tag-events-log.ts), [apps/api/src/services/reconcile-transfers.ts](apps/api/src/services/reconcile-transfers.ts), plus pace, heatmap, isa-outcomes, agent-pace, quality-funnel, qa-summary, [apps/api/src/routes/stats.ts](apps/api/src/routes/stats.ts) leaderboard). Vitest 189/189; `npm run typecheck` green at the time. **Superseded** by the 2026-04-27 ISA leaderboard validity fix above (real-ISA contract restored via `isas.active = 1`). Production Worker **`2a340124-4aa6-429b-bcb5-87b5d4c9a52e`** corresponds to the superseded contract.

- **QA summary API + panel + transfer QA filters + production deploy (2026-04-27).**
  Shipped `GET /api/stats/qa-summary` ([apps/api/src/services/qa-summary.ts](apps/api/src/services/qa-summary.ts)),
  [apps/web/src/components/QaSummaryPanel.tsx](apps/web/src/components/QaSummaryPanel.tsx) on the dashboard,
  `qaStatus` on transfer list + CSV ([apps/api/src/routes/stats.ts](apps/api/src/routes/stats.ts)),
  and `isHistoryBootstrapped` / `HISTORY_RETENTION_DAYS` in
  [apps/web/src/lib/historyBootstrapped.ts](apps/web/src/lib/historyBootstrapped.ts) (Leaderboard no longer imports `KpiStrip` for that helper).
  Git: `a4da74f`. Verification before deploy: `npm run typecheck`, `npm run test` (189/189), `npm run build:web`.
  Production: Worker **`b5ff1603-96d1-4a57-91ff-b4415514865a`**, Pages **`https://c3e3b3a4.fub-isa-web.pages.dev`**.

- **Web `getErrorMessage` consistency sweep (2026-04-27, same branch as the full
  audit).** Replaced all remaining `(err as Error).message` usages with
  `getErrorMessage(err)` from [apps/web/src/lib/errors.ts](apps/web/src/lib/errors.ts)
  in Dashboard, Live Feed, both modals (Settings + Manage ISAs), and
  `SettingsProvider` / `useSettings` catch paths (optional follow-up to the
  audit; Cursor plan `optional_geterrormessage_sweep`). Verification: no
  `err as Error` in `apps/web` source; `npm run typecheck` and
  `npm --workspace apps/web run build` clean.

- **Dashboard transfer metric accuracy implementation (2026-04-27, deployed).**
  Plan source:
  [.cursor/plans/dashboard-transfer-metric-fix_3f0addb9.plan.md](.cursor/plans/dashboard-transfer-metric-fix_3f0addb9.plan.md).
  Completed all five todos end-to-end: (1) remote first-occurrence
  baseline finalized (`migrate:remote` clean, backfill applied, sanity
  D1 counts captured for 1-day and 7-day windows), (2) API filter
  contracts aligned (`isaIds` + active-ISA scope now consistent across
  agent pace, acceptance, reconciliation, and quality funnel routes),
  (3) dashboard filter wiring completed (`isaIds` now threaded through
  reconciliation, quality-funnel, and validation calls), (4) validation
  messaging refreshed to current `tag_event_log` semantics, and
  (5) regression coverage expanded (`agent-pace.test.ts` added; funnel,
  reconciliation, summary, heatmap, and validation stubs updated). Full
  verification green: `npm --workspace apps/api run test` (183/183),
  `npm run typecheck`, and `npm run build:web`. Production deploys:
  Worker version `323a973e-c04e-4feb-98b4-75b7c2d9fbed` and Pages alias
  `https://0eac3d54.fub-isa-web.pages.dev`.

- **Auth/settings hardening follow-up (2026-04-26; in `main` / production releases).**
  Verified the two reported bug claims directly, including runtime checks for
  `FAILED_LOGIN_DUMMY_HASH` formatting and SQLite `json_quote(...)` behavior.
  The exact failure modes did not reproduce, but defensive hardening shipped:
  [apps/api/src/lib/cookieAuth.ts](apps/api/src/lib/cookieAuth.ts) now uses a
  shared `formatPbkdf2Record(...)` helper for both real and dummy PBKDF2 records;
  [apps/api/src/services/settings.ts](apps/api/src/services/settings.ts) now
  safely coerces legacy string-encoded scalar settings (`"75"`, `"true"`,
  `"false"`, `"1"`, `"0"`); and
  [apps/api/migrations/0006_settings.sql](apps/api/migrations/0006_settings.sql)
  seeds scalar defaults with explicit JSON literals (`json('60')`,
  `json('false')`). Regression coverage expanded in
  [apps/api/test/cookieAuth.test.ts](apps/api/test/cookieAuth.test.ts) and
  [apps/api/test/settings.test.ts](apps/api/test/settings.test.ts). Verification:
  `npm --workspace apps/api run test -- test/cookieAuth.test.ts test/settings.test.ts`
  (31/31 passing) and `npm --workspace apps/api run typecheck` (clean).

- **Transfer detail CSV export (2026-04-26; in `main` / production releases).**
  Plan source:
  [.cursor/plans/transfer_csv_export_30a2ec44.plan.md](.cursor/plans/transfer_csv_export_30a2ec44.plan.md).
  Added a dedicated `GET /api/stats/transfer-events/export.csv` route in
  [apps/api/src/routes/stats.ts](apps/api/src/routes/stats.ts) with
  shared filter/query hydration (`from`, `to`, optional `status`,
  `isaIds`/`isaId`) and attachment headers
  (`Content-Type: text/csv`, `Content-Disposition`). CSV is one row per
  transfer with transfer/lead/QA columns, `call_count`, and an escaped
  aggregated `calls` summary field. Existing
  `GET /api/stats/transfer-events` behavior remains unchanged (`LIMIT 200`)
  for table stability. Frontend adds
  `api.downloadTransferEventsCsv(...)` in
  [apps/web/src/lib/api.ts](apps/web/src/lib/api.ts) and an `Export CSV`
  button + custom date-range modal in
  [apps/web/src/pages/Dashboard.tsx](apps/web/src/pages/Dashboard.tsx)
  (prefills from the active range, applies current ISA chip filters).
  Added
  [apps/api/test/stats-export.test.ts](apps/api/test/stats-export.test.ts)
  for CSV header/escaping/call-rollup/filter wiring. Verification:
  targeted export tests pass, `npm run typecheck` passes, web build passes.
  At that point the branch had unrelated SQL-mock drift in
  `quality-funnel.test.ts`; that test-harness issue is now resolved and
  full `apps/api` Vitest is green.

- **Metric tag dropdown removed + `/transfers` route tests** (2026-04-27).
  The `RangeControls` "Metric tag" `<select>` only updated `RangeState.tag`
  in React; no dashboard fetch read it (pace/summary/leaderboard/transfer-events
  are canonical per the 2026-04-26 audit). Removed the dead field and the
  unused `api.transfers` client helper; added
  [apps/api/test/stats-transfers.test.ts](apps/api/test/stats-transfers.test.ts)
  to assert `GET /api/stats/transfers` echoes a valid `tag`, falls back to
  `ISA_TRANSFER_SUCCESSFUL` on invalid `tag`, and passes `isaId` into the
  first-occurrence query. Web: `npm --workspace apps/web run typecheck` +
  `build` clean. Also fixed `ReconcileButton` to use `ReconcileResult.isasUpserted`
  (label "Upserted") so `tsc` matches [packages/shared/src/types.ts](packages/shared/src/types.ts).
  At that point this branch still had unrelated stub drift in
  `quality-funnel.test.ts` / `reconcile.test.ts`; that harness drift has
  since been resolved and the full `apps/api` suite is green. New
  transfers tests pass in isolation and in full-suite runs.

- **KPI tile number-alignment fix is live in production** (2026-04-26
  PM, UI-only). All six cards rendered by
  [apps/web/src/components/KpiStrip.tsx](apps/web/src/components/KpiStrip.tsx)
  share the same map, but the long labels (`Transfer Successful`,
  `Attempted (Realtor Unavailable)`, `Transfer Unsuccessful`) wrap to
  two lines while the short ones (`Working`, `Recycled`, `Viewed`)
  stay on one, so the value `<p className="mt-2 text-3xl ...">` was
  starting ~16px higher on the short cards. Reserved a uniform label
  area with `min-h-[2rem]` on the label flex container, set explicit
  `leading-tight` on the label and `leading-none` on the value, and
  added `shrink-0` to the color dot so it never gets squashed when
  the label wraps. Result: all six numbers sit on the same baseline
  regardless of label length. `npm --workspace apps/web run typecheck`
  and `npm --workspace apps/web run build` both clean. The fix landed
  in commit `f96da9b` ("feat(api): add tag event log functionality and
  enhance event handling") and ships in the current production Pages
  deploy — alias `https://0eac3d54.fub-isa-web.pages.dev`, bundle
  `index-cqAr8wXL.js` + `index-CE5JHHGQ.css` on
  `https://isa-web.theperry.group`. Live verification:
  `curl https://isa-web.theperry.group/assets/index-CE5JHHGQ.css | grep min-h`
  returns `.min-h-\[2rem\]{min-height:2rem}`, and the live JS bundle
  contains `min-h-[2rem]`, `leading-tight`, `leading-none`, and
  `shrink-0`. Plan source:
  [.cursor/plans/fix_kpi_number_alignment_e839382d.plan.md](.cursor/plans/fix_kpi_number_alignment_e839382d.plan.md).

- **`tag_event_log` first-application split** (2026-04-26 evening,
  remediation for the user-reported "39 working / 16 recycled / 10
  viewed on a closed Sunday" inflation). Plan source:
  `.cursor/plans/tag_event_log_first-application_3f714047.plan.md`.
  Diagnosis: `tag_events` is enforced one row per `(tag, fub_person_id)`
  by migration `0005`, but every dashboard date-range KPI counted rows
  in it by `occurred_at` as if it were an event log. The closed-Sunday
  inflation came from FUB action plans / drip stages removing an ISA
  tag (`peopleUpdated` → `applyTagRemovalDiff`) and the same automation
  re-adding it (`peopleTagsCreated` → `processPersonTagsChange` →
  `diffNewIsaTags` → `Db.insertTagEvent` with today's `occurred_at`),
  so the row was authentic state but not first-application history.
  - **New table:**
    [apps/api/migrations/0008_tag_event_log.sql](apps/api/migrations/0008_tag_event_log.sql)
    — `tag_event_log (id, tag, fub_person_id, isa_user_id,
    occurred_at, event_id, source, raw_json)` plus
    `idx_tel_tag_person_time`, `idx_tel_tag_time`, `idx_tel_isa_time`,
    and a partial `UNIQUE INDEX uq_tel_event_id ON
    tag_event_log (tag, fub_person_id, event_id) WHERE event_id IS NOT
    NULL` (idempotent against webhook retries without blocking
    legitimate same-(tag, person) events that lack an eventId, eg.
    backfill rows).
  - **Webhook write path:** `Db.appendTagEventLog` in
    [apps/api/src/services/d1.ts](apps/api/src/services/d1.ts)
    (`INSERT … ON CONFLICT DO NOTHING`). `processPersonTagsChange` in
    [apps/api/src/webhooks/handlers.ts](apps/api/src/webhooks/handlers.ts)
    now appends one log row per ISA tag in the incoming webhook's
    `currentTags` set, **regardless of `addedIsaTags` diff** — the diff
    is a `tag_events` optimization, the log wants the truth that "a
    webhook for this (tag, lead) just landed". The function was
    exported for the integration test (see below).
  - **First-occurrence query layer:** New shared service
    [apps/api/src/services/tag-events-log.ts](apps/api/src/services/tag-events-log.ts)
    centralizes the CTE shape `WITH first_occurrence AS (SELECT tag,
    fub_person_id, isa_user_id, MIN(occurred_at) AS first_at FROM
    tag_event_log WHERE tag IN (?, …) GROUP BY tag, fub_person_id)`
    and exposes `computeSummaryCounts`, `computeIsaLeaderboardCounts`,
    `selectFirstOccurrenceRows`, `countFirstOccurrences`,
    `firstOccurrenceCte`, and `buildCteFragment` so every consumer
    builds identical SQL.
  - **Endpoints switched to first-occurrence semantic:**
    - `/api/stats/summary` (the tile counts) →
      `computeSummaryCounts`
    - `/api/stats/leaderboard` per-ISA columns →
      `computeIsaLeaderboardCounts` (preserves `isaIds` filter and the
      active-ISA join)
    - `/api/stats/transfers` bucket aggregation →
      `selectFirstOccurrenceRows` (keeps the existing `bucketKey` +
      Intl bucketing)
    - [apps/api/src/services/pace.ts](apps/api/src/services/pace.ts)
      (`computeIsaPace`) →
      `selectFirstOccurrenceRows`
    - [apps/api/src/services/heatmap.ts](apps/api/src/services/heatmap.ts)
      (`computeHourlyHeatmap`) →
      `selectFirstOccurrenceRows`
    - [apps/api/src/services/reconcile-transfers.ts](apps/api/src/services/reconcile-transfers.ts)
      (ISA-generated totals so the validation panel keeps comparing
      apples-to-apples against `transfer_events`) →
      first-occurrence CTE
  - **Backfill script:** New
    [apps/api/scripts/backfill-tag-event-log.mjs](apps/api/scripts/backfill-tag-event-log.mjs)
    (npm script `backfill:tag-event-log`) is two-phase and idempotent:
    (1) walk `webhook_log` rows where `event = 'peopleTagsCreated'`,
    parse `body_json`, and append every ISA tag on the embedded
    person with `source = 'backfill_webhook_log'` (true historical
    timestamps, recovered up to `WEBHOOK_LOG_RETENTION_DAYS`), then
    (2) for every existing `tag_events` row whose `(tag, fub_person_id)`
    pair is not already represented in the log, append one row with
    `source = 'backfill_tag_events'` and `event_id = NULL` (best-effort
    historical floor; the partial unique skips it). The script was
    refactored into pure helpers (`indexTagEventsByPerson`,
    `indexExistingLog`, `buildWebhookBackfillStatements`,
    `buildTagEventsFallback`) for unit testing, and a bug was fixed
    where the webhook backfill phase was not updating the
    `presentPairs` set, so the fallback phase was double-inserting
    pairs already covered by the webhook backfill (caught by the
    new end-to-end idempotency test below).
  - **UI history-bootstrapped badge:**
    [apps/web/src/components/KpiStrip.tsx](apps/web/src/components/KpiStrip.tsx)
    and
    [apps/web/src/components/Leaderboard.tsx](apps/web/src/components/Leaderboard.tsx)
    now render a small `history-bootstrapped` amber pill when the active
    range's `fromIso` predates the 30-day `HISTORY_RETENTION_DAYS`
    constant. The helper `isHistoryBootstrapped(fromIso, retentionDays?,
    now?)` is exported from `KpiStrip` and reused by the Leaderboard
    so the two surfaces never disagree about whether the range is
    bootstrapped. The badge tooltip explains that counts before the
    cutoff are imported from the current `tag_events.occurred_at` floor
    and may not represent the true first-time application.
    [apps/web/src/pages/Dashboard.tsx](apps/web/src/pages/Dashboard.tsx)
    now wires `range.fromIso` into both components.
  - **Tests:** New unit tests for `buildCteFragment`,
    `computeSummaryCounts`, `computeIsaLeaderboardCounts`,
    `selectFirstOccurrenceRows`, and `countFirstOccurrences`
    (`apps/api/test/tag-event-log.test.ts`); extended
    [apps/api/test/handlers-tags-removed.test.ts](apps/api/test/handlers-tags-removed.test.ts)
    with a remove-then-readd integration scenario that hits a real
    `tag_event_log` and asserts that the first-occurrence count stays
    pinned to the original add (not the readd), so the remediation
    actually closes the user-reported inflation; new
    `apps/api/test/backfill-tag-event-log.test.ts` covering
    `indexTagEventsByPerson`, `indexExistingLog`,
    `buildWebhookBackfillStatements` (single/multi webhooks, bad JSON,
    null event IDs, idempotency), `buildTagEventsFallback` (skip-existing,
    idempotency), and a full end-to-end "second run inserts zero rows"
    case. The downstream D1 mocks in `heatmap.test.ts`,
    `reconcile-transfers.test.ts`, and `validation.test.ts` were
    updated to recognize the new `first_occurrence` CTE shape.
    Worker `npm run -w apps/api test`, `npm run typecheck`, and
    `npm run -w apps/web build` all clean.
  - **Decisions log:** New entry `2026-04-26: tag_events is state,
    tag_event_log is event history, dashboard date-range KPIs read the
    log` covers the architectural split, the backfill provenance
    (`source = 'webhook' | 'backfill_webhook_log' | 'backfill_tag_events'`),
    the partial-unique idempotency boundary, and the
    history-bootstrapped honesty contract.
  - **Historical (superseded):** initial deploy lag before `0008` + backfill; production later
    caught up. Current state is recorded in [memory-bank/progress.md](memory-bank/progress.md).

- **ISA Dashboard audit + enhance pass** (2026-04-26 evening). End-to-end
  rebuild of the chart/leaderboard/funnel pipeline against a single canonical
  "successful live transfer" definition, a single shared settings layer, and
  reconciled cross-side totals. Plan source: `.cursor/plans/isa_dashboard_audit_and_enhance_ec20c998.plan.md`.
  Audit deliverable: [memory-bank/validation-report.md](memory-bank/validation-report.md).
  - **Canonical metric:** ISA-side metrics now route through
    [apps/api/src/services/pace.ts](apps/api/src/services/pace.ts)
    (`computeIsaPace`) — the single source of truth for daily-pace,
    smoothed pace, OLS trend, sparklines, and `pct_of_target`. Agent-side
    metrics route through
    [apps/api/src/services/agent-pace.ts](apps/api/src/services/agent-pace.ts)
    (`computeAgentPace`, `computeAgentAcceptanceRates`). The two sides are
    deliberately different sources (`tag_events` vs resolved
    `transfer_events`); the gap is surfaced via
    [apps/api/src/services/reconcile-transfers.ts](apps/api/src/services/reconcile-transfers.ts)
    + `GET /api/stats/reconciliation`, with the breakdown rendered both as
    a footer on the agent leaderboard and as a section in the new
    validation panel.
  - **Settings layer:** New D1 table `settings` (migration
    `0006_settings.sql`), shared defaults in
    [packages/shared/src/dashboard-config.ts](packages/shared/src/dashboard-config.ts),
    `GET`/`PUT /api/settings` (`apps/api/src/routes/settings.ts`), worker-side
    `loadSettings(env)` resolver
    ([apps/api/src/services/settings.ts](apps/api/src/services/settings.ts)),
    and a `SettingsProvider` + `useSettings()` SPA hook
    ([apps/web/src/lib/settings.tsx](apps/web/src/lib/settings.tsx)) wired
    into a new admin
    [apps/web/src/components/SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx)
    opened from the dashboard header. Every chart, leaderboard, validation
    finding, and funnel stage reads from the same resolved settings object.
  - **Pace chart (Chart 1):** Replaced `TransferChart` with new
    [apps/web/src/components/TransferPaceChart.tsx](apps/web/src/components/TransferPaceChart.tsx).
    Recharts `ComposedChart` with red/yellow/green performance bands keyed
    off the configured thresholds, P25-P75 percentile area across the visible
    ISA set, raw + smoothed + OLS-fit trend lines per ISA, and a team-median
    line + team trend. Hourly/daily granularity drives the X-axis aggregation;
    the Y-axis is always "transfers per day" via `countsToDailyPace`.
    Empty buckets render as gaps, never zeros.
  - **ISA leaderboard (Chart 2):** Extended
    [apps/web/src/components/Leaderboard.tsx](apps/web/src/components/Leaderboard.tsx)
    with `Pace/day`, `% of target`, and `Trend` (arrow + sparkline) columns.
    The sparkline is the smoothed pace from the same `computeIsaPace`
    pipeline that drives the chart, so the leaderboard cannot disagree with
    the chart it sits next to. New
    [apps/web/src/components/TrendSparkline.tsx](apps/web/src/components/TrendSparkline.tsx)
    renders the arrow + tiny SVG polyline.
  - **Agent leaderboard (Chart 3):** Extended
    [apps/web/src/components/AgentReceiveLeaderboard.tsx](apps/web/src/components/AgentReceiveLeaderboard.tsx)
    with `Per day`, `Acceptance`, and `Trend` columns. New reconciliation
    footer pulls `/api/stats/reconciliation` for the same window and shows
    `ISA-generated`, `Agent-received`, `Net mismatch`, `In flight`,
    `Stale unreceived`, `Tagged w/o transfer-event`, and `Received w/o tag`
    so management never has to ask "why don't these two columns agree?"
  - **Hourly heatmap (Chart 4):** New
    [apps/api/src/services/heatmap.ts](apps/api/src/services/heatmap.ts) and
    [apps/web/src/components/HourlyHeatmap.tsx](apps/web/src/components/HourlyHeatmap.tsx).
    Rows = ISAs, columns = hours 0..23 in `APP_TZ` (default
    `America/Denver`); cell value = count, cell triangle = OLS slope sign
    over the range's calendar days. Metric toggle (successful vs touches)
    is a frontend filter; the backend computes both candidates from the
    same `tag_events` table.
  - **Quality funnel (Chart 5):** New 12-stage catalog seeded by migration
    `0007_quality_stage_catalog.sql`; 4 stages backed by live D1 counts
    (`transfer_made`, `connected_to_agent`, `accepted_by_agent`,
    `qualifying_call`), 8 stages render a `Pending FUB ingestion` badge
    with a per-stage `hint` and `source` so the gap is visible instead of
    silently rendered as 0%. Backed by
    [apps/api/src/services/quality-funnel.ts](apps/api/src/services/quality-funnel.ts)
    (`computeQualityFunnel`) + `GET /api/stats/quality-funnel`, surfaced as
    [apps/web/src/components/QualityFunnel.tsx](apps/web/src/components/QualityFunnel.tsx).
  - **Multi-ISA filtering:**
    [apps/web/src/components/RangeControls.tsx](apps/web/src/components/RangeControls.tsx)
    now exposes multi-select chips (`isaIds: number[]`); every chart and
    leaderboard share the same filter via `RangeState`. API routes
    (`/api/stats/pace`, `/api/stats/leaderboard`,
    `/api/stats/transfer-events`, `/api/stats/hourly-heatmap`) accept
    `isaIds=1,2,3`.
  - **Validation panel:** New
    [apps/web/src/components/ValidationPanel.tsx](apps/web/src/components/ValidationPanel.tsx)
    renders below the transfer detail table as a collapsed footer. Pulls
    from a new `GET /api/admin/validation` route
    ([apps/api/src/routes/admin.ts](apps/api/src/routes/admin.ts) +
    [apps/api/src/services/validation.ts](apps/api/src/services/validation.ts))
    and shows: a confirmation statement, the active settings snapshot, the
    live reconciliation report for the window, a per-chart audit section
    with intent + display-truth + formula + caveats per finding, and a
    conflict-resolution log. The same data is exported to
    [memory-bank/validation-report.md](memory-bank/validation-report.md).
  - **Tests:** 24 new vitest cases (138 total, all green):
    [apps/api/test/series.test.ts](apps/api/test/series.test.ts) (16
    cases), [apps/api/test/normalization.test.ts](apps/api/test/normalization.test.ts)
    (18), [apps/api/test/reconcile-transfers.test.ts](apps/api/test/reconcile-transfers.test.ts)
    (6), [apps/api/test/heatmap.test.ts](apps/api/test/heatmap.test.ts)
    (6), [apps/api/test/quality-funnel.test.ts](apps/api/test/quality-funnel.test.ts)
    (6), [apps/api/test/settings.test.ts](apps/api/test/settings.test.ts)
    (8), [apps/api/test/validation.test.ts](apps/api/test/validation.test.ts)
    (4). Worker `npm run typecheck` + `npm run lint` both clean.
  - **Decisions log entries** for the canonical-definition guarantee, the
    settings layer, and the quality-funnel honest-scaffolding choice are
    appended to [memory-bank/decisions.md](memory-bank/decisions.md).
  - **Historical (superseded):** subsequent deploys shipped this pass; see [progress.md](memory-bank/progress.md).

- **Real-time tag-removal handling + dashboard reconcile button** (2026-04-26
  PM, follow-up to the FUB-aligned `tag_events` work below). Closes the two
  remaining gaps from the alignment work — silent removal drift and the
  dashboard's lack of a self-service "match FUB now" button — without burning
  FUB API budget on an always-on cron. New components:
  - **`Db.readStoredTags(personId)` and `Db.applyTagRemovals({ fubPersonId,
    removedIsaTags, newStoredTags })`** in
    [apps/api/src/services/d1.ts](apps/api/src/services/d1.ts).
    `applyTagRemovals` runs a single D1 batch: one `UPDATE leads SET
    tag_state_json = ? WHERE fub_person_id = ?` plus one `DELETE FROM
    tag_events WHERE tag = ? AND fub_person_id = ?` per removed ISA tag, so
    the dashboard count and the stored baseline never observe an
    intermediate-state.
  - **Subtractive-only diff in `handlePeopleUpdated`** (new helper
    `applyTagRemovalDiff` in
    [apps/api/src/webhooks/handlers.ts](apps/api/src/webhooks/handlers.ts)).
    After the existing `upsertLeadProfile(person)` call, we read
    `stored = Db.readStoredTags(personId)`, compute `removed = stored \
    new Set(person.tags ?? [])`, and call `applyTagRemovals` only when
    `removed.length > 0`. The handler **never adds** tags to
    `tag_state_json` — adds remain the sole responsibility of
    `processPersonTagsChange` via `peopleTagsCreated`, preserving the
    2026-04-26 race-protection invariant. FUB does not publish a
    `peopleTagsRemoved` webhook (verified against the
    [Webhooks Guide](https://docs.followupboss.com/reference/webhooks-guide));
    `peopleUpdated` is the documented removal channel.
  - **`FubClient.paginatePeopleByTag(tag, fields)`** in
    [apps/api/src/services/fub.ts](apps/api/src/services/fub.ts) — generic
    `/people?tags=X&fields=...&next=cursor` walker that mirrors the CLI
    script's `paginateTag`, so the in-Worker reconcile and the CLI reconcile
    consume identical FUB inputs.
  - **`reconcileTagEvents(env): Promise<ReconcileResult>`** in new
    [apps/api/src/services/reconcile.ts](apps/api/src/services/reconcile.ts)
    — port of `apps/api/scripts/backfill-tag-events.mjs` for the Worker.
    Snapshots existing D1 state in three parallel `SELECT … all()` calls,
    paginates FUB for every `ISA_TAGS` entry, applies ISA upserts,
    `leads.tag_state_json`-preserving lead upserts, `INSERT INTO tag_events
    … ON CONFLICT(tag, fub_person_id) DO NOTHING`, and ghost deletes via
    chunked `DELETE … WHERE tag = ? AND fub_person_id IN (?,?,?)` batches.
    Chunked ≤50-statement D1 batches keep the run inside the 30-second
    Worker CPU budget.
  - **`POST /api/admin/reconcile-tags`** in new
    [apps/api/src/routes/admin.ts](apps/api/src/routes/admin.ts), mounted
    after the `/api/*` `cookieGuard` in
    [apps/api/src/index.ts](apps/api/src/index.ts) so only authenticated
    dashboard operators can trigger it. Returns
    `{ ok: true, result: ReconcileResult }` synchronously (~30s; idempotent
    on browser timeout via the migration-0005 UNIQUE INDEX).
  - **`api.reconcileTags()`** in
    [apps/web/src/lib/api.ts](apps/web/src/lib/api.ts) and the new
    **`<ReconcileButton />`** component
    ([apps/web/src/components/ReconcileButton.tsx](apps/web/src/components/ReconcileButton.tsx)),
    wired into the dashboard header next to "Manage ISAs" in
    [apps/web/src/pages/Dashboard.tsx](apps/web/src/pages/Dashboard.tsx).
    The button shows a live elapsed-time counter while the run is in
    flight, then a modal panel mirroring the expanded CLI-shaped report
    (2026-04-27+): `tag_event_log` appends, ghost `tag_state_json`
    realignments, `isasUpserted`, and the `tag_events` + lead counters;
    see [memory-bank/progress.md](memory-bank/progress.md) (FUB reconcile + KPI alignment) for the full field list. Shared
    `ReconcileResult` type lives in
    [packages/shared/src/types.ts](packages/shared/src/types.ts).
  - **22 new vitest cases** bring the suite to **74/74**:
    [apps/api/test/handlers-tags-removed.test.ts](apps/api/test/handlers-tags-removed.test.ts)
    covers the subtractive-only diff (single ISA removal, non-ISA removal,
    no-op, race-with-`peopleTagsCreated`, multi-removal, never-adds
    invariant, missing baseline, undefined `person.tags`) and the
    `Db.applyTagRemovals` D1 batch shape; new
    [apps/api/test/reconcile.test.ts](apps/api/test/reconcile.test.ts) drives
    the orchestration through an in-memory D1 stub and a mocked
    `FubClient.paginatePeopleByTag` for insert-missing, ghost-deletion,
    no-op-when-in-sync, idempotency on a second back-to-back run, and the
    `proxyHistogram` accounting.
  - Two earlier optional follow-ups remain **deliberately deferred** with
    explicit revisit criteria in the new decisions entry: an auto-reconcile
    cron (would burn ~28 FUB API calls/hour at 100% `signature_ok`; turn on
    only if `peopleUpdated` drift becomes routine), and historical
    `transfer_events` reconstruction for the 33 pre-webhook
    `ISA_TRANSFER_SUCCESSFUL` events (the dashboard's "Successful transfers
    by ISA" chart sources `tag_events`, which is now FUB-aligned, so the
    count is correct; reconstructing the QA table for events whose
    monitoring window has long since lapsed would require synthesizing
    `monitor_until` / `transferred_to_agent_id` / `qa_status='pending'`).

- **`tag_events` is now FUB-aligned end-to-end** (2026-04-26 PM). Three pieces
  ship together and remove a one-year gap between FUB UI counts and the
  dashboard:
  - Migration `apps/api/migrations/0005_tag_events_unique.sql` collapses
    pre-existing duplicate `(tag, fub_person_id)` rows (3 of them, all on the
    `ISA Webhook Audit` test lead `301635`, caused by concurrent
    `peopleTagsCreated` deliveries reading the same empty `tag_state_json`
    baseline before either committed) and adds `idx_tag_events_tag_person` as
    a `UNIQUE INDEX (tag, fub_person_id)`. Applied to remote D1.
  - `Db.insertTagEvent` (apps/api/src/services/d1.ts) now does
    `INSERT … ON CONFLICT(tag, fub_person_id) DO UPDATE SET occurred_at = excluded.occurred_at, isa_user_id = excluded.isa_user_id, raw_json = excluded.raw_json WHERE excluded.occurred_at > tag_events.occurred_at` so concurrent webhook
    re-fires upgrade the timestamp monotonically forward but a backfill's
    `lastActivity` proxy can never overwrite a real webhook `eventCreated`.
    Worker re-deployed (version `2485dfe4-d652-4fef-9a87-685ec1517173`).
  - New script `apps/api/scripts/backfill-tag-events.mjs` (npm script
    `backfill:tags`) is a true reconcile: insert missing `(tag, person)` pairs
    from FUB into D1 with `ON CONFLICT DO NOTHING`, AND delete "ghost" rows
    where D1 has the pair but FUB no longer reports the lead under that tag
    (one such row showed up after the first run — `(ISA-Viewed, 217300)` was
    captured by webhook then removed in FUB before reconcile). The script
    seeds `leads.tag_state_json` only for new rows or rows still at the `'[]'`
    default (never clobbers a webhook-populated baseline) and upserts unseen
    `isas.fub_user_id`. Defaults to dry-run; `--apply` mutates remote D1,
    `--apply --local` mutates the local dev DB. `tag_events.raw_json` carries
    `{ backfill: true, backfill_source: "lastActivity"|"updated"|"created"|"now", … }`
    on backfill rows for audit history. The generated SQL file
    (`apps/api/scripts/backfill-tag-events.generated.sql`) is excluded by
    `.gitignore` because it contains lead PII.
  - Verified post-reconcile (2026-04-26): `SELECT tag, COUNT(*), COUNT(DISTINCT fub_person_id) FROM tag_events GROUP BY tag` matches FUB
    exactly — `1339` ISA-Working, `592` ISA-Recycle, `455` ISA-Viewed, `33`
    ISA_TRANSFER_SUCCESSFUL, `12` ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE,
    `24` ISA_TRANSFER_UNSUCCESSFUL, with `rows == unique_people` for every
    tag. A second dry-run reports `0` inserts and `0` ghosts to delete, so the
    script is now safe to re-run as a periodic self-healing reconciliation.
  - Known caveat (already documented in the new decisions entry): per-ISA
    attribution on backfilled rows uses the lead's *current* `assignedUserId`
    because FUB has no historical-assignment endpoint. ISAs whose leads have
    all been re-assigned away (eg. Desiree Barbarona at the time of this
    reconcile) will show zero `tag_events` rows attributed to them even though
    they may have applied tags historically. New decisions entry covers the
    full design.
- Locked `/api/*` behind a Worker-side signed-cookie auth (Plan B, replaces the
  briefly-considered Cloudflare Access path). New `apps/api/src/lib/cookieAuth.ts`
  exposes `hashPassword` / `verifyPassword` (PBKDF2-SHA-256, 100k iterations,
  16-byte random salt, 32-byte derived key — Web Crypto only, no new deps),
  `signCookie` / `verifyCookie` (HMAC-SHA-256 over a base64url
  `{ email, exp }` payload), `findUser` (case-insensitive lookup against the
  `AUTH_USERS_JSON` secret), and a `cookieGuard` middleware that mirrors the
  `accessGuard` self-disable shape. `apps/api/src/index.ts` registers
  `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` **before**
  the guard so they remain publicly reachable, then mounts both `accessGuard`
  (kept as a kill-switch, still self-disables on empty `CF_ACCESS_*`) and
  `cookieGuard` on `/api/*`. The login handler always runs PBKDF2 (real or
  dummy hash) to neutralize email-enumeration timing leaks. New
  [apps/api/scripts/hash-password.mjs](apps/api/scripts/hash-password.mjs)
  mints `pbkdf2$100000$<salt-hex>$<hash-hex>` strings locally with `node:crypto`,
  byte-for-byte compatible with the Worker. New
  [apps/api/test/cookieAuth.test.ts](apps/api/test/cookieAuth.test.ts) covers 18
  cases (round-trip + tamper + expiry + malformed-input + `findUser` +
  cookie-header parsing); the full Vitest suite is now 52/52 passing.
- Same-origin routing for the API: added a `[[routes]]` block in
  `apps/api/wrangler.toml` (`pattern = "isa-web.theperry.group/api/*"`,
  `zone_name = "theperry.group"`) and switched
  `apps/web/.env.production` to `VITE_API_BASE_URL=` (empty) so the SPA hits
  `/api/*` relative. Pages's existing `_redirects` 200-proxy keeps the
  `*.pages.dev` fallback same-origin too, so the `auth` cookie flows on both
  hostnames without any CORS or `SameSite=None` games.
- Frontend SPA gate: new
  [apps/web/src/components/AuthGate.tsx](apps/web/src/components/AuthGate.tsx)
  calls `GET /api/auth/me` on mount, renders
  [apps/web/src/components/Login.tsx](apps/web/src/components/Login.tsx) when
  unauthenticated, and exposes a `useAuth()` context with `email` + `signOut()`.
  [apps/web/src/main.tsx](apps/web/src/main.tsx) wraps `<Dashboard/>` in
  `<AuthGate/>`; the dashboard header now shows a small "Sign out" button (with
  the signed-in email as its tooltip). `apps/web/src/lib/api.ts` gained an
  `auth.{login,logout,me}` namespace and sets `credentials: "include"` for
  explicit intent (no-op same-origin).
- `meHandler` and `cookieGuard` both pass through in dev (`ENVIRONMENT !==
  "production"`) and surface a `{ email: "auth-disabled" }` identity in
  production when `AUTH_COOKIE_SECRET` / `AUTH_USERS_JSON` are unset, so a
  misconfigured deploy never traps the SPA on an unsatisfiable login form (a
  `console.warn` boot message at the top of `app.use("/api/*", ...)` makes the
  state visible in `wrangler tail`). `accessGuard` is retained in code as a
  future kill-switch but is not the active gate.
- Added an "Open in Follow Up Boss" link to the Live activity feed and Transfer
  detail rows. The existing source-URL anchor on the lead phone/email (often a
  `zillow.com` listing — populated from FUB `person.sourceUrl`) is preserved
  unchanged; a new tiny external-link icon is rendered next to it pointing at
  `https://theperry2.followupboss.com/2/people/view/{fub_person_id}`. New files
  [apps/web/src/lib/fub.ts](apps/web/src/lib/fub.ts) (single `fubLeadUrl`
  helper) and [apps/web/src/components/FubLeadLink.tsx](apps/web/src/components/FubLeadLink.tsx)
  (inline Lucide-style SVG, no new dependency); inserted in
  [apps/web/src/components/LiveFeed.tsx](apps/web/src/components/LiveFeed.tsx)
  and [apps/web/src/components/TransferTable.tsx](apps/web/src/components/TransferTable.tsx).
  `npm --workspace apps/web run typecheck` passes. UI-only — no API, schema, or
  shared-types changes.
- Closed the ISA-monitoring blindspot pass surfaced by the post-`ISA_TRANSFER_SUCCESSFUL`
  audit:
  - Bug fix: split `Db.upsertLeadFromPerson` so only the `peopleTagsCreated` path
    mutates `leads.tag_state_json`. New sibling `Db.upsertLeadProfile` refreshes
    profile fields without touching the tag-diff baseline; `peopleUpdated`
    (`maybeResolveTransfer`, both branches) and `sweepMonitoring` now call it.
    This removes the race where an out-of-order `peopleUpdated` could push
    `tag_state_json` forward and silently drop the next `tag_events` /
    `transfer_events` insert. Locked in with new
    [apps/api/test/d1-upsert-lead.test.ts](apps/api/test/d1-upsert-lead.test.ts).
  - Ops fix: `apps/api/scripts/register-webhooks.mjs` now prefers
    `FOLLOW_UP_BOSS_OWNER_API_KEY` (FUB `/webhooks` is owner-only) and logs
    `FUB API key kind: owner | standard` at startup so the credential in use
    is obvious.
  - Doc fix: [DEPLOY.md](DEPLOY.md) now has a "Re-deploys after schema changes"
    checklist (commit migration file + `npm run migrate:remote` + verify with
    `PRAGMA table_info` and `git ls-files`) and Troubleshooting bullets for the
    `403 Only the account owner` error and `SQLITE_ERROR: no such column`.
  - Schema-in-git fix: committed previously-untracked
    `apps/api/migrations/0004_transfer_qa_status.sql` (commit `f2f1da7`) so the
    repo matches the already-applied remote D1 schema.
  - Memory bank: four new entries in [memory-bank/decisions.md](memory-bank/decisions.md)
    covering the `tag_state_json` split, the explicitly-declined `peopleUpdated`
    tag-diff fallback (with revisit criteria), the canonical `eventId`-based
    dedupe (citing commit `567616d` for the `tag_events.raw_json` eventId fix),
    and the expected 0-row baseline for `callsCreated` in `webhook_log`.
- Added per-transfer human QA statusing for call audit workflow:
  - D1 migration `0004_transfer_qa_status.sql` adds `qa_status` (`pending` /
    `approved` / `rejected`) and `qa_status_at`.
  - API now exposes QA fields on `/api/stats/transfer-events` and supports
    `PATCH /api/stats/transfer-events/:id/qa-status` with immediate persistence.
  - Dashboard `Transfer detail` rows now include a `Quality review` selector
    that auto-saves on change with optimistic UI updates and error rollback.
  - CORS preflight allowlist includes `PATCH` so cross-origin QA updates from Pages
    are not blocked by the browser.
  - **Migrations applied 2026-04-26**: `npm run migrate:remote` and
    `npm run migrate:local` both ran clean. `wrangler d1 migrations list` reports
    "No migrations to apply!" on remote and local. Confirmed `qa_status` and
    `qa_status_at` columns exist on remote `transfer_events` via `pragma_table_info`.
    No further migration work is needed for QA statusing; the Worker can be
    redeployed safely.
- Merged the standalone `fub-isa-dashboard` repo into this one as a **polyglot monorepo**
  under `apps/api` (Cloudflare Worker, Hono), `apps/web` (Vite + React + Recharts), and
  `packages/shared` (TS types + ISA tag constants). Root npm workspaces, `tsconfig.base.json`,
  and `DEPLOY.md` added; `.gitignore` updated for `node_modules` / `.wrangler` / `.dev.vars` /
  `dist`; consolidated `.env.example` covers both Python SDK and TS dashboard.
- Deployed the **first** Cloudflare stack:
  - Worker → `https://fub-isa-api.tpg-cloudflare.workers.dev` (cron `* * * * *` for
    `sweepMonitoring`, which also probabilistically prunes `webhook_log`).
  - D1 → `fub-isa` (`f8eb1d84-8ddc-4140-9e63-3cc075d4296f`), all migrations applied.
  - Pages → `https://isa-web.theperry.group` (primary, Pages custom domain on
    the `fub-isa-web` project) and `https://fub-isa-web.pages.dev` (fallback,
    same project). Both call the Worker directly via CORS — Pages `_redirects`
    does not support cross-zone proxying, so we baked
    `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` into
    `apps/web/.env.production`. The Worker's `PUBLIC_WEB_ORIGIN="*"` already
    accepts the new origin without any code change.
- Registered FUB webhooks idempotently against the live Worker for `peopleTagsCreated`,
  `peopleUpdated`, `callsCreated` (ids 250 / 251 / 252); initial registration required an
  account-owner API key. The Worker runtime continues to use the sub-user
  `FOLLOW_UP_BOSS_API_KEY` for outbound FUB reads. For owner-only webhook admin (list
  / repair subscriptions), use the local `FOLLOW_UP_BOSS_OWNER_API_KEY` in `apps/api/.env`
  (see **Notes for Next Session** — never commit it).
- **Reconciled the FUB signing model**: the original code keyed HMAC-SHA256 off a
  bespoke `FOLLOW_UP_BOSS_WEBHOOK_SECRET` over the raw body and read `X-FUB-Signature`.
  FUB actually signs `HMAC-SHA256(X-System-Key, base64(rawBody))` and sends the digest
  in the `FUB-Signature` header (per
  [docs](https://docs.followupboss.com/reference/webhooks-guide)). Worker now matches
  that scheme; `FOLLOW_UP_BOSS_WEBHOOK_SECRET` is deprecated.
- Verified end-to-end with real FUB traffic: 23 webhooks received, **all 23**
  `signature_ok=1`, two ISA tags persisted (`ISA-Viewed`, `ISA-Working`),
  `/api/events/recent` returns the events fully enriched (ISA name, lead phone,
  email, source, lead URL), `/api/stats/summary` reflects the live counts, and
  `/api/isas` auto-discovered the active ISA roster.
- Cloudflare Access / Zero Trust is **declined** (not deferred): `accessGuard`
  self-disables when `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are empty (which
  they are in `apps/api/wrangler.toml` `[vars]`); the active gate is now
  `cookieGuard` (see the new 2026-04-26 cookie-auth decisions entry). The
  middleware is retained in code as a future kill-switch.

## Immediate Next Step

ISA leaderboard validity fix is live (Worker `18a38e71-9317-4b96-84f2-23db9c425645`, Pages `https://89c8353b.fub-isa-web.pages.dev`). Operator follow-up:

1. Open **Manage ISAs** at `https://isa-web.theperry.group` once and toggle `active = 1` on each real ISA — auto-upserts (receiving agents, sync placeholders) stay `active = 0` and disappear from the dashboard. If the leaderboard is empty post-deploy, that is the diagnosis: no curated active ISAs.
2. Spot-check that leaderboard rows reconcile with the **ISA Live Transfer Pace** chart for the same chip selection and date range; confirm no receiving-agent / non-ISA rows appear.

After validation, pick the next product task from the numbered **Optional work** list in [memory-bank/progress.md](memory-bank/progress.md) (or continue Python SDK work as needed). If `upstream` (`theperrygroup/follow-up-boss`) should mirror `main`, open a PR or merge there separately.

Lockout recovery / credential rotation playbook (use any time):

1. Mint a fresh hash locally (zsh-correct form):
   ```
   read -rs "PW?Password for <email>: "; echo
   node apps/api/scripts/hash-password.mjs "$PW"
   unset PW
   ```
2. Re-push the full user list (JSON of `{ email, passwordHash }` records;
   wrangler overwrites the existing secret):
   ```
   printf '%s' '[{"email":"...","passwordHash":"pbkdf2$..."}]' \
     | npx --workspace apps/api wrangler secret put AUTH_USERS_JSON
   ```
3. To rotate the cookie-signing key (invalidates every active session):
   ```
   openssl rand -hex 32 | npx --workspace apps/api wrangler secret put AUTH_COOKIE_SECRET
   ```
4. Soft-disable the gate without rolling back the deploy (everyone gets in):
   ```
   npx --workspace apps/api wrangler secret delete AUTH_COOKIE_SECRET
   ```
   `cookieGuard` self-disables on empty secret with a `Cookie auth disabled`
   boot warning visible in `wrangler tail`.

## Open Questions

- v1 user provisioning resolved 2026-04-26 PM: `AUTH_USERS_JSON` contains
  separate records for `john@theperry.group` and `john.barry@theperry.group`
  with **different** PBKDF2 hashes (different passwords each). Caterina was
  intentionally skipped at this round; add her by re-running the
  `wrangler secret put AUTH_USERS_JSON` command with a three-record JSON
  array when ready. `findUser` is case-insensitive on the email key.
- AI UI, hardening v2 (self-service password reset, see
  [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md)),
  and the optional Worker custom domain on `theperry.group` are tracked as
  separate post-merge follow-ups. Cloudflare Access is declined per the
  2026-04-26 decisions entry.

## Notes for Next Session

- **`origin`:** [johnbarry-tpg/Project_Hephaestus](https://github.com/johnbarry-tpg/Project_Hephaestus) (private; renamed from `follow-up-boss`) — default `git push` / `git pull`.
- **`upstream`:** [theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss) — use `git fetch upstream` and merge or PR when syncing with the org copy.
- README and `pyproject.toml` URLs still point at **theperrygroup/follow-up-boss** (public package metadata); change only if you intentionally want PyPI/docs to reference the personal repo.
- Internal codename remains **Hephaestus**; PyPI name remains **follow-up-boss**.
- Dashboard live URLs:
  - API / Worker: `https://fub-isa-api.tpg-cloudflare.workers.dev`
  - Web / Pages: `https://isa-web.theperry.group` (primary, custom domain) and
    `https://fub-isa-web.pages.dev` (fallback, same Pages project)
- Dashboard secrets stored in the Worker (`wrangler secret list` for current names):
  `FOLLOW_UP_BOSS_API_KEY`, `FOLLOW_UP_BOSS_X_SYSTEM_KEY`, plus
  `AUTH_COOKIE_SECRET` and `AUTH_USERS_JSON` (2026-04-26 cookie-auth decision).
  The legacy `FOLLOW_UP_BOSS_WEBHOOK_SECRET` is deprecated; remove anytime with
  `npx --workspace apps/api wrangler secret delete FOLLOW_UP_BOSS_WEBHOOK_SECRET`
  (not a numbered roadmap item — cleanup only).
- Owner-level FUB API key is now stored locally in `apps/api/.env` as
  `FOLLOW_UP_BOSS_OWNER_API_KEY` for owner-only webhook administration and audits
  (e.g. listing/repairing webhook subscriptions). Do not commit this secret.
- FUB webhook ids: `peopleTagsCreated=250`, `peopleUpdated=251`, `callsCreated=252`.
