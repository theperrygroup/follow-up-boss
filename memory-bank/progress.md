# Progress

**Codename:** Hephaestus

## Done

- [x] **Git / GitHub sync (2026-05-25):** **`origin`** → **`Project_Hephaestus`**; committed memory-bank deploy log + remote ADR (**`f99f2ea`**); pushed **`origin/main`**. Recreated fork **`johnbarry-tpg/follow-up-boss`** + opened org PR [#1](https://github.com/theperrygroup/follow-up-boss/pull/1).

- [x] **Full Cloudflare production deploy + verification (2026-05-21):** Git **`52524b2`**. Preflight: **`npm ci`**; typecheck; API Vitest **490**; web **52**; pytest **183**. **`npm run migrate:remote`** — no pending (**0020** already on remote; five **`janus_*`** tables verified). **`npm run deploy:api`** → **`9afddaaa-e170-4aad-ad92-72b86c955ba4`**. **`npm run build:web`** + **`npm run deploy:web`** (export **`CLOUDFLARE_*`** from **`apps/api/.env`**) → **`https://19eda46e.fub-isa-web.pages.dev`** / **`https://isa-web.theperry.group`**. Re-attribution backfill dry-run **0**. Smoke: **`/healthz`** **200**; protected **`/api/*`** **401** without cookie; authed core + stats + manager + Janus routes **200**; SPA **200**. **Operator:** browser pass on live-activity / Manage ISAs / manage-janus / handoff-workback.

- [x] **GitHub sync + Janus runtime (2026-05-20):** Committed/pushed runbooks MCP operator section (**`1ab810b`**). Removed stray **`.coverage 3`**. **`npm run migrate:remote`** applied **`0020_janus_ingest.sql`**; **`npm run deploy:api`** → **`4c775842-8b05-4bf0-91e3-e76cd8d22071`**. Superseded by **2026-05-21** full deploy above for current Worker/Pages versions.

- [x] **Manage Janus admin page SPA (2026-05-20):** [`ManageJanusPage.tsx`](apps/web/src/pages/ManageJanusPage.tsx) at `/manage-janus` — [`JanusSetupCard`](apps/web/src/components/janus/JanusSetupCard.tsx), create + token reveal, live-today strip, [`JanusAgentTable`](apps/web/src/components/janus/JanusAgentTable.tsx) (rotate/revoke/details), `api.janus.*` in [`api.ts`](apps/web/src/lib/api.ts), [`janusSetup.ts`](apps/web/src/lib/janusSetup.ts). Nav in [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx). Vitest **5** in [`ManageJanusPage.test.tsx`](apps/web/src/pages/ManageJanusPage.test.tsx). Pages-only deploy after Worker + migration **0020** are live.
- [x] **Manage Janus operator user guide (2026-05-20):** [`docs/manage-janus-user-guide.md`](docs/manage-janus-user-guide.md) — portal onboarding, credential generation, rotate/revoke, troubleshooting; hub row in [`docs/README.md`](docs/README.md).
- [x] **Webhook + Janus integration guide (2026-05-20):** [`docs/webhook-and-janus-integration-guide.md`](docs/webhook-and-janus-integration-guide.md) — FUB `/webhooks/*` registration/signing/events, Janus sync/admin/read APIs, auth comparison, deploy checklist; hub row in [`docs/README.md`](docs/README.md).

- [x] **Janus extension ingest backend (2026-05-20):** New `/api/janus/*` Hono sub-router ([`router.ts`](../apps/api/src/janus/router.ts)) mounted **before** the global `cookieGuard` in [`apps/api/src/index.ts`](../apps/api/src/index.ts) so per-ISA Bearer auth on `POST /api/janus/sync` (Chrome MV3 service worker can't send dashboard cookies cross-origin). Cookie-authed admin (`/api/janus/agents` create/rotate/revoke/list) + read (`/api/agents/live`, `/api/agents/:agentId`) endpoints. D1 migration [`0020_janus_ingest.sql`](../apps/api/migrations/0020_janus_ingest.sql) — `janus_agents`, `janus_agent_keys` (SHA-256 hash + 12-char prefix, plaintext returned **once** at create/rotate), `janus_snapshots_latest`, `janus_snapshots_history` (PK `(agent_id, sync_timestamp)` for idempotent replays), `janus_sync_log` (audit). Sync handler synchronously upserts `latest`, defers history `INSERT OR IGNORE` + `last_seen_at` + audit log to `c.executionCtx.waitUntil(...)`. Validator [`validate.ts`](../apps/api/src/janus/validate.ts) is hand-rolled (no Zod dep); single source of validation truth for the frozen v1.12.1 contract. Shared types in [`packages/shared/src/janus.ts`](../packages/shared/src/janus.ts) (`JanusSyncPayload`, `JanusAgentPublic`, `JanusAgentLive`, `JANUS_LOG_ACTIONS`, `JANUS_SESSION_STATUSES`) re-exported from `@fub-isa/shared` and `@fub-isa/shared/janus`. Daily retention [`janusRetention.ts`](../apps/api/src/cron/janusRetention.ts) (30-day window) piggybacks on existing `0 12 * * *` cron slot — never deletes agents/keys/latest. **Tests:** 42 new Vitest cases under `apps/api/test/janus-*.test.ts` + helper [`janus-mock-d1.ts`](../apps/api/test/janus-mock-d1.ts) — validator (15), auth (6), sync happy + idempotency + latest upsert + audit (6), admin CRUD + plaintext-once + rotate-then-old-key-401 (7), read endpoints + 30-row history + sort (4), retention preserves agents/keys/latest (2), auth-split rejection + **2 full-Worker production-env cases** that lock the mount-order invariant (`/sync` survives global `cookieGuard`; `/api/janus/agents` 401s without cookie). API Vitest **489** total (was 447), **0** regressions; **`npm run typecheck`** clean. ADR [`decisions.md`](decisions.md) 2026-05-20. **Production:** **`npm run migrate:remote`** applied **`0020`**; **`npm run deploy:api`** → **`4c775842-8b05-4bf0-91e3-e76cd8d22071`**. Extension **`host_permissions`** bump still out of repo.

- [x] **Live ISA filter + departed roster retention (2026-05-19):** D1 [`0019_isas_departed.sql`](apps/api/migrations/0019_isas_departed.sql). API [`events.ts`](apps/api/src/routes/events.ts) `?isaUserIds=` + `i.departed_at IS NULL`; [`isas.ts`](apps/api/src/routes/isas.ts) `departed_at` on PUT, default list excludes departed, `GET /api/isas/activation-hints`. Web [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) multi-select ISA chips + `?isa=` URL; [`ManageIsasModal.tsx`](apps/web/src/components/ManageIsasModal.tsx) Current/Departed/Hidden/All + mark departed/restore + activation hints. Tests: [`events.test.ts`](apps/api/test/events.test.ts), [`isas.test.ts`](apps/api/test/isas.test.ts), [`ManageIsasModal.test.tsx`](apps/web/src/components/ManageIsasModal.test.tsx), [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx). API Vitest **447**; web **47**. Production deploy (re-verify): **`npm ci`** + typecheck + tests; migrate:remote no pending; api **`895b34a0-ef5a-4e69-ac42-e8042a12ab38`**; backfill re-attribution dry-run **0**; Pages **`32b2dc13`** / **`https://isa-web.theperry.group`**. Smoke: `/healthz` **200**; protected `/api/*` **401**; SPA **200**.

- [x] **Live activity tag_events re-attribution + deploy (2026-05-19):** Roland Mapalad (FUB user **428**) showed 0 rows on Live activity because [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts) only called `Db.insertTagEvent` for newly-added ISA tags; snapshot-only observations on leads previously tagged by another ISA never refreshed `tag_events.isa_user_id`, so the Live activity `INNER JOIN isas active = 1` kept hiding the new ISA's work. Handler now upserts `tag_events` for every current ISA tag with current-assignee credit (ON CONFLICT `WHERE excluded.occurred_at > tag_events.occurred_at` guards stale replays); `openTransferEvent` stays gated on `addedIsaTags`. One-time backfill [`backfill-tag-events-reattribute.mjs`](apps/api/scripts/backfill-tag-events-reattribute.mjs) re-stamps existing rows from latest `tag_event_log`. Tests: [`handlers-tags-reattribute.test.ts`](apps/api/test/handlers-tags-reattribute.test.ts) (6), [`backfill-tag-events-reattribute.test.ts`](apps/api/test/backfill-tag-events-reattribute.test.ts) (7); API Vitest **438** total; web **43**. **`npm run deploy:api`** → version **`6b16b785-864e-4191-9ecd-0ca1a86177a7`**. Production backfill applied **103** UPDATEs (Roland **1**; users **335**/**386**/**420** also affected); second dry-run **0** candidates (idempotent). Smoke: `/healthz` **200**; `/api/events/recent` no-cookie **401**; D1 confirms lead **288657** now attributed to **Roland Mapalad** on the active feed.

- [x] **Cloudflare production sync (2026-05-18):** **`npm run migrate:remote`** — no pending migrations (remote **`0018`** verified). **`npm run deploy:api`** → **`fub-isa-api`** version **`571df3f8-1f1b-4488-b480-309511081bfc`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://0d122c67.fub-isa-web.pages.dev`** / **`https://isa-web.theperry.group`** (Source **`b252af2`**). Preflight: **`npm run typecheck`**; API Vitest **425**; web **43**; pytest **183**. Smoke: **`/healthz`** **200**; protected **`/api/*`** **401** without cookie; SPA **200**; bundle includes Handoff Workback insights strings. Git **`b252af2`**. **Operator:** logged-in pass on **`/handoff-workback`** + **`/live-activity`**.

- [x] **CI — Python 3.8 matrix restore (2026-05-18):** Cap **`setuptools<82`** in [`pyproject.toml`](../pyproject.toml) `build-system` (setuptools 82 requires 3.9+). PEP 508 markers on runtime **`requests`** / **`python-dotenv`** and **`[dev]`** (3.8: `pytest<8.4`, `pytest-cov<7`; lint tools 3.9+ only). Fixes Actions run **26038344561** `pip install -e ".[dev]"` failure. Local **`pytest -q`** **183** passed; **`npm run typecheck`** + **`npm test`** **425**.

- [x] **ISA Dashboard — Agent work-back routing insights (2026-05-16):** [`HandoffWorkbackAgentInsights.tsx`](apps/web/src/pages/handoff-workback/HandoffWorkbackAgentInsights.tsx) scatter + outcome stack + guardrails; page integration; Vitest **6** HandoffWorkback tests. **`npm run typecheck`**.

- [x] **Docs — Documentation audit script + CI wiring (2026-05-16):** [`scripts/audit-documentation.mjs`](../scripts/audit-documentation.mjs) (tiered scan, `memory-bank/documentation-audit-*.md`); root **`npm run docs:audit`** / **`docs:check`**; [`docs/runbooks/documentation-audit.md`](../docs/runbooks/documentation-audit.md) + [`docs/README.md`](../docs/README.md) hub + [`docs/runbooks.md`](../docs/runbooks.md); [`docs/patterns/zero-assumption-documentation.md`](../docs/patterns/zero-assumption-documentation.md) Enforcement subsection; [`CONTRIBUTING.md`](../CONTRIBUTING.md) checklist; [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) step with **`continue-on-error: true`** until Tier 1 ratchet complete.

- [x] **Cloudflare production deploy (2026-05-15, post Handoff Workback recalibration):** **`npm run migrate:remote`** — no pending migrations. **`npm run deploy:api`** → **`fub-isa-api`** version **`4392f98a-147d-4020-bcc7-d643f3a8fe15`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://e11f41ce.fub-isa-web.pages.dev`** / **`https://isa-web.theperry.group`**. Preflight **`npm run typecheck`**; API Vitest **425**; web **39**. Smoke: **`/healthz`** **200** JSON; same-origin **`/api/auth/me`** and **`/api/stats/handoff-agent-workback`** no cookie **401**; SPA **`/`** **200**.

- [x] **ISA Dashboard — Handoff Workback full recalibration (2026-05-15):** Funnel stage 2 + receiving-agent resolution parity ([`transfer-handoff-funnel.ts`](apps/api/src/services/transfer-handoff-funnel.ts)); work-back **schema v3** ([`handoff-agent-workback.ts`](apps/api/src/services/handoff-agent-workback.ts)) — diagnostics, dual medians, linear P90, unresolved row rollups; Vitest [`handoff-agent-workback.test.ts`](apps/api/test/handoff-agent-workback.test.ts), [`transfer-handoff-funnel.test.ts`](apps/api/test/transfer-handoff-funnel.test.ts). SPA [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx) + [`HandoffWorkbackDiagnosticsPanel.tsx`](apps/web/src/pages/handoff-workback/HandoffWorkbackDiagnosticsPanel.tsx); [`HandoffWorkbackPage.test.tsx`](apps/web/src/pages/HandoffWorkbackPage.test.tsx). Doc [`docs/handoff-workback.md`](docs/handoff-workback.md) + links from [`docs/README.md`](docs/README.md), [`docs/architecture.md`](docs/architecture.md), [`DEPLOY.md`](DEPLOY.md), [`README.md`](README.md). ADR [`decisions.md`](memory-bank/decisions.md). **`npm run typecheck`**; targeted API + web Vitest per activeContext.

- [x] **Docs — Zero-assumption documentation doctrine + baseline headers (2026-05-15):** Pattern doc [`docs/patterns/zero-assumption-documentation.md`](../docs/patterns/zero-assumption-documentation.md); [`docs/README.md`](../docs/README.md) hub link; [`.cursorrules`](../.cursorrules); ADR [`decisions.md`](decisions.md). `TODO[Hephaestus-docs]:` marker normalization (Python stubs, `tasks/endpoint_tasks.md`, docs verify comments). `@file` / SQL `-- @file` headers on `packages/shared`, `apps/api/src`+`test`+`scripts`, `apps/web/src`+Vite/PostCSS/Tailwind config, `follow_up_boss`+`tests`+root `scripts`, D1 migrations. **`npm run typecheck`**; API Vitest **418**; web Vitest **37**; pytest default **183** passed.

- [x] **ISA Dashboard — ISA Communication Volume star tooltips (2026-05-15):** [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) — section **`PlainInfoTooltip`** + per-star **`title`** via **`channelStarTitle`**; [`IsaCommunicationVolume.test.tsx`](apps/web/src/components/IsaCommunicationVolume.test.tsx) mock + two-ISA star assertion (**6** tests). **`npm run typecheck`**; **`npm --workspace apps/web run test -- IsaCommunicationVolume`**.

- [x] **ISA Dashboard — Agent work-back audit (2026-05-15):** [`handoff-agent-workback.ts`](apps/api/src/services/handoff-agent-workback.ts) — fix **`by_agent.median_sec_to_first_outbound`** (populate **`AgentAgg.deltas`**); Vitest [`handoff-agent-workback.test.ts`](apps/api/test/handoff-agent-workback.test.ts). [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx) — **`PlainInfoTooltip`**, dual-horizon labeling, extra summary + agent columns, CSV export, unresolved banner, funnel link. **`npm run typecheck`**; API handoff-workback Vitest **5**; web Vitest **36**. ADR **`decisions.md` 2026-05-15** (display contract).

- [x] **ISA Live activity — Coaching by ISA from D1 lookback (2026-05-15):** Worker **`GET /api/stats/isa-coaching-summaries`** + [`isa-coaching-summaries.ts`](apps/api/src/services/isa-coaching-summaries.ts); Vitest [`isa-coaching-summaries.test.ts`](apps/api/test/isa-coaching-summaries.test.ts). Web [`api.ts`](apps/web/src/lib/api.ts) **`isaCoachingSummaries`**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) server-driven coaching cards + post-save refresh; [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) copy; [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx) (**5**). [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) Tooltip prop typing for strict **`tsc -b`**. **`npm run typecheck`**; **`npm run deploy:api`** → version **`d8f0a972-2c58-40dc-bd1f-5306903f5422`**; **`npm run build:web`** + **`npm run deploy:web`** → **`https://3e553e3b.fub-isa-web.pages.dev`**. Production smoke: **`/healthz`** **200**; **`/api/stats/isa-coaching-summaries`** no cookie **401**; SPA **`/`** **200**. ADR **`decisions.md`**. Git **`f77f840`**.

- [x] **ISA Live activity — 30s–<90s outbound `callFilter` + UI (2026-05-15):** [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts) **`RECENT_EVENTS_OUTBOUND_30_90_*`**; [`events.ts`](apps/api/src/routes/events.ts) **`callFilter=outbound_30_90`**; [`events.test.ts`](apps/api/test/events.test.ts) bind-order + filter tests. Web [`api.ts`](apps/web/src/lib/api.ts) **`RecentEventsCallFilter`**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) mutex checkboxes + **`recentEventsCallFilterParam`**. **`npm --workspace apps/api run typecheck`**; **`npm --workspace apps/api run test -- events.test.ts`** (**25**); **`npm --workspace apps/web run test -- src/components/LiveFeed.test.tsx`** (**4**). ADR **`decisions.md`**. **Deploy:** **`npm run deploy:api`** + web build/Pages for prod.

- [x] **ISA Live activity — infinite scroll re-observe (2026-05-15):** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) — **`feedScrollObserverRef`** + post-**`loadMore`** **`unobserve`/`observe`** sentinel (double **rAF**) when more pages remain; [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx) chained-pagination regression with stub **`IntersectionObserver`**. **`npm run typecheck`**; **`npm --workspace apps/web run test -- src/components/LiveFeed.test.tsx`** (**4**). **Pages:** **`npm run build:web`** + **`npm run deploy:web`** → **`https://8baf1a91.fub-isa-web.pages.dev`** / **`https://isa-web.theperry.group`**. Git **`d2bdfdd`**.

- [x] **Cloudflare deploy — Worker + Pages refresh (2026-05-13, 6ca2725):** **`npm run migrate:remote`** — no pending migrations. **`npm run deploy:api`** → **`fub-isa-api`** version **`bfcab34b-0c16-4359-bcd4-bc0216be1027`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://a417c3df.fub-isa-web.pages.dev`**. Preflight: **`npm ci`**; **`npm run typecheck`**; API **412**; web **34**. Smoke: Worker **`/healthz`** **200** JSON; **`isa-web.theperry.group/api/auth/me`** **401** without cookie.

- [x] **ISA Dashboard — suspicious-only `complete` + drawer label (2026-05-13):** [`isCallAuditPersistComplete`](packages/shared/src/call-audit-score.ts); [`call-audits.ts`](apps/api/src/routes/call-audits.ts) PUT uses zero-metric base when suspicious + valid reason without full Likerts; [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx) drops **Score breakdown** heading + banner copy; [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) incomplete-score hint when suspicious (including complete-without-Likerts). **`npm run typecheck`**; API **412**; web **34**. ADR [`decisions.md`](memory-bank/decisions.md).

- [x] **Cloudflare deploy — Worker + Pages refresh (2026-05-13):** **`npm run migrate:remote`** — no pending migrations. **`npm run deploy:api`** → **`fub-isa-api`** version **`ef15a760-e107-41d6-a170-4959e114ab29`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://c1302ba6.fub-isa-web.pages.dev`**. Preflight: **`npm ci`**; **`npm run typecheck`**; API **411**; web **34**. Smoke: Worker **`/healthz`** **200** JSON; same-origin **`/api/auth/me`**, **`POST /api/call-audits/batch`**, **`GET /api/stats/suspicious-activity-summary`** without cookie **401**. Git **`0d8b9cb`**.

- [x] **Cloudflare deploy — D1 0018 Transition Quality + Worker/Pages (2026-05-13):** **`npm run migrate:remote`** applied **`0018_call_audits_transition_quality.sql`**; verified remote **`call_audits`** DDL includes **`score_transition_quality`**. **`npm run deploy:api`** → **`fub-isa-api`** version **`a57aaffc-6800-415c-9940-592348bb495c`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://2fc5f5a7.fub-isa-web.pages.dev`**. Preflight: **`npm ci`**; **`npm run typecheck`**; API **411**; web **34**. Smoke: Worker **`/healthz`** **200** JSON; **`isa-web.theperry.group/api/auth/me`** **401**; **`isa-web.theperry.group/healthz`** serves SPA HTML (documented in **`activeContext.md`**). Git **`41d3746`**. **Manual:** browser pass on Transition Quality audit + suspicious summary.

- [x] **ISA Dashboard — Transition Quality, draft suspicious, recency (2026-05-13):** Five-metric shared scoring ([`call-audit-score.ts`](packages/shared/src/call-audit-score.ts)), recency helpers ([`call-audit-recency.ts`](packages/shared/src/call-audit-recency.ts)), package export **`./call-audit-recency`**. D1 [`0018_call_audits_transition_quality.sql`](apps/api/migrations/0018_call_audits_transition_quality.sql). API [`call-audits.ts`](apps/api/src/routes/call-audits.ts) transition columns + draft suspicious + batch **30d** pressure; [`stats.ts`](apps/api/src/routes/stats.ts) suspicious summary pressure + CSV columns. Web [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx), [`callAuditSummary.ts`](apps/web/src/lib/callAuditSummary.ts), [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx), [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx), [`api.ts`](apps/web/src/lib/api.ts), [`SuspiciousActivitySummaryCard.tsx`](apps/web/src/components/SuspiciousActivitySummaryCard.tsx). Tests: [`call-audit-score.test.ts`](apps/api/test/call-audit-score.test.ts), [`call-audits.test.ts`](apps/api/test/call-audits.test.ts), [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts). Root [`.npmrc`](.npmrc) **`install-strategy=nested`** for workspace **`tsc`**. **`npm run typecheck`**; API Vitest **411**; web **34**. ADR **`decisions.md`**. **Deploy:** **`npm run migrate:remote`** for **`0018`** before Worker that SELECTs **`score_transition_quality`**.

- [x] **Cloudflare deploy — suspicious call audits + D1 0017 (2026-05-14):** **`npm run migrate:remote`** applied **`0017_call_audits_suspicious.sql`**; verified remote **`d1_migrations`** and **`call_audits`** columns. **`npm run deploy:api`** → **`fub-isa-api`** version **`1bc43bc6-88cb-4414-81ec-9ece9f3fab72`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://41d15337.fub-isa-web.pages.dev`**. Preflight: **`npm run typecheck`**; API Vitest **411**; web **34** with **`npx vitest run --maxWorkers=2`** from **`apps/web`**. Smoke: **`/healthz`** **200**; **`/api/auth/me`** **401**; **`/`** **200**; **`POST /api/call-audits/batch`** no cookie **401**; **`GET /api/stats/suspicious-activity-summary`** no cookie **401**. Git **`285bed0`**. Operator: logged-in UI pass on suspicious card + audit drawer + export.

- [x] **ISA Dashboard — remove QA summary + transfer detail (2026-05-14):** [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) no longer renders QA roll-up, transfer-events table, in-page TE backfill, or transfer-events CSV export; initial load omits **`transferEvents`** / **`qaSummary`**. Removed [`QaSummaryPanel.tsx`](apps/web/src/components/QaSummaryPanel.tsx), [`TransferTable.tsx`](apps/web/src/components/TransferTable.tsx), [`BackfillTransferEventsButton.tsx`](apps/web/src/components/BackfillTransferEventsButton.tsx). [`FubLeadLink.tsx`](apps/web/src/components/FubLeadLink.tsx) remains mounted from [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx). **`cd apps/web && npx tsc -b --noEmit`** green. ADR: [`decisions.md`](memory-bank/decisions.md) 2026-04-30 TE backfill entry updated (SPA control removed).

- [x] **ISA Live activity — coaching header: all roster ISAs + grid (2026-05-13):** [`callAuditSummary.ts`](apps/web/src/lib/callAuditSummary.ts) — `buildIsaCoachingCardsForRoster`, `countRowsByIsaUserId`, `IsaCoachingCard`; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) loads **`api.isas()`** (active roster) and passes merged cards + lead counts; [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) — responsive **`auto-fit`** grid, placeholder cards (“No audits yet”), per-ISA “leads in current list”. [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx) **`draftFromRow`** extended for current **`CallAuditApiResponse`** (suspicious / subject fields). Tests: [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts), [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx) (`api.isas` mock + assertions). **`npm run typecheck`**; focused Vitest **`LiveFeed` + `callAuditSummary`**.

- [x] **Cloudflare deploy — Call QA v2 + D1 six metrics (2026-05-14):** **`npm run migrate:remote`** applied **`0015_call_audits.sql`** + **`0016_call_audits_six_metrics.sql`**; verified **`d1_migrations`** and **`call_audits`** schema (six Likert columns). **`npm run deploy:api`** → **`fub-isa-api`** version **`9e2fbc0e-a593-47a8-9219-77bc415d00d8`**. **`npm run build:web`** + **`npm run deploy:web`** → **`https://7cc47699.fub-isa-web.pages.dev`**. Preflight: **`npm run typecheck`**; API call-audit Vitest **12**; web **30** with **`npx vitest run --maxWorkers=2`**. Smoke: **`/healthz`** **200**; **`/api/auth/me`** **401**; **`/`** **200**; **`POST /api/call-audits/batch`** no cookie **401**. Git **`e683228`**.

- [x] **ISA Dashboard — Call QA v2 + coaching header + pace layout (2026-05-14):** D1 [`0016_call_audits_six_metrics.sql`](apps/api/migrations/0016_call_audits_six_metrics.sql); shared [`call-audit-score.ts`](packages/shared/src/call-audit-score.ts); API [`call-audits.ts`](apps/api/src/routes/call-audits.ts); Vitest [`call-audits.test.ts`](apps/api/test/call-audits.test.ts), [`call-audit-score.test.ts`](apps/api/test/call-audit-score.test.ts). Web [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx), [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx), [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx), [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx), [`callAuditSummary.ts`](apps/web/src/lib/callAuditSummary.ts), [`api.ts`](apps/web/src/lib/api.ts), [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts). **`npm run typecheck`**; API targeted Vitest **12**; web Vitest **30**. ADR **`decisions.md` 2026-05-14**. **Deploy:** **`npm run migrate:remote`** before Worker.

- [x] **Stop tracking `coverage.xml` (2026-05-13):** Added **`coverage.xml`** to [`.gitignore`](.gitignore) (pytest-cov **`--cov-report=xml`** default at repo root; **`coverage/`** only ignores a directory). **`git rm --cached coverage.xml`**; commit **`chore(Hephaestus): stop tracking pytest coverage.xml`**.

- [x] **Tailwind v4 CSS entry fix (2026-05-13):** Replaced removed **`@tailwind`** directives with **`@import "tailwindcss"`** + **`@config "../../tailwind.config.js"`** in [`apps/web/src/styles/index.css`](apps/web/src/styles/index.css); **`body`** **`font-family: var(--font-sans)`**. Restores utility CSS + Preflight for the ISA dashboard. **`npm run typecheck`**; **`npm --workspace apps/web run build`**; web Vitest **30**. ADR **`decisions.md`**.

- [x] **Cloudflare Pages deploy + live CSS smoke (2026-05-13, post Tailwind entry fix):** **`npm run build:web`** + **`npm run deploy:web`** → **`https://c540a80c.fub-isa-web.pages.dev`**. Custom domain **`https://isa-web.theperry.group/`** **200**; asset **`/assets/index--AsifngQ.css`** **~75.9 kB**, banner **`tailwindcss v4.3.0`**, utility output present. **`https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **200**; **`https://isa-web.theperry.group/api/auth/me`** **401** without cookie (expected). Worker not redeployed (no API change).

- [x] **Cloudflare live confirmation plan (2026-05-13):** **`wrangler deployments list`** (`apps/api`) — latest **`0735da9f-e219-448b-bb3d-a3bf8ee77ec2`** @ **`2026-05-13T23:05:15Z`**; **`wrangler pages deployment list`** — production **`b90713c9…`** / **`https://b90713c9.fub-isa-web.pages.dev`** (wrangler Source **`7d7d268`** vs local git **`912a9ec`** noted in **`activeContext.md`**). Read-only smoke: **`POST /api/auth/login`** invalid → **401**; **`GET /api/auth/me`** / **`GET /api/stats/isa-pipeline-snapshot`** without cookie → **401**; Worker **`/healthz`** **200** JSON.

- [x] **Six-stream verification + Tailwind v4 PostCSS + Cloudflare deploy (2026-05-13):** Parallel gates **A** API Vitest (**401**), **B** `python3 -m pytest` (**183 passed**, **165 deselected**), **C** `npm run typecheck`, **D** web **`vite build`**, **E** focused Vitest (webhooks / reconcile / `cookieAuth` / transfer-handoff / `verify` — **106** tests), **F** `npm run lint`. Fixed **D** by switching [`apps/web/postcss.config.js`](apps/web/postcss.config.js) to **`@tailwindcss/postcss`** + devDependency in [`apps/web/package.json`](apps/web/package.json); lockfile refresh. **`npm run deploy:api`** → **`fub-isa-api`** **`0735da9f-e219-448b-bb3d-a3bf8ee77ec2`**; **`npm run deploy:web`** → **`https://b90713c9.fub-isa-web.pages.dev`**. Smoke: Worker **`/healthz`** JSON; **`isa-web.theperry.group/api/auth/me`** **401**; **`/`** **200**. **`npm audit --omit=dev`:** **0** vulns. ADR **`decisions.md`**.

- [x] **Fork GitHub — clear 26 Dependabot PRs + post-merge toolchain (2026-05-13):** Merged all open PRs on **`johnbarry-tpg/follow-up-boss`** (use **`gh … --repo johnbarry-tpg/follow-up-boss`**; **`Merge pull request`** style **`gh pr merge --merge`**; **`@dependabot rebase`** when branches conflicted). Follow-up on **`origin/main`**: **`ignoreDeprecations` `6.0`** in [`tsconfig.base.json`](tsconfig.base.json); **`rootDir`: `../..`** in [`apps/api/tsconfig.json`](apps/api/tsconfig.json) + [`apps/web/tsconfig.json`](apps/web/tsconfig.json) for TS 6 + monorepo includes; root [`package.json`](package.json) **`overrides`** **`react`/`react-dom`** **^19.2.6** + regenerated [`package-lock.json`](package-lock.json) so **Recharts 3** peers share **React 19** (fixes Vitest “invalid React child”). **`npm run typecheck`**; **`npm test`** (API **401**); **`npm --workspace apps/web run test`** **30**; **`python3 -m pytest -q`**. Git **`bada5c0`** pushed **`origin/main`**. ADR **`decisions.md`**.

- [x] **ISA Dashboard — `inputValueToIso` local timezone fix (2026-05-13):** [`dates.ts`](apps/web/src/lib/dates.ts) **`inputValueToIso`** — parse **`datetime-local`** with local **`Date`** components (not **`new Date(isoString)`**); [`dates.test.ts`](apps/web/src/lib/dates.test.ts); [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts) **`fub_person_id`** fixtures for strict **`row()`** helper. **`npm run typecheck`**; web Vitest **30**. ADR **`decisions.md`**.

- [x] **ISA Dashboard — Call Audit Scoring in Live activity (2026-05-13):** D1 [`0015_call_audits.sql`](apps/api/migrations/0015_call_audits.sql); shared [`call-audit-score.ts`](packages/shared/src/call-audit-score.ts); API [`call-audits.ts`](apps/api/src/routes/call-audits.ts) + [`index.ts`](apps/api/src/index.ts) mount; Vitest [`call-audits.test.ts`](apps/api/test/call-audits.test.ts), [`call-audit-score.test.ts`](apps/api/test/call-audit-score.test.ts). Web [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx), [`CallAuditDrawer.tsx`](apps/web/src/components/CallAuditDrawer.tsx), [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx), [`AuditCategoryInfoTooltip.tsx`](apps/web/src/components/AuditCategoryInfoTooltip.tsx), [`callAuditSummary.ts`](apps/web/src/lib/callAuditSummary.ts), [`api.ts`](apps/web/src/lib/api.ts); tests [`callAuditSummary.test.ts`](apps/web/src/lib/callAuditSummary.test.ts), [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx). **`npm run typecheck`**; API **401**; web **27**. ADR **`decisions.md`**. **Deploy:** run **`npm run migrate:remote`** (Worker package) before shipping Worker.

- [x] **ISA Dashboard — Live activity Historical subtab + date range (2026-05-13):** [`GET /api/events/recent`](apps/api/src/routes/events.ts) **`fromOccurredAt`/`toOccurredAt`** + [`RECENT_EVENTS_MAX_RANGE_DAYS`](apps/api/src/lib/recent-events-call-fields.ts); [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) Live | Historical UI, presets, **`api.ts`** params; [`events.test.ts`](apps/api/test/events.test.ts); [`LiveFeed.test.tsx`](apps/web/src/components/LiveFeed.test.tsx). **`npm run typecheck`**; API Vitest **392**; web **24**.

- [x] **ISA Dashboard — pipeline ISA chips + comm single-chip + LiveFeed tooltip + 90s conversation (2026-05-13):** [`computeIsaPipelineSnapshot`](apps/api/src/services/isa-pipeline-snapshot.ts) + [`GET /api/stats/isa-pipeline-snapshot`](apps/api/src/routes/stats.ts) **`isaIds`**; [`IsaPipelineSnapshot.tsx`](apps/web/src/components/IsaPipelineSnapshot.tsx) + [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx); [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx); [`PlainInfoTooltip.tsx`](apps/web/src/components/PlainInfoTooltip.tsx) + [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx); [`RECENT_EVENTS_CONVERSATION_MIN_SEC`](apps/api/src/lib/recent-events-call-fields.ts) **90**; [`api.ts`](apps/web/src/lib/api.ts); Vitest updates. **`npm run typecheck`**; targeted API + web tests green.

- [x] **Cloudflare deploy — Active ISA roster + SPA (2026-05-13):** **`npm run deploy:api`** → **`fub-isa-api`** **`2776eb3e-0080-4c7e-ba02-4b00992722f9`**; **`build:web`** + **`deploy:web`** → **`https://2667c397.fub-isa-web.pages.dev`**. Primary SPA **`https://isa-web.theperry.group`**. Smoke: **`/healthz`** **`{"ok":true}`**; **`/api/auth/me`** **401** without cookie. Preflight: **`npm run typecheck`**; API Vitest **383**. No D1 migration.

- [x] **ISA Dashboard — Live activity active ISA roster only (2026-05-13):** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — **`INNER JOIN isas … AND i.active = 1`**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) copy; [`events.test.ts`](apps/api/test/events.test.ts). ADR **`decisions.md` 2026-05-13**. **`npm run typecheck`**; API Vitest **383**; web **20**.

- [x] **Cloudflare deploy — Live activity API + infinite scroll SPA (2026-05-13):** **`npm run deploy:api`** → **`fub-isa-api`** **`a495e29e-8501-483a-952a-c25191b79a78`**; **`build:web`** + **`deploy:web`** → **`https://b26f9567.fub-isa-web.pages.dev`**. Primary SPA **`https://isa-web.theperry.group`**. Smoke: **`https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **`{"ok":true}`**; **`https://isa-web.theperry.group/api/auth/me`** **401** without cookie. Preflight: **`npm run typecheck`**; API Vitest **382**. No D1 migration.

- [x] **ISA Dashboard — Live activity infinite scroll + conversation filter (2026-05-13):** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — cursor **`beforeOccurredAt`/`beforeId`**, **`callFilter=conversation`** (**120–300s** outbound), **`hasMore`** (`limit+1`); [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts) **`RECENT_EVENTS_CONVERSATION_*`**; [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) head/tail + **`IntersectionObserver`** + **2–5 min outbound only**; [`api.ts`](apps/web/src/lib/api.ts); [`events.test.ts`](apps/api/test/events.test.ts). **`npm run typecheck`**; API Vitest **382**; web **20**. ADR **`decisions.md` 2026-05-13**.

- [x] **Cloudflare deploy — Recording URL sanitize live (2026-05-13):** **`npm run deploy:api`** → **`fub-isa-api`** **`abe8f48f-4f7a-4a09-ae84-49103db7892a`**; production **`build:web`** + **`deploy:web`** → **`https://c549d386.fub-isa-web.pages.dev`**. Primary SPA **`https://isa-web.theperry.group`**. Smoke: **`https://fub-isa-api.tpg-cloudflare.workers.dev/healthz`** **`{"ok":true}`**; **`https://isa-web.theperry.group/api/auth/me`** **401** without cookie. No D1 migration.

- [x] **Cloudflare deploy — Live activity call context (2026-05-13):** **`npm run deploy:api`** → **`fub-isa-api`** **`999a98d7-0296-4bc2-84cc-5d6574d1221e`**; **`npm run build:web`** + **`npm run deploy:web`** → **`https://51cfc0b0.fub-isa-web.pages.dev`**. Primary SPA **`https://isa-web.theperry.group`**.

- [x] **ISA Dashboard — Live activity recording URL placeholder fix (2026-05-13):** [`isUsableRecordingUrl`](packages/shared/src/recording-url.ts) — sanitize in [`events.ts`](apps/api/src/routes/events.ts) + [`ingestCall`](apps/api/src/webhooks/handlers.ts); [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx); tests [`recording-url.test.ts`](apps/api/test/recording-url.test.ts), [`events.test.ts`](apps/api/test/events.test.ts). API Vitest **377**.

- [x] **ISA Dashboard — Live activity outbound call context (2026-05-13):** [`GET /api/events/recent`](apps/api/src/routes/events.ts) — latest outbound per lead (**14d**), ISA-preferring; **`recording_url`** + optional **`raw_json`** transcript fields (capped); [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) badges / recording / transcript UI; [`recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts); [`events.test.ts`](apps/api/test/events.test.ts); ADR **`decisions.md` 2026-05-13**. **`npm run typecheck`**; API Vitest **371**; web **20**.

- [x] **ISA Dashboard — Manager Source performance chart (2026-05-13):** [`GET /api/manager/sources`](apps/api/src/routes/manager.ts) — **`talk_time_seconds`**, **`unique_leads_dialed`**, **`conversation_rate`**, **`transfer_rate`**; [`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx) scatter UX (tooltip, medians, conditional log X, transfer-rate dot color with **5**-dial floor); [`api.ts`](apps/web/src/lib/api.ts) types; [`manager-sources.test.ts`](apps/api/test/manager-sources.test.ts). **`npm run typecheck`**; API Vitest **367**; web **20**.

- [x] **ISA Dashboard — Vite config ESM dirname (2026-05-12):** [`apps/web/vite.config.ts`](apps/web/vite.config.ts) — **`path.resolve(import.meta.dirname, …)`** for **`@fub-isa/shared`** and **`cookie`** aliases (replacing **`__dirname`** under **`"type": "module"`**). **`npm --workspace apps/web run typecheck`** clean.

- [x] **ISA Dashboard — Agent work-back v2 (2026-05-13):** Tiered receiving-agent resolution (**`receiving-agent-resolve.ts`**) + names; **`loadOutcomeBundle`** leads + TE snapshot; activity window + **`isa_outbound_messages`** via **`json_extract(personId)`**; EngagementScore v1 + outcome buckets + slippage; **`schema_version: 2`**; SPA table + definitions; **`routes/settings.ts`** **`handoffWorkbackActivityWindowDays`**; types **`HandoffAgentWorkbackAgentRollupRow`**; tests **`receiving-agent-resolve.test.ts`** + funnel/handoff mock fixes. **`npm run typecheck`**; API **366** / web **20** tests. ADR **`decisions.md` 2026-05-13**.

- [x] **Cloudflare Pages — dashboard SPA deploy (2026-05-12):** **`build:web`** + **`deploy:web`** → **`https://91ff3763.fub-isa-web.pages.dev`**; smoke **200** on **`/`**, **`/manager`**, **`/live-activity`**, **`/handoff-workback`**; bundle contains route paths. No Worker / D1 change for this drop.

- [x] **ISA Dashboard — Manager View tab restored (2026-05-12):** [`App.tsx`](apps/web/src/App.tsx) **`/manager`** → [`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx); [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx) **Manager View** link; nav row **`flex-wrap`**. **`npm run typecheck`**; web Vitest **20**.

- [x] **ISA Dashboard — Live activity HUD tab (2026-05-12):** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) **`variant`** `panel` | **`hud`** + optional **`limit`**; [`IsaLiveHudPage.tsx`](apps/web/src/pages/IsaLiveHudPage.tsx) **`/live-activity`**; [`App.tsx`](apps/web/src/App.tsx), [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx); dashboard link to full-screen. **`npm run typecheck`**; web Vitest **20**.

- [x] **Cloudflare deploy — Agent work-back + Pages (2026-05-12):** **`npm run deploy:api`** → **`fub-isa-api`** **`fcd41664-64f5-463d-b426-cc10e1a4cc7f`**; **`vite.config.ts`** **`cookie`** alias for Vite 6 prod build; **`deploy:web`** → **`https://53a127cf.fub-isa-web.pages.dev`**. Smoke: Worker **`/healthz`**; same-origin **`/api/auth/me`** + **`/api/stats/handoff-agent-workback`** **401** without cookie; SPA bundle includes **`handoff-workback`**. **Manual:** browser login **`/handoff-workback`** on production origin.

- [x] **ISA Dashboard — Agent work-back reporting (2026-05-12):** Cohort-aligned SLA metrics + **`GET /api/stats/handoff-agent-workback`** ([`handoff-agent-workback.ts`](apps/api/src/services/handoff-agent-workback.ts), [`stats.ts`](apps/api/src/routes/stats.ts)); funnel [`transfer-handoff-funnel.ts`](apps/api/src/services/transfer-handoff-funnel.ts) exports **`buildCohort`**, **`loadOutcomeBundle`**, **`pickAnchorTe`** + richer **`calls`** rows for `user_id` / `is_incoming`; SPA [`HandoffWorkbackPage.tsx`](apps/web/src/pages/HandoffWorkbackPage.tsx) **`/handoff-workback`**, [`App.tsx`](apps/web/src/App.tsx), [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx), [`api.ts`](apps/web/src/lib/api.ts); shared types; Vitest [`handoff-agent-workback.test.ts`](apps/api/test/handoff-agent-workback.test.ts) + funnel call mock. **`npm --workspace apps/api run test`** **353**; **`npm run typecheck`**; web Vitest **20**. ADR **`decisions.md` 2026-05-12**.

- [x] **Ad-hoc — FUB “Met with Customer” time-in-stage research + script (2026-05-12):** [`scripts/count_people_stage_duration.py`](../scripts/count_people_stage_duration.py) — **`GET /v1/stages`** name resolve + **`GET /v1/people?stage=`** pagination; documents REST **blocker** for **(14, 180)** day filter (no entered-stage timestamp; `/events` stage history not exposed). **Partial:** **1,334** contacts currently in that stage. See [activeContext.md](memory-bank/activeContext.md) 2026-05-12 note.

- [x] **Ad-hoc — Zillow Preferred mean-calls aggregate (2026-05-12):** [`scripts/mean_calls_by_source.py`](../scripts/mean_calls_by_source.py) async `httpx` (12 workers) → **N = 5,510**, sum **21,238**, **mean = 3.8544** calls/lead (4,612 ≥1 call; range 0–67). One-off script, not wired into product. See [activeContext.md](memory-bank/activeContext.md) 2026-05-12 note.

- [x] **Research — FUB API path for Zillow Preferred call averages (2026-05-12):** Documented **`GET /people?source=…`** + **`GET /calls?personId=…`** (see [activeContext.md](memory-bank/activeContext.md) 2026-05-12 note); no repo code change.

- [x] **ISA Dashboard — FUB API usage optimization (2026-05-07):** [`ingestAppointment`](apps/api/src/webhooks/handlers-outcomes.ts) / [`ingestDeal`](apps/api/src/webhooks/handlers-outcomes.ts) optional preload + [`appointmentSnapshotUsable`](apps/api/src/webhooks/handlers-outcomes.ts) / [`dealSnapshotUsable`](apps/api/src/webhooks/handlers-outcomes.ts); [`sweepFunnelOutcomes`](apps/api/src/cron/sweepFunnelOutcomes.ts) `appointments_preload_ingests` / `deals_preload_ingests` + delta **`pages`**; [`listResourceDelta`](apps/api/src/services/fub.ts) `{ records, pages }`; [`shouldRunSpeedLeadsSync`](apps/api/src/cron/syncSpeedLeadsList.ts) + **`SPEED_LEADS_SYNC_INTERVAL_MINUTES`**; [`settleWebhookBatch`](apps/api/src/webhooks/handlers.ts) + **`WEBHOOK_SETTLE_CONCURRENCY`**; JSON cron logs in [`index.ts`](apps/api/src/index.ts); **`syncSpeedLeadsList`** return **`fub_pages`**; Vitest [`handlers-outcomes.test.ts`](apps/api/test/handlers-outcomes.test.ts), [`sync-speed-leads-list.test.ts`](apps/api/test/sync-speed-leads-list.test.ts), [`webhook-settle-batch.test.ts`](apps/api/test/webhook-settle-batch.test.ts). **`npm --workspace apps/api run test`** **350**. ADR **`decisions.md` 2026-05-07**.

- [x] **ISA Dashboard — `tag_event_log` partial-index UPSERT fix + Worker deploy (2026-05-08):** [`appendTagEventLog`](apps/api/src/services/d1.ts) **`ON CONFLICT(…) WHERE event_id IS NOT NULL DO NOTHING`** (matches **`uq_tel_event_id`**); Vitest [`tag-event-log.test.ts`](apps/api/test/tag-event-log.test.ts) SQL guard. Git **`4344ee1`**. **`npm run deploy:api`** → **`fub-isa-api`** **`66a155e0-0292-494f-a73f-ee56d607a4a5`**. Remote D1 cleanup of probe rows; ADR **`decisions.md` 2026-05-08**. **Operator:** browser **Reconcile** + **`backfill-transfer-events-from-log`** with auth cookie for historical **`transfer_events`** alignment.

- [x] **Docs — root README whole-repo refresh (2026-05-06):** [`README.md`](../README.md) — Hephaestus monorepo map (mermaid + table), docs hub rows (**ISA tags**, **MCP**, **`DEPLOY.md`**), **Getting started** / **Testing & CI**, expanded ISA dashboard + prod URLs + auth/webhook summaries, **Ownership & contacts**, changelog **0.4.0** note vs [`pyproject.toml`](../pyproject.toml).

- [x] **npm security upgrades + merge + Cloudflare resync (2026-05-06):** Dependency upgrades per ADR **[`decisions.md`](memory-bank/decisions.md)**; **`origin/main`** merge **`6b63fac`**. Post-merge **`deploy:api`** → Worker **`3f3fea8f-a8a9-45a3-a5a5-568529ff2b1d`**; **`build:web`** + **`deploy:web`** → **`https://e749bde1.fub-isa-web.pages.dev`**. Smoke: **`workers.dev/healthz`**, **`isa-web.theperry.group/healthz`** **200**; **`/api/auth/me`** **401**.

- [x] **Speed list sync — dedupe smart-list member IDs (2026-05-06):** [`replaceSpeedLeadsListMembers`](apps/api/src/services/d1.ts) + [`syncSpeedLeadsList`](apps/api/src/cron/syncSpeedLeadsList.ts) use **`[...new Set(...)]`** before **`speed_leads_list_members`** inserts; Vitest duplicate-id regression in [`sync-speed-leads-list.test.ts`](apps/api/test/sync-speed-leads-list.test.ts). **`npm --workspace apps/api run test`** **339**.

- [x] **Dependabot + Linux `npm ci` lockfile (2026-05-06):** [`.github/dependabot.yml`](.github/dependabot.yml) (`npm`, `pip`, `github-actions`, weekly Monday, PR limit **15**); GitHub Dependabot alerts + security updates enabled via **`gh api`** on **`johnbarry-tpg`** fork (**`Project_Hephaestus`** URL); **[`package-lock.json`](package-lock.json)** refreshed with hoisted **`node_modules/@emnapi/runtime`** (Docker **`node:24-bookworm-slim`**) so **CI** **`npm ci`** passes on **`ubuntu-latest`**. Commits **`b7b908e`** + **`f376d3a`**; CI **`25446067113`** green.

- [x] **Speed-to-lead empty cohort hot-fix + deploy (2026-05-04):** **`mergeSpeedLeadsFromSmartList`** after list sync (**`fields=id,created`**); detail query includes leads **without** **`first_call_time`** (**Pending**); overview **`AVG`** only when first call exists; **`syncSpeedLeadsList`** every **minute**. **`deploy:api`** **`9c08dd9a-a23b-45f8-a7eb-3f77b8b3cd02`**; **`deploy:web`** **`https://d8262525.fub-isa-web.pages.dev`**. ADR **[`decisions.md`](memory-bank/decisions.md)** updated.

- [x] **Cloudflare deploy — speed-to-lead accuracy live (2026-05-04):** **`migrate:remote`** applied **`0014_speed_leads_fub_created`**. **`deploy:api`** → Worker **`7a60395e-53dc-4b17-8ee6-268d8bb648cf`**. **`build:web`** + **`deploy:web`** → **`https://fb68c113.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Smoke: **`workers.dev/healthz`**, **`isa-web.theperry.group/healthz`** **200**.

- [x] **Speed to lead — FUB created + smart list 277 (2026-05-04):** Migration [`0014_speed_leads_fub_created.sql`](apps/api/migrations/0014_speed_leads_fub_created.sql); [`fub-person-created.ts`](apps/api/src/lib/fub-person-created.ts); [`FubClient.paginatePeopleByListId`](apps/api/src/services/fub.ts); [`Db`](apps/api/src/services/d1.ts) upserts + [`replaceSpeedLeadsListMembers`](apps/api/src/services/d1.ts); cron [`syncSpeedLeadsList`](apps/api/src/cron/syncSpeedLeadsList.ts) every **5** min in [`index.ts`](apps/api/src/index.ts); [`manager.ts`](apps/api/src/routes/manager.ts) cohort SQL + **`app_tz`** on overview; vars **[`wrangler.toml`](apps/api/wrangler.toml)** **`SPEED_LEADS_SMART_LIST_ID`/`SPEED_LEADS_MAX_AGE_DAYS`** + **[`.env.example`](.env.example)**; reconcile [`reconcile.ts`](apps/api/src/services/reconcile.ts) **`fub_created_at`**; web **[`api.ts`](apps/web/src/lib/api.ts)** + **[`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx)**; Vitest **`fub-person-created`**, **`sync-speed-leads-list`**, **`manager-speed-to-lead-detail`** join case, **`d1-upsert-lead`** updates. ADR **[`decisions.md`](memory-bank/decisions.md)**. **Deploy:** `npm run migrate:remote` before Worker.

- [x] **Docs — ISA tag user guide (2026-05-04):** [`docs/readme-isa-tags.md`](docs/readme-isa-tags.md) for ISAs/admins (canonical tags, when to use, accuracy / reconcile / first-occurrence); [`docs/README.md`](docs/README.md) hub link.

- [x] **Cloudflare deploy — ISA pipeline D1 chunk fix (2026-05-04):** **`npm run deploy:api`** → Worker **`fub-isa-api`** Current Version **`d66543cf-8457-4a9b-ab79-a6725f1294f3`**. Smoke: **`workers.dev/healthz`** **200**; **`/api/stats/isa-pipeline-snapshot`** without cookie **401** **`auth_required`**.

- [x] **ISA pipeline snapshot — D1 bind cap **100** (2026-05-04):** Cloudflare D1 allows **≤100 bound parameters per query** ([limits](https://developers.cloudflare.com/d1/platform/limits/)), not SQLite’s higher max; **`ISAS_LOOKUP_CHUNK = 100`** in [`isa-pipeline-snapshot.ts`](apps/api/src/services/isa-pipeline-snapshot.ts); Vitest **450** assignees ⇒ **5** chunked **`isas`** prepares (**100×4 + 50**). *(Prior chunk **400** still failed in prod.)*

- [x] **ISA pipeline snapshot — chunked `isas` IN query (superseded chunk size):** First attempt used **`ISAS_LOOKUP_CHUNK = 400`** (SQLite-oriented); insufficient for D1 — see item above.

- [x] **Cloudflare deploy — ISA pipeline snapshot live (2026-05-04):** Git **`fecaf5c`**. **`migrate:remote`** — none. Worker **`fub-isa-api`** **`5f9933c8-be90-418d-b07b-b3d780100f91`**; Pages **`https://6cf58938.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Smoke: **`workers.dev/healthz`** **200**; **`/api/auth/me`** + **`/api/stats/isa-pipeline-snapshot`** same-origin **401** **`auth_required`**.

- [x] **ISA pipeline snapshot — Dashboard UI + API (2026-05-04):** [`computeIsaPipelineSnapshot`](apps/api/src/services/isa-pipeline-snapshot.ts), [`GET /api/stats/isa-pipeline-snapshot`](apps/api/src/routes/stats.ts), [`IsaPipelineSnapshot.tsx`](apps/web/src/components/IsaPipelineSnapshot.tsx) on [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) (two collapsible sections, D1 caveat footer); [`isa-pipeline-snapshot.test.ts`](apps/api/test/isa-pipeline-snapshot.test.ts), [`IsaPipelineSnapshot.test.tsx`](apps/web/src/components/IsaPipelineSnapshot.test.tsx). **`npm run typecheck`**; API Vitest **330**.

- [x] **FUB CSV export — ISA-tagged leads per assigned agent (2026-05-04):** [`apps/api/scripts/export-agent-isa-pipeline-counts.mjs`](apps/api/scripts/export-agent-isa-pipeline-counts.mjs) + **`npm --workspace apps/api run export:agent-isa-pipeline-counts`**; default **`isa-agent-pipeline-counts.csv`** at **repo root**; per–ISA-tag columns + **`total_distinct_isa_leads`** + **`TOTAL (sum across agents)`** footer; [`.gitignore`](.gitignore).

- [x] **Cloudflare deploy — speed-to-lead modal + bundles (2026-05-04):** Git **`cd040a3`**. **`migrate:remote`** — none pending. Worker **`fub-isa-api`** **`4db9f25a-ebed-4d3e-8237-6875beb3cdf2`**; Pages **`https://ad173762.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Smoke: **`/healthz`** **200** (web + workers.dev), **`/api/auth/me`** **401** (cookieGuard).

- [x] **Manager speed-to-lead detail modal (2026-05-04):** [`GET /api/manager/speed-to-lead-detail`](../apps/api/src/routes/manager.ts) (500-row cap + **`truncated`**); **[`ManagerDashboard.tsx`](../apps/web/src/pages/ManagerDashboard.tsx)** modal + KPI-style info icon; **[`api.ts`](../apps/web/src/lib/api.ts)** **`speedToLeadDetail`**; **[`manager-speed-to-lead-detail.test.ts`](../apps/api/test/manager-speed-to-lead-detail.test.ts)**; ADR **[`decisions.md`](decisions.md)** 2026-05-04 speed-to-lead cap. **`npm run typecheck`**; API Vitest **324**; web Vitest **18**.

- [x] **Cloudflare deploy — audit remediation + manager live-readiness (2026-05-04):** Commit **`bd246e7`** on **`main`**. **`migrate:remote`** — none pending. Worker **`fub-isa-api`** Current Version **`df2ebef4-6305-4e81-a130-24adac47607c`** (`fub-isa-api.tpg-cloudflare.workers.dev` + `isa-web.theperry.group/api/*`); Pages **`https://6f04123d.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Smoke: web **`/healthz`** **200** / **`/api/auth/me`** **401**; api **`/healthz`** **200** / **`/api/auth/me`** **401**. **Hot-fix:** [`scripts/lib/wrangler-d1.mjs`](apps/api/scripts/lib/wrangler-d1.mjs) **`parseWranglerJsonStdout`** balanced-bracket scan + stderr suppressed (wrangler 3.x banner contaminates stdout). **Dry-runs (no `--apply`):** `backfill:leads-first-call --days=365` → **1550** person ids; `backfill:hourly-stats --days=90` → **409** cells / **2930** calls / **20** transfers (`minConvSeconds=60`); `seed:dashboard-counters --days=90` → calls **2930**, transfers **20**, messages **466**. **Operator-only remaining:** rerun three above with `--apply`, then `backfill:appointment-attendance --apply` (cookie), walk D4 matrix, flip **`TE_BACKFILL_SCHEDULED_ENABLED=true`**.

- [x] **Manager overview/funnel dials scoped to active ISA roster (2026-05-04):** [`routes/manager.ts`](apps/api/src/routes/manager.ts) — **`SQL_CALLS_FROM_ACTIVE_ISA`** (**`calls`** **`INNER JOIN isas`** on **`raw_json.userId`**) for overview dials/conversations/talk, funnel dial/conversation counts, sources dial/conversation by lead source, and **`hourly`** **`calls_fallback`**; **`transfer_events`** aggregates joined to **`isas`** for overview/funnel/sources team transfer totals (parity with **`/leaderboard`**). **`npm run typecheck`** + API Vitest **322**. **Follow-up (optional):** gate **`incrementHourlyStatsFromOutboundCall`** on **`isas.active`** so **`hourly_stats`** team rollup matches SQL KPIs.

- [x] **AUDIT_REPORT_MANAGER_AREA remediation + manager live-readiness (2026-05-04):** Plan `.cursor/plans/audit_remediation_+_manager_live_bf3e9933.plan.md` (plan file untouched). **Rounds A–D (code):** [`.env.example`](../.env.example) vs **`env.ts`** parity; [`DEPLOY.md`](../DEPLOY.md) §9a/§9b, §7 **`FOLLOW_UP_BOSS_OWNER_API_KEY`** script-only, §12 cron wording (three triggers), **§13** D1 backfill npm scripts + order; **`DEFAULT_APP_TZ`** ([`buckets.ts`](../apps/api/src/lib/buckets.ts)) + service/route fallbacks; production **`cookieGuard`** **`console.error`** + per-hit counter ([`index.ts`](../apps/api/src/index.ts)); removed **`GET /api/stats/transfers`** + **`GET /api/stats/isa-outcomes`**; **`managerTargets`** in shared + Worker settings + SPA SettingsModal + ManagerDashboard + **`routes/manager`** **`minCallDurationSeconds`**; SPA **401 → `/`** ([`api.ts`](../apps/web/src/lib/api.ts)); webhook **`waitUntil`** + dedup try/catch ([`handlers*.ts`](../apps/api/src/webhooks/)); [`waitUntilHarness.ts`](../apps/api/test/support/waitUntilHarness.ts) + [`defer-webhook-work.test.ts`](../apps/api/test/defer-webhook-work.test.ts); ADR **[`decisions.md`](decisions.md) 2026-05-04**; scripts **`backfill-hourly-stats`**, **`backfill-leads-first-call`**, **`seed:dashboard-counters`**, **`infer-appointments-historical`** ([`apps/api/scripts/`](../apps/api/scripts/)); **`apps/api/package.json`** **`backfill:*` / `seed:*`**. **Verification:** `npm run typecheck`, **`npm --workspace apps/api run test`** (**322**), **`npm --workspace apps/web run test`** (**18**), **`npm run build:web`**. **Operator-only (D5):** `deploy:api` + `deploy:web`; §9a smoke; §13 scripts **`--apply`** in order; enable **`TE_BACKFILL_SCHEDULED_ENABLED`** when ready (repo default stays **`false`**); walk D4 matrix vs FUB.

- [x] **Janus extension spec doc (2026-05-04):** [`docs/readme-janus-extension.md`](docs/readme-janus-extension.md) — planned Manifest V3 ISA compliance extension (codename Janus), FUB integration, compliance rules, proposed **`/api/janus/*`** Worker contract; [`docs/README.md`](docs/README.md) hub row. Implementation deferred.

- [x] **AUD-014 — Deploy workflows gated on green CI (2026-05-03):** [`deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) + [`deploy-fub-isa-web.yml`](.github/workflows/deploy-fub-isa-web.yml) use **`workflow_run`** (`CI`, completed) with **`push`**/**`main`** guards and path filters; **`workflow_dispatch`** retained. [`DEPLOY.md`](DEPLOY.md) §6 ISA sync + §9 cookie auth accuracy. [`audit-remediation-plan-2026-05-01-round2.md`](audit-remediation-plan-2026-05-01-round2.md) updated; [`decisions.md`](memory-bank/decisions.md) ADR **2026-05-03**.

- [x] **Cloudflare deploy — manager dashboard live (2026-05-03):** Git **`6b9c915`** on **`origin/main`**. Remote D1 migration **`0013_manager_dashboard`** applied. **`npm run deploy:api`** → Worker Version **`007cd2cc-1e47-4246-88b7-3eaa0a8469b4`** (`fub-isa-api.tpg-cloudflare.workers.dev` + `isa-web.theperry.group/api/*`). **`npm run build:web`** + **`npm run deploy:web`** → Pages **`aa171641.fub-isa-web.pages.dev`**; custom domain **`isa-web.theperry.group`**. Smoke: **`/healthz`** **200**, **`/api/auth/me`** **401** `auth_required`, **`/`** and **`/manager`** **200**. [`DEPLOY.md`](DEPLOY.md) §8 same-origin / `_redirects` accuracy.

- [x] **Audit remediation — AUD-017 + AUD-019 (2026-05-03):** [`README.md`](README.md) clarifies **`npm test`** = Worker Vitest (`apps/api`) vs **`npm --workspace apps/web run test`** for SPA; Contributing quick path updated. [`tests/test_people_shapes.py`](tests/test_people_shapes.py) regression **`test_list_people_calls_get_with_people_segment`** for **`People.list_people`** → **`_get("people", …)`** (doc link already in [`follow_up_boss/people.py`](follow_up_boss/people.py)). AUD-018 verified (**`logger.warning`** in [`mcp_server.py`](follow_up_boss/mcp_server.py) `main()`).

- [x] **ISA Manager dashboard `/manager` (2026-05-03):** D1 [`0013_manager_dashboard.sql`](apps/api/migrations/0013_manager_dashboard.sql); [`d1.ts`](apps/api/src/services/d1.ts) call/outbound columns + comm direction; webhook attribution + first-call time; **`hourly_stats` rollup** on outbound `callsCreated` + successful **`openTransferEvent`**; **`leads.created_at`** on lead upserts; [`routes/manager.ts`](apps/api/src/routes/manager.ts) overview / leaderboard / funnel / channels / hourly / sources + [`POST /api/manager/infer-appointments`](apps/api/src/routes/manager.ts); [`index.ts`](apps/api/src/index.ts) mount; web [`react-router-dom`](apps/web/package.json), [`AppShellNav.tsx`](apps/web/src/components/AppShellNav.tsx), [`ManagerDashboard.tsx`](apps/web/src/pages/ManagerDashboard.tsx), [`api.manager`](apps/web/src/lib/api.ts), [`_redirects`](apps/web/public/_redirects) SPA fallback. **`npm run typecheck`** (api + web); Vitest api **323**, web **18**. **Deploy:** operator **`migrate:remote`** + Worker/Pages when shipping.

- [x] **Docs-as-code knowledge transfer (2026-05-02):** [`docs/README.md`](../docs/README.md) hub, [`architecture.md`](../docs/architecture.md), [`runbooks.md`](../docs/runbooks.md), [`roadmap.md`](../docs/roadmap.md), [`glossary-onboarding.md`](../docs/glossary-onboarding.md), [`docs/adr/README.md`](../docs/adr/README.md) + ADR [`0001`](../docs/adr/0001-polyglot-cloudflare-dashboard.md)–[`0005`](../docs/adr/0005-ci-deploy-and-d1-migrations.md); root [`CONTRIBUTING.md`](../CONTRIBUTING.md); README documentation table + contacts placeholders + SDK sync-client wording; [`DEPLOY.md`](../DEPLOY.md) + [`package.json`](../package.json) **Node 24** alignment. ADR [decisions.md](decisions.md) **2026-05-02: Docs-as-code onboarding hub**.

- [x] **CI: end-to-end auto-deploy on push to `main` (2026-05-02 PM):** Three GH Actions runs all green on commit **`4dba25e`** — **CI** [25267624628](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624628), **Deploy fub-isa-api** [25267624614](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624614) → Worker Current Version ID **`2435c1cf-e5d3-4619-b2ba-925b825ae7fe`**, **Deploy fub-isa-web** [25267624622](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267624622) → Pages preview **`https://d305f945.fub-isa-web.pages.dev`** (production **`isa-web.theperry.group`** unchanged + serving the new bundle). Smoke: **`/healthz`** **200**, **`isa-web.theperry.group/`** **200**, **`/api/auth/me`** (no cookie) **401**. Changes: [tests/test_corrected_apis.py](tests/test_corrected_apis.py) + [tests/test_people_unclaimed.py](tests/test_people_unclaimed.py) marked **`integration`** (the only two live-API test files lacking the marker — local pytest now **182 passed, 165 deselected, zero failures**); new [.github/workflows/deploy-fub-isa-web.yml](.github/workflows/deploy-fub-isa-web.yml) parallel Pages auto-deploy mirroring the Worker workflow's structure (Node 24 / npm 11 / actions v5, secret guard, concurrency group **`deploy-fub-isa-web`**, path filter on `apps/web/**` / `packages/**` / lock / its own file); [.github/workflows/deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml) `Deploy Worker` step now also forwards **`CLOUDFLARE_ACCOUNT_ID`** env (defensive). Repo secrets **`CLOUDFLARE_API_TOKEN`** + **`CLOUDFLARE_ACCOUNT_ID`** (`2b2afe6fab9768426c7b7c2b97a02d94`) set on `johnbarry-tpg/follow-up-boss` via `gh secret set` (stdin, never echoed in argv). ADR [decisions.md](memory-bank/decisions.md) **2026-05-02 (PM): CI auto-deploys both Worker and Pages on push to `main`; fork-safe gate retained**. **Pending:** rotate the API token in the Cloudflare dashboard (the original was pasted in chat) + re-set the secret + verify one more workflow run.

- [x] **CI: deploy `npm ci` + Node 20 deprecation warning fixes (2026-05-02 PM):** [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) + [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — bumped **`actions/checkout`** v4→v5, **`actions/setup-node`** v4→v5, **`actions/setup-python`** v5→v6 (all native Node 24), bumped **`node-version`** "22"→"24", removed **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24`** env block. [`package-lock.json`](package-lock.json) — explicit **`node_modules/@emnapi/runtime: 1.10.0`** entry (transitive of **`@rolldown/binding-wasm32-wasi`** under **`vitest@^4`**) injected to satisfy npm `ci` on Linux x64 without regenerating the lockfile (which would strip platform-specific Rolldown bindings under macOS arm64 npm 11). Verification: GH Actions run [25267149834](https://github.com/johnbarry-tpg/follow-up-boss/actions/runs/25267149834) — Linux x64 / Node v24.14.1 / npm 11.11.0 — `Install dependencies` ✅, typecheck ✅, API Vitest ✅, web Vitest ✅, setup-python ✅, pip ✅, zero Node 20 warnings. Commits **`f12f2a7`** + **`f0bb4f5`** + **`5dcf8a3`**. ADR [decisions.md](memory-bank/decisions.md) **2026-05-02 (PM): CI runners pinned to Node 24 / npm 11**. **Residual:** `Pytest` step still red (live SDK tests need **`FOLLOW_UP_BOSS_API_KEY`** / **`X_SYSTEM`** / **`X_SYSTEM_KEY`** secrets) which blocks the auto **`Deploy Worker (Cloudflare)`** step — track separately if push-to-deploy is desired; manual `deploy:api`/`deploy:web` from a developer machine is unaffected.

- [x] **Cloudflare deploy — condition rewrite live (2026-05-02 PM):** Git **`main`** **`548c6b2`** already on **`origin/main`** ("Hephaestus: complete rewrite of performance condition assignment logic"). **`migrate:remote`** — none pending. Worker **`fub-isa-api`** Current Version ID **`c091ad8a-e2e4-4d69-a5c9-8a96f9bf3e9b`**; Pages preview alias **`https://965b0eca.fub-isa-web.pages.dev`** (production **`isa-web.theperry.group`** unchanged). Pre-flight **`npm run typecheck`** clean; web bundle **`assets/index-DS3zwfmM.js`** (318.40 KiB / gzip 97.08 KiB) + **`TransferPaceChart-BKuv3SFd.js`** (425.39 KiB / gzip 116.15 KiB). Smoke: **`/healthz`** **200** **`{"ok":true}`**; **`/api/auth/me`** + **`/api/stats/health/full`** (no cookie) **401** **`auth_required`** (cookieGuard alive); **`/`** at **`isa-web.theperry.group`** + **`fub-isa-web.pages.dev`** **200** loading the new bundle. **`register:webhooks`** not re-run (Worker URL unchanged). [activeContext.md](memory-bank/activeContext.md) § **Cloudflare deploy: condition rewrite live**; [sessions.md](memory-bank/sessions.md).

- [x] **Pace chart — condition assignment full rewrite (2026-05-02 PM):** Plan `condition_assignment_full_rewrite_d593d99a`. [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — explicit gates (No Data / `non_existence_new` / zero-range Emergency / Collapsed / slope bands / 4-week Power); single-source `range = scaleCeiling − scaleFloor`; hybrid range + `sustainedHighRun` + 28-day daily Power streak + `granularity` + Affluence-downgrade **all removed**; new enum value `non_existence_new`; result adds `reason` + `trendConfirms`. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) caller, CSS map, and render guard updated. [`validation.ts`](apps/api/src/services/validation.ts) pace caveat rewritten. Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts) replaced with the 12 Step 4 scenarios + Power Change eligibility coverage. ADR [decisions.md](memory-bank/decisions.md) **2026-05-02 (PM)** supersedes badge tree v2. Verification + deploy queued.

- [x] **Cloudflare deploy — Hephaestus Worker + Pages (2026-05-02):** **`migrate:remote`** — none pending. Worker **`fub-isa-api`** **`773056b5-c437-4c13-8228-a40b78c221c5`**; Pages **`9f4b05fc`** **`fub-isa-web`** / **`isa-web.theperry.group`**. Pre-flight typecheck + API **309** + web **18**. Smoke **`/healthz`** + **`/`** **200**; **`/api/auth/me`** **401**. **`register:webhooks`** not re-run. Git **`419cbe3`**. [activeContext.md](memory-bank/activeContext.md); [sessions.md](memory-bank/sessions.md).

- [x] **Pace chart — trustworthy badges v2 (2026-05-02):** Hybrid slope **`max(dataSpan, chartSpan, ε)`**, collapsed Non-Existence, Affluence downgrade vs grouped Δ%, **28-day** daily Power streak + **`granularity`**; ADR [decisions.md](memory-bank/decisions.md) **2026-05-02** (supersedes **2026-05-03** badge paragraph); [`validation.ts`](apps/api/src/services/validation.ts); Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). **`npm run typecheck`**; API **309**; web **18**.

- [x] **Pace chart Y-axis + badge spec lock (2026-05-03):** Plan pace_chart_scale_and_badge_review — [`alignPaceChartYDomain`](packages/shared/src/performance-chart-math.ts), explicit [**`YAxis` `ticks`**](apps/web/src/components/TransferPaceChart.tsx), **`histMax`** uses rendered ceiling for Power; **`divisionLabel`** **`events/day`**; ADR [decisions.md](memory-bank/decisions.md) **2026-05-03**; [`validation.ts`](apps/api/src/services/validation.ts); Vitest **`alignPaceChartYDomain`** + divisionLabel ([`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts)). **`npm run typecheck`**; API **306**; web **18**.

- [x] **Cloudflare deploy — Hephaestus chart + viz train live (2026-05-02):** Git **`main`** **`94bbb65`** **`origin/main`**. **`migrate:remote`** — none pending. Worker **`fub-isa-api`** **`f9a0fc96-0564-4b05-8763-8e1c9c9fc65e`**; Pages **`3da82871`** **`fub-isa-web`** / **`isa-web.theperry.group`**. Pre-flight typecheck + API Vitest **303** + web Vitest **18**. Smoke **`/healthz`** + **`/`** **200**; **`/api/auth/me`** same-origin **401**. **`register:webhooks`** not re-run. [activeContext.md](memory-bank/activeContext.md) § **Cloudflare deploy: Hephaestus ISA dashboard live**; [sessions.md](memory-bank/sessions.md).

- [x] **REFLECT — Hephaestus chart + math integrity program (2026-05-02):** Closeout in [activeContext.md](memory-bank/activeContext.md) § **REFLECT, Hephaestus visualization + math integrity program**; [sessions.md](memory-bank/sessions.md). Production deploy logged same day (see Done item above).

- [x] **Math / statistical chart integrity (2026-05-02):** Plan [.cursor/plans/math_stats_chart_integrity_22cfe74c.plan.md](../.cursor/plans/math_stats_chart_integrity_22cfe74c.plan.md) — [`AgentReceiveLeaderboard.tsx`](apps/web/src/components/AgentReceiveLeaderboard.tsx) Share/Acceptance % one decimal + hover exact; [`validation.ts`](apps/api/src/services/validation.ts) pace **`chartDomain*`** + receiving-board caveat; [`AgentReceiveLeaderboard.test.tsx`](apps/web/src/components/AgentReceiveLeaderboard.test.tsx). **`npm run typecheck`**; web Vitest **18**; API **303**; pytest **186**. ADR [decisions.md](memory-bank/decisions.md). **Deploy:** **`deploy:web`**.

- [x] **Chart fidelity audit implementation (2026-05-02):** Plan [.cursor/plans/chart_fidelity_audit_p0-p3_0713dee5.plan.md](../.cursor/plans/chart_fidelity_audit_p0-p3_0713dee5.plan.md) — [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) rendered-domain slope + sparse grouped trend; [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx); [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx); [`Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx); tests [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). **`npm run typecheck`**; web Vitest **16**; API Vitest **303**; **`python3 -m pytest -q --no-cov`**. ADR [decisions.md](memory-bank/decisions.md). **Deploy:** **`deploy:web`**.

- [x] **Dashboard data visualization audit implementation (2026-05-02):** Plan [.cursor/plans/chart_audit_hephaestus_aebfa4f8.plan.md](../.cursor/plans/chart_audit_hephaestus_aebfa4f8.plan.md) — removed dead **`TransferChart`** (`apps/web/src/components/TransferChart.tsx`); **`Dashboard`** funnel section title/subcopy; **`TransferPaceChart`** legend + shared-tooltip toggles (default off), **`colorForIsa`** smoothed strokes + decline dash/opacity via [`paceChartLineStyle.ts`](apps/web/src/lib/paceChartLineStyle.ts), categorical-axis footnote; **`TransferHandoffFunnel`** **`max(4px, …%)`** bars + cohort-share tooltip + SVG warnings icon; **`IsaCommunicationVolume`** over-cap label; **`HourlyHeatmap`** slate→sky cells + explicit **0**; **`TrendSparkline`** **`sr-only`** summary. Tests: [`paceChartLineStyle.test.ts`](apps/web/src/lib/paceChartLineStyle.test.ts), [`HourlyHeatmap.test.tsx`](apps/web/src/components/HourlyHeatmap.test.tsx), [`TrendSparkline.test.tsx`](apps/web/src/components/TrendSparkline.test.tsx), funnel + comm volume updates. **`npm run typecheck`**; **`apps/web` Vitest 16**; **`apps/api` Vitest 301**; **`pytest`** green. **Deploy:** operator **`deploy:web`** when shipping SPA. ADR [decisions.md](memory-bank/decisions.md).

- [x] **REFLECT — visualization audit closeout (2026-05-02):** Notes in [activeContext.md](memory-bank/activeContext.md) § REFLECT; [sessions.md](memory-bank/sessions.md). Operator **`deploy:web`** + optional manual chart QA still outstanding.

- [x] **Cloudflare deploy API + Pages (2026-05-01):** **`migrate:remote`** (already current **0012**); Worker **`fub-isa-api`** **`5f21afc4-281a-4196-9e94-26514f9a9069`**; Pages **`cd647961`** **`fub-isa-web`**; smoke **`/healthz`** + **`isa-web.theperry.group/`** **200**. [activeContext.md](memory-bank/activeContext.md).

- [x] **Pace chart — daily per-ISA zero as zero (2026-05-01):** [`computeIsaPace`](apps/api/src/services/pace.ts) display vs math split; daily `raw`/`smoothed` plot **0** on empty buckets, hourly keeps **null** gaps; OLS + team median/P25/P75 unchanged on math series. [`stats.ts`](apps/api/src/routes/stats.ts) docstring; [`validation.ts`](apps/api/src/services/validation.ts) + [validation-report.md](memory-bank/validation-report.md); [`stats-pace-metric.test.ts`](apps/api/test/stats-pace-metric.test.ts) regressions. ADR [decisions.md](memory-bank/decisions.md). **Deploy:** `deploy:api` only. Vitest **301** after change.

- [x] **ISA Communication Volume (2026-05-01):** Migration [`0012_isa_outbound_messages.sql`](apps/api/migrations/0012_isa_outbound_messages.sql); ingest [`handlers-comms.ts`](apps/api/src/webhooks/handlers-comms.ts) + [`FubClient` `getEvent` / `getTextMessage`](apps/api/src/services/fub.ts); batch stats [`communication-volume.ts`](apps/api/src/services/communication-volume.ts) + route on [`stats.ts`](apps/api/src/routes/stats.ts); shared types + [`communicationTargets`](packages/shared/src/dashboard-config.ts); UI [`IsaCommunicationVolume.tsx`](apps/web/src/components/IsaCommunicationVolume.tsx) + [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx); [`DEPLOY.md`](DEPLOY.md) webhook/migration notes. Vitest **`apps/api` 299** (was 294 + 5). **Production (same day):** **`migrate:remote`** (**0012**); Worker **`a87a5fb6-fe02-4269-a226-8f5cbd2752f5`**; **`register:webhooks`** — **`emailsCreated`** **260**, **`textMessagesCreated`** **261**; Pages **`https://4dfa1641.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. **Collapsed UX (same day):** session-only collapse + collapsed totals/errors + [`IsaCommunicationVolume.test.tsx`](apps/web/src/components/IsaCommunicationVolume.test.tsx); web Vitest **11**. [activeContext.md](memory-bank/activeContext.md).

- [x] **Phased rollout AUD-012..019 + AUD-008 (2026-05-01):** Seven commits `44d5da2`…`ac675e2` — LibreSSL pytest filter + MCP `logger.warning` + `list_people` docstring; README web Vitest line; CI Python **3.8+3.11**; `apps/api` Vitest **4.x**; `@vitejs/plugin-react` **5.x** + Vitest `logLevel` for clean stderr; deploy workflow inline gate (typecheck + Vitest + pytest). Deploy: Worker **`3d70ebf6-db7d-4344-9553-ac820993ee95`**, Pages **`8bbc7db4`**. Closeout table [audit-2026-05-01-round2.md](memory-bank/audit-2026-05-01-round2.md) § Closeout. PyPI unchanged (defer).

- [x] **Full codebase debug sweep round 2 (2026-05-01):** Read-only audit per [.cursor/plans/full_codebase_debug_sweep_round_2_387be7cc.plan.md](.cursor/plans/full_codebase_debug_sweep_round_2_387be7cc.plan.md). Ledger [audit-2026-05-01-round2.md](memory-bank/audit-2026-05-01-round2.md) (**AUD-012**–**AUD-019**); remediation queue [audit-remediation-plan-2026-05-01-round2.md](memory-bank/audit-remediation-plan-2026-05-01-round2.md). **AUD-008** carryover unchanged. No application code edits in sweep.

- [x] **Phased rollout AUD-001–011 (2026-05-01):** Seven commits on `main` — memory-bank ledger (`a7d7cd1`) → qa-summary active ISA (`7fbf0b0`, Worker `b3bff3ac-…`) → Worker errors + funnel JSDoc (`6659ad8`, Worker `8826c58a-…`) → **`VITE_FUB_APP_BASE`** (`71a897c`, Pages `5acd13b9`) → Python SDK batch (`fa2ac5a`) → CI + README (`edb05b2`) → closeout docs. Vitest **294** + **8**; **`pytest` 186**. PyPI publish **deferred** (see [decisions.md](memory-bank/decisions.md)). Full matrix in [audit-2026-05-01.md](memory-bank/audit-2026-05-01.md) § Closeout.

- [x] **BUILD — Audit remediation AUD-001–011 (2026-05-01):** Implemented [audit-remediation-plan-2026-05-01.md](memory-bank/audit-remediation-plan-2026-05-01.md): pond test + QA summary **`active = 1`** joins, **`VITE_FUB_APP_BASE`**, Worker **`messageFromUnknown`**, Python **`verify_fub_webhook_signature`**, **`ci.yml`**, README pytest note, funnel docstring, MCP ImportError logging. Vitest **294** + **8**; **`pytest` 186** passed (dev extras). [activeContext.md](memory-bank/activeContext.md).

- [x] **Full codebase debug sweep + audit ledger (2026-05-01):** Read-only phased audit per [.cursor/plans/full_codebase_debug_sweep_d4ca6176.plan.md](.cursor/plans/full_codebase_debug_sweep_d4ca6176.plan.md). Ledger [audit-2026-05-01.md](memory-bank/audit-2026-05-01.md); remediation plan [audit-remediation-plan-2026-05-01.md](memory-bank/audit-remediation-plan-2026-05-01.md). **Follow-up:** BUILD remediation landed same calendar day (see Done item above).

- [x] **`AUTH_USERS_JSON` overwrite — three accounts (2026-05-01):** Full replace via `printf '%s' '…' | npx wrangler secret put AUTH_USERS_JSON` from `apps/api`; **`john@theperry.group`**, **`john.barry@theperry.group`**, **`isa-auditor@theperry.group`**. Prod smoke: wrong-password **`POST /api/auth/login`** → **401** per email; **`/`** **200**. [activeContext.md](memory-bank/activeContext.md).

- [x] **Cloudflare Pages deploy — Open in FUB SPA (2026-05-01):** SPA-only **`npm run build:web`** + **`npm run deploy:web`**; git **`7fe861f`**. Pages **`https://65352898.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Smoke **`/`** 200 + bundle string **Open in FUB**. No Worker redeploy. [activeContext.md](memory-bank/activeContext.md).

- [x] **REFLECT (2026-05-01):** Open in FUB + Pages deploy — completeness note, SPA-only test omission vs full Vitest, hardcoded FUB host + transcript limits, memory-bank Pages-tail contradiction resolved; commit **`63ac78e`**. [activeContext.md](memory-bank/activeContext.md).

- [x] **Open in FUB text link (2026-05-01):** [`FubLeadLink.tsx`](apps/web/src/components/FubLeadLink.tsx) — visible **Open in FUB** + small external icon; `href` / `title` = lead profile URL from [`fubLeadUrl`](apps/web/src/lib/fub.ts). Used by [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) (historical: also `TransferTable.tsx`, removed 2026-05-14). `npm --workspace apps/web run typecheck` green.

- [x] **GitHub Actions `deploy-fub-isa-api` (2026-05-01):** [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) — `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24`, Node **22** for `setup-node`, **Require Cloudflare API token** preflight (clear `::error` when `CLOUDFLARE_API_TOKEN` missing on forks). Local `npm ci` green this session; fork deploy **`exit 1`** until secret is set. [activeContext.md](memory-bank/activeContext.md).

- [x] **Cloudflare deploy (2026-05-01, manual sync to current `main`):** Pre-flight **`npm ci`**, **`npm run typecheck`**, **`npm run test`** (293). **`npm run migrate:remote`** — none pending. Worker **`fub-isa-api`** **`b9f98cf0-9a86-4412-a43f-c68451cac903`** (git **`935e297`**); Pages **`https://6ebea946.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. `/healthz` + prod `/` smoke **200**. [activeContext.md](memory-bank/activeContext.md).

- [x] **Cloudflare deploy (2026-04-30, tail):** Remote D1 migrations none pending. Worker **`fub-isa-api`** **`c57a13e4-f0ab-46e8-a2aa-2b305e554c2d`** (supersedes earlier same-day **`deploy:api`** snapshots **`451a4169…`** → **`24cbe65d…`** → **`9084ab1a…`** → **`df3d7f0f…`** — full notes in [activeContext.md](memory-bank/activeContext.md)); Pages **`https://1c103fba.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. `/healthz` + prod `/` smoke 200.

- [x] **Pace chart: independent window, preset spans, volume titles, assignPerformanceCondition + personnel_changes (2026-04-30 BUILD).** [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) split KPI vs pace fetch; [`paceViewPresets.ts`](apps/web/src/lib/paceViewPresets.ts) 4/8/13/26/52-week day spans + `maxWeeksForPreset`; [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) `assignPerformanceCondition` / `relativeSlopeToCondition`; [`types.ts`](packages/shared/src/types.ts) `PacePersonnelChange` + pace `personnel_changes`; [`stats.ts`](apps/api/src/routes/stats.ts) `[]`; [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx); [`validation.ts`](apps/api/src/services/validation.ts); [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). Vitest 293 api + 8 web; typecheck + web build green. [decisions.md](memory-bank/decisions.md).

- [x] **Transfer & handoff performance funnel replaces transfer quality funnel (2026-04-30 BUILD).** New combined funnel ([`computeTransferHandoffFunnel`](apps/api/src/services/transfer-handoff-funnel.ts) + [`TransferHandoffFunnel.tsx`](apps/web/src/components/TransferHandoffFunnel.tsx)) tracks every live transfer **and** handoff from ISA entry through receiving-agent acceptance, qualifying call, appointment, in-contract, close, and commission across 12 stages with strict `count[N+1] <= count[N]` monotonicity. Cohort = first-occurrence in range of `ISA_TRANSFER_SUCCESSFUL` (live) or `ISA-HANDOFF` (handoff), deduplicated per the new `funnelEntryDedupRule` setting (`live_wins` default | `handoff_wins` | `count_both`). New D1 tables in migration [`0011_funnel_outcome_tables.sql`](apps/api/migrations/0011_funnel_outcome_tables.sql) (`fub_appointments`, `fub_deals`, `lead_stage_events`, `lead_assignments`, plus three manager-editable `*_map` catalogs). New webhooks `appointmentsCreated`/`Updated`, `dealsCreated`/`Updated`, `peopleStageUpdated` registered via [`register-webhooks.mjs`](apps/api/scripts/register-webhooks.mjs) and handled in [`handlers-outcomes.ts`](apps/api/src/webhooks/handlers-outcomes.ts); existing `peopleUpdated` handler now appends `lead_assignments` rows when `assignedUserId` flips. Hourly safety-net cron [`sweepFunnelOutcomes.ts`](apps/api/src/cron/sweepFunnelOutcomes.ts) backfills via FUB REST. New API surface: `GET /api/stats/transfer-handoff-funnel`, `GET /api/stats/transfer-handoff-funnel/cohort`, `GET /api/admin/transfer-handoff-funnel-diagnostics`, `GET /api/admin/funnel-warnings`, `GET/PUT /api/admin/funnel-maps[...]`. New settings: `funnelEntryDedupRule`, `funnelHandoffAssignmentWindowMinutes` (60), `funnelHandoffRetentionMinutesForAccepted` (60). UI: vertical SVG funnel, per-ISA color segments via [`colorForIsa`](apps/web/src/components/paceChartColors.ts) with darker-live / lighter-handoff micro-bands, entry-kind toggle, warnings pill (red badge → modal), drill-down side panel deep-linked to FUB. **Decommissioned:** `apps/api/src/services/quality-funnel.ts`, `GET /api/stats/quality-funnel`, `apps/web/src/components/QualityFunnel.tsx`, `apps/web/src/lib/api.ts#qualityFunnel`, `QualityFunnelResponse`/`QualityStage`/`QualityFunnelDiagnostics` shared types, and `quality-funnel.test.ts`; `GET /api/admin/quality-funnel-diagnostics` removed — use `transfer-handoff-funnel-diagnostics`. Validation finding `quality_funnel` replaced by `transfer_handoff_funnel`. **Tests:** Vitest **286** in apps/api ([`transfer-handoff-funnel.test.ts`](apps/api/test/transfer-handoff-funnel.test.ts) 27, [`handlers-outcomes.test.ts`](apps/api/test/handlers-outcomes.test.ts) 8, [`funnel-warnings.test.ts`](apps/api/test/funnel-warnings.test.ts) 9, [`transfer-handoff-funnel-diagnostics.test.ts`](apps/api/test/transfer-handoff-funnel-diagnostics.test.ts) 6); first-ever frontend Vitest setup ([`apps/web/vite.config.ts`](apps/web/vite.config.ts) `test` block, [`apps/web/src/test/setup.ts`](apps/web/src/test/setup.ts) with `@testing-library/jest-dom`); [`TransferHandoffFunnel.test.tsx`](apps/web/src/components/TransferHandoffFunnel.test.tsx) 8 cases. Frontend devDeps added: `vitest`, `@vitest/coverage-v8`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`. Both workspaces typecheck clean; web build green (304 kB / 93 kB gzip + 419 kB / 114 kB gzip pace chart bundle). Plan: [`.cursor/plans/transfer-handoff-performance-funnel_b7f776cf.plan.md`](.cursor/plans/transfer-handoff-performance-funnel_b7f776cf.plan.md). New ADR + runbook: [decisions.md](memory-bank/decisions.md), [transfer-handoff-funnel-runbook.md](memory-bank/transfer-handoff-funnel-runbook.md). **Deploy (verify_deploy, 2026-04-30):** D1 **`0011_funnel_outcome_tables.sql`** applied remotely. Worker **`fub-isa-api`** **`df3d7f0f-64ac-4101-9781-9cf8f22aabf5`** (supersedes **`2c7696cc-5bac-495c-9fcd-959aa20661fa`** after removing `/api/admin/quality-funnel-diagnostics`); Pages **`https://b6d52d27.fub-isa-web.pages.dev`**. FUB webhooks **255–259** registered; **`bootstrap-pipeline-maps.mjs`** (**27** INSERTs); synthetic webhook smoke via **`smoke-funnel-webhooks.mjs`** (**200** + **`failed=1`** per synthetic id, expected). **`bootstrap-pipeline-maps.mjs`** **`--file`** path fix (relative to **`apps/api`** cwd).

- [x] **ISA pace chart: successful vs handoff + view presets (2026-04-30):** [`metric` query + `PaceResponse` fields](apps/api/src/routes/stats.ts); [`pace-metric.ts`](packages/shared/src/pace-metric.ts); [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts); [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx); [`paceViewPresets.ts`](apps/web/src/lib/paceViewPresets.ts); [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx); [`api.pace` metric](apps/web/src/lib/api.ts); Vitest [`stats-pace-metric.test.ts`](apps/api/test/stats-pace-metric.test.ts), [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts); [`settings.ts` `validateSettingValue` exhaustiveness](apps/api/src/routes/settings.ts). Vitest **255**; typecheck + web build green. [decisions.md](memory-bank/decisions.md). **Operator:** `deploy:api` + `deploy:web`; smoke pace metric + optional heatmap cross-check.

- [x] **Scheduled daily TE backfill cron (2026-04-30):** [`backfillTransferEventsScheduled.ts`](apps/api/src/cron/backfillTransferEventsScheduled.ts); [`index.ts`](apps/api/src/index.ts) branches `event.cron === CRON_TE_BACKFILL_DAILY`; [`wrangler.toml`](apps/api/wrangler.toml) `0 12 * * *` + `TE_BACKFILL_*` vars (default **`TE_BACKFILL_SCHEDULED_ENABLED=false`**); [`maxInserts`](apps/api/src/services/backfill-transfer-events-from-log.ts); [`TransferEventsBackfillResult.truncated`](packages/shared/src/types.ts); Vitest [`backfill-transfer-events-scheduled.test.ts`](apps/api/test/backfill-transfer-events-scheduled.test.ts); [`DEPLOY.md`](DEPLOY.md); [decisions.md](memory-bank/decisions.md). **`deploy:api`** Worker version **`9084ab1a-4ae5-4dfd-b34d-5806e6f64546`** (both schedules listed). **Rollout:** set `TE_BACKFILL_SCHEDULED_ENABLED=true`, redeploy, `wrangler tail` at **12:00 UTC** for JSON `job: te_backfill_scheduled`.

- [x] **Hephaestus deploy IDs for quality funnel release (2026-04-30):** Redeploy from clean `main` at commit **`0e12c78`** so Cloudflare deploy artifacts are tied to the latest commit (the prior 18:56-local deploys were `--commit-dirty=true` from the same working tree but were recorded against parent `7c486fc`). **`deploy:api`** Worker version **`24cbe65d-2944-4a58-bf54-f198ac1e6694`** (replaces `2628d8ee-5fb1-474e-a915-50a30d0c9d5c`); routes **`https://fub-isa-api.tpg-cloudflare.workers.dev`** + **`isa-web.theperry.group/api/*`** (zone `theperry.group`); cron `* * * * *`; bindings unchanged (D1 `fub-isa`, AI). **`deploy:web`** Pages **`https://c129f240.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`** with Source **`0e12c78`** (verified via `wrangler pages deployment list --project-name fub-isa-web`). D1 migrations 0001–0010 already applied (`wrangler d1 migrations list fub-isa --remote` → `No migrations to apply!`). Smoke: `/healthz` 200, `/api/admin/quality-funnel-diagnostics` 401 (cookieGuard alive), `isa-web.theperry.group/` 200, same-origin `/api/auth/me` 401 (zone route binding intact). Vitest **241/241**, `npm run typecheck` clean, web build clean (296 kB / 91 kB gzip). Plan: `.cursor/plans/funnel-redeploy-and-log_87b6fa23.plan.md`.

- [x] **Quality funnel stages 2–4 fix + visual rewrite (2026-04-30 BUILD).** Diagnosed: `INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1` (and the optional `te.isa_user_id IN (chips)` filter) in [`loadTransferEventsByPerson`](apps/api/src/services/quality-funnel.ts) dropped legitimate `transfer_events` rows because `te.isa_user_id` is the literal at-write-time assignee (often FUB's post-transfer receiving agent, auto-upserted as `active = 0`) while the cohort uses read-time `buildCteFragment` re-attribution. Fix: TE rows now matched by `te.fub_person_id IN (cohort)` only; cohort's `requireActiveIsa: true` is the single active-ISA + chip gate (mirrors 2026-04-30 receiving-agent cohort fix on the TE side). Two new Vitest regressions (`counts downstream stages even when te.isa_user_id is inactive`, `counts downstream stages under chip filter even when te.isa_user_id differs from the chip`) + funnel SQL mock updated. [`validation.ts`](apps/api/src/services/validation.ts) caveat + [`validation-report.md`](memory-bank/validation-report.md) §`quality_funnel` updated. **Visual:** [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) rewritten — vertical funnel with width-proportional bars (verified=teal/triangle, pending=ghosted "Not tracked yet"+grey-dot), inside-bar count + conversion-from-previous, source on far right, hover tooltip with `% from top` derived client-side from stage 1, plus a collapsible "Stage-to-stage drop-off" panel with 100%-stacked teal/coral fallout bars per consecutive verified pair. No API or shared-type changes; props (`fromIso, toIso, isaIds`) preserved. Stages 5–12 stay as honest "Not tracked yet" placeholders this round; new ADR [decisions.md](memory-bank/decisions.md) records the FUB-webhook roadmap (`appointmentsCreated/Updated`, `dealsCreated/Updated`, `peopleStageUpdated`) and Python SDK wrappers (`appointments.py`, `appointment_outcomes.py`, `deals.py`, `pipelines.py`, `stages.py`). Vitest **241/241** (up from 239); `npm run typecheck` + web build clean. Plan: `.cursor/plans/funnel-fix-and-visual_5b5bc980.plan.md`. **Deploy:** `deploy:api` + `build:web` + `deploy:web` (no D1 migration); spot-check `/api/admin/quality-funnel-diagnostics`.

- [x] **KPI successful vs Transfer detail / QA summary — TE backfill + audit copy (2026-04-30):** [`backfill-transfer-events-from-log.ts`](apps/api/src/services/backfill-transfer-events-from-log.ts); `POST /api/admin/backfill-transfer-events-from-log` ([`admin.ts`](apps/api/src/routes/admin.ts)); SPA backfill button on Dashboard (removed 2026-05-14; `BackfillTransferEventsButton.tsx` deleted) + [`api.backfillTransferEventsFromLog`](apps/web/src/lib/api.ts); Dashboard `refreshTransferQaSlice` (removed with that section); [`validation.ts`](apps/api/src/services/validation.ts) finding `transfer_qa_queue_vs_kpi` + conflict_log; [`kpi-manager-tooltips.ts`](packages/shared/src/kpi-manager-tooltips.ts) successful audit note; test support [`reconcile-transfers-mock-env.ts`](apps/api/test/support/reconcile-transfers-mock-env.ts) + batch/`all()` fix. Plan: `.cursor/plans/kpi_vs_transfer_qa_gap_45d202ab.plan.md`. Vitest **239**; `npm run typecheck`. ADR [decisions.md](memory-bank/decisions.md); static audit blurb [validation-report.md](memory-bank/validation-report.md).

- [x] **Hourly heatmap metrics hardening (2026-04-30):** [`heatmap-metrics.ts`](packages/shared/src/heatmap-metrics.ts) — single source for **`METRIC_TO_TAGS`**, **`parseHeatmapMetric`**, SPA select structure + **`heatmapMetricKindLabel`**; Worker + route wired; [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) subtitle + shared dropdown; [validation-report.md](memory-bank/validation-report.md) §`hourly_heatmap`, [validation.ts](apps/api/src/services/validation.ts), [decisions.md](memory-bank/decisions.md); Vitest **234/234** (added `parseHeatmapMetric` + route tests).

- [x] **Hourly heatmap — per-KPI metric dropdown (2026-04-30 BUILD).** Dropdown in [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) expanded from 2 to 9 options via `<optgroup>` mirroring `KPI_TOOLTIP_GROUPS`: `all` (aggregate of all 7 `ISA_TAGS`) + one per-KPI option for `successful`, `attempted_unavailable`, `unsuccessful`, `working`, `recycled`, `viewed`, `handoff`; legacy `touches` retained as the 4-workflow-tag aggregate. Shared [`HeatmapMetric`](packages/shared/src/types.ts) union + `METRIC_TO_TAGS` lookup in [`heatmap.ts`](apps/api/src/services/heatmap.ts) replace the old binary branch; [`stats.ts`](apps/api/src/routes/stats.ts) `/hourly-heatmap` accepts any of the 9 values (unknown → `successful`, matches prior behavior). Hourly heatmap validation caveat in [`validation.ts`](apps/api/src/services/validation.ts) updated. Two new Vitest cases (`metric: "all"` aggregates across outcome+workflow tags; `metric: "recycled"` isolates ISA-RECYCLE). Vitest **230/230** (up from 228); root `npm run typecheck` + web build clean. Plan: `.cursor/plans/heatmap-granular-metrics_4551783e.plan.md`. **Deploy:** `deploy:api` + `build:web` + `deploy:web`.

- [x] **Receiving-agent leaderboard cohort + reconciliation CTE (2026-04-30):** [`receiving-agent-leaderboard.ts`](apps/api/src/services/receiving-agent-leaderboard.ts) → [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts); [`reconcile-transfers.ts`](apps/api/src/services/reconcile-transfers.ts) → [`buildCteFragment`](apps/api/src/services/tag-events-log.ts) for `ISA_TRANSFER_SUCCESSFUL`. Fixes empty receiving table when KPI successful > 0 (raw log assignee vs re-attributed ISA). Vitest **228/228**; [decisions.md](memory-bank/decisions.md) entry. **`deploy:api`** Worker **`451a4169-b14c-4673-865d-01235879d7f3`**; **`deploy:web`** Pages **`https://33a6b486.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Commit **`b04726a`**.

- [x] **Hourly heatmap color intensity vs full 24h + Pages deploy (2026-04-29 REFLECT):** [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) **`hottest`** max over **`row.cells` (0–23)** so green brightness matches global peak; display stays **8–20**. **`deploy:web`** → **`https://8cd19f30.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`**. Commit **`6f64902`**. [validation-report.md](memory-bank/validation-report.md) §`hourly_heatmap` shows-clause updated.

- [x] **Hourly heatmap UX + touches semantics + deploy (2026-04-29 REFLECT):** [`ISA_HEATMAP_TOUCH_TAGS`](packages/shared/src/tags.ts); [`heatmap.ts`](apps/api/src/services/heatmap.ts) `touches` + `requireActiveIsa: true`; [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) hours **8–20**, sticky/readable ISA column, visible-window totals; [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) subtitle; [`stats.ts`](apps/api/src/routes/stats.ts) + [`validation.ts`](apps/api/src/services/validation.ts); [`heatmap.test.ts`](apps/api/test/heatmap.test.ts). **`deploy:api`** Worker **`0875086a-f646-40a5-a153-1b4ff372bf58`**; **`deploy:web`** Pages **`https://6cb4cd80.fub-isa-web.pages.dev`**. Vitest **228/228**. [validation-report.md](memory-bank/validation-report.md) §`hourly_heatmap` synced.

- [x] **Quality funnel cohort + Cloudflare (2026-04-28 REFLECT):** Stage 1 [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts), active ISA on TE join, UI/validation copy, test mock for `first_occurrence_raw` SQL. **`migrate:remote`** clean; **`deploy:api`** Worker **`86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**; **`deploy:web`** Pages **`https://d073f5b6.fub-isa-web.pages.dev`**. Vitest **228/228**; typecheck green. [activeContext.md](activeContext.md) + [sessions.md](sessions.md) updated.

- [x] **Memory-bank (2026-04-28 commit):** [activeContext.md](activeContext.md) — single **Reflection (2026-04-28)** (VAN, ISA leaderboard `isaIds` verification, pace non-ISA leak closed, deploy/CI, stale deploy IDs, cross-links); [sessions.md](sessions.md) — 2026-04-28 REFLECT entry; this file — pace-chart verified line below. Keeps [.cursorrules](../.cursorrules) “Update After Every Task” in sync.

- [x] **ISA Live Transfer Pace — non-ISA lines on chart (2026-04-28, verified same commit):** [`computeIsaPace`](apps/api/src/services/pace.ts) uses **`requireActiveIsa: true`** on [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) for `ISA_TRANSFER_SUCCESSFUL` so pace series exclude inactive roster rows (synced agents remain `active = 0`). Chart UX work lives in [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx). User confirmed fix after deploy. **CI note:** fork workflow [`deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) needs **`CLOUDFLARE_API_TOKEN`** on `johnbarry-tpg/follow-up-boss` or deploy via **`upstream`** / manual Wrangler.

- [x] **`pickAnchoredTransferEvent` tie-break (quality funnel):** Fixed stale `bestId` in [`apps/api/src/services/quality-funnel.ts`](apps/api/src/services/quality-funnel.ts); tests in [`apps/api/test/quality-funnel.test.ts`](apps/api/test/quality-funnel.test.ts). **Deployed** with 2026-04-28 funnel cohort work — Worker **`86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**.

- [x] **ISA leaderboard validity fix (2026-04-27, deployed).** Plan source: [.cursor/plans/isa_leaderboard_validity_fix_9fcd2d2a.plan.md](.cursor/plans/isa_leaderboard_validity_fix_9fcd2d2a.plan.md). Restored `isas.active = 1` as the KPI/chart/leaderboard/heatmap/funnel/reconciliation validity gate. Files: [tag-events-log.ts](apps/api/src/services/tag-events-log.ts) (`requireActiveIsa`), [pace.ts](apps/api/src/services/pace.ts) (`loadActiveRosterForSeed`), [heatmap.ts](apps/api/src/services/heatmap.ts), [quality-funnel.ts](apps/api/src/services/quality-funnel.ts), [agent-pace.ts](apps/api/src/services/agent-pace.ts), [qa-summary.ts](apps/api/src/services/qa-summary.ts), [reconcile-transfers.ts](apps/api/src/services/reconcile-transfers.ts) (`restrictToActiveIsaRoster`), [isa-outcomes.ts](apps/api/src/services/isa-outcomes.ts), [receiving-agent-leaderboard.ts](apps/api/src/services/receiving-agent-leaderboard.ts), [stats.ts](apps/api/src/routes/stats.ts) (zero-fill via `loadActiveLeaderboardRoster`), [Leaderboard.tsx](apps/web/src/components/Leaderboard.tsx) (Manage ISAs empty state). Tests: new [leaderboard-zero-fill.test.ts](apps/api/test/leaderboard-zero-fill.test.ts); flipped/extended `tag-event-log`, `heatmap`, `quality-funnel`, `reconcile-transfers`, `validation`, `agent-pace` tests. Verification: 223/223 Vitest, root typecheck and web build clean. Production deploy: Worker version **`18a38e71-9317-4b96-84f2-23db9c425645`**; Pages **`https://89c8353b.fub-isa-web.pages.dev`** (production custom domain `https://isa-web.theperry.group`). Decision: [memory-bank/decisions.md](memory-bank/decisions.md) `2026-04-27: Real-ISA validity for KPI / chart / leaderboard / heatmap / funnel = isas.active = 1` (supersedes 2026-04-28 roster-only contract). Operator follow-up: open Manage ISAs once and confirm `active = 1` on each real ISA.

- [x] **ISA Live Transfer Pace fix (2026-04-27):** Webhook attribution uses `previousAssignedUserId` for `addedIsaTags` ([apps/api/src/lib/isa-attribution.ts](apps/api/src/lib/isa-attribution.ts), [handlers.ts](apps/api/src/webhooks/handlers.ts), [d1.ts](apps/api/src/services/d1.ts)); pace chart defaults smoothed-only + toggles + top-8 series guard ([TransferPaceChart.tsx](apps/web/src/components/TransferPaceChart.tsx)). Tests 194/194. Historical row re-attribute deferred per [decisions.md](memory-bank/decisions.md).

- [x] **ISA roster KPI alignment (2026-04-28, SUPERSEDED 2026-04-27).** KPI/chart/reconciliation joins used the full `isas` roster (`joinIsaRoster`, `restrictToIsaRoster`); `isas.active` was chip visibility only. **Reverted** by the 2026-04-27 ISA leaderboard validity fix above because `peopleUpdated.assignedUserId` auto-upserts admit non-ISAs to `isas` with `active = 0`. Worker version **`2a340124-4aa6-429b-bcb5-87b5d4c9a52e`** corresponds to the superseded contract.

- [x] **QA summary + history bundle split + production deploy (2026-04-27; QaSummaryPanel removed from ISA `/` 2026-05-14).**
      `GET /api/stats/qa-summary` ([qa-summary.ts](apps/api/src/services/qa-summary.ts)),
      ~~QaSummaryPanel~~ (deleted 2026-05-14), `qaStatus` on transfer list +
      CSV export ([stats.ts](apps/api/src/routes/stats.ts)),
      [historyBootstrapped.ts](apps/web/src/lib/historyBootstrapped.ts) import split from `KpiStrip`.
      Commit `a4da74f`. Deploy: Worker version `b5ff1603-96d1-4a57-91ff-b4415514865a`;
      Pages `https://c3e3b3a4.fub-isa-web.pages.dev`. Tests: 189/189 Vitest; typecheck + web build clean.

- [x] **ISA-HANDOFF + canonical workflow tag renames + reporting (2026-04-27).** Shared `ISA_TAGS` / `normalizeIsaTag` / `TAG_QUERY_ALIASES` / `TAG_API_SLUGS`; webhooks, tag diff, D1, reconcile, and backfill scripts; D1 migration `0009` + `migrate-isa-tag-json.mjs`; KPI/leaderboard handoff column; `GET /api/stats/isa-outcomes` + validation `tag_integrity` / `isa_outcomes`; FUB checklist in [DEPLOY.md](DEPLOY.md) §11; [memory-bank/decisions.md](memory-bank/decisions.md) entry. Tests: 186/186 `apps/api` Vitest; `npm run typecheck` green.
- [x] **Full codebase audit fix (2026-04-27, branch; see `full_codebase_audit_fix_52b0d05d` plan).**
      API/UX/perf: QA PATCH JSON guard; funnel monotonicity + parameterized SQL;
      settings D1 row sanitization; reconcile route throttle; `apps/web` error
      handling + refetch behavior; `paceChartColors` + lazy `TransferPaceChart`
      chunk. Tests: 186/186 `apps/api` Vitest; typecheck + web build clean.
- [x] **Web `getErrorMessage` sweep (2026-04-27, optional; Cursor plan
      `optional_geterrormessage_sweep`).** Extended
      [apps/web/src/lib/errors.ts](apps/web/src/lib/errors.ts) `getErrorMessage`
      to all remaining catch paths: [Dashboard.tsx](apps/web/src/pages/Dashboard.tsx),
      [LiveFeed.tsx](apps/web/src/components/LiveFeed.tsx),
      [SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx),
      [ManageIsasModal.tsx](apps/web/src/components/ManageIsasModal.tsx),
      [settings.tsx](apps/web/src/lib/settings.tsx). No `(err as Error).message`
      stragglers in `apps/web` source. Verification: root typecheck + web build
      clean.

### Python SDK (Hephaestus)

- [x] README: Hephaestus vs GitHub remotes clarified; setup/contributing wording aligned
- [x] `.cursorrules`: stack and folder layout match Python client (`follow_up_boss`, `tests`)
- [x] `memory-bank/techContext.md`: Python stack table and layout (no Node/Prisma)
- [x] `memory-bank/activeContext.md` + `memory-bank/decisions.md`: canonical GitHub remote corrected to `theperrygroup/follow-up-boss`
- [x] Personal private GitHub repo `johnbarry-tpg/follow-up-boss` created; `git remote`: `origin` (personal), `upstream` (theperrygroup); `main` pushed and tracking `origin/main`
- [x] `memory-bank/projectBrief.md`: replaced template placeholders with concrete Python SDK project details

### ISA Live Transfer Dashboard (TypeScript / Cloudflare)

- [x] **Dashboard transfer metric accuracy plan completed + deployed (2026-04-27).**
      Implemented `.cursor/plans/dashboard-transfer-metric-fix_3f0addb9.plan.md`
      end-to-end: remote first-occurrence baseline/backfill finalized, API
      `isaIds`/active-ISA filter contract alignment across agent pace +
      acceptance + reconciliation + quality funnel, dashboard filter wiring for
      reconciliation/funnel/validation, validation artifact refresh to
      `tag_event_log` semantics, and expanded regression coverage
      (`apps/api/test/agent-pace.test.ts` + updates to funnel/reconcile/summary/
      heatmap/validation tests). Verification green: `npm --workspace apps/api run test`
      (183/183), `npm run typecheck`, `npm run build:web`. Deployed:
      Worker version `323a973e-c04e-4feb-98b4-75b7c2d9fbed`; Pages alias
      `https://0eac3d54.fub-isa-web.pages.dev`.
- [x] **Auth/settings hardening follow-up (2026-04-26; in `main` / production):**
      Verified reported bug claims for `FAILED_LOGIN_DUMMY_HASH` templating and
      `0006_settings.sql` scalar seeds; exact failure modes did not reproduce.
      Landed defensive hardening: `apps/api/src/lib/cookieAuth.ts` now builds
      PBKDF2 records via a shared formatter, `apps/api/src/services/settings.ts`
      now coerces legacy string-encoded scalar settings values (`"75"`,
      `"true"`, `"false"`, `"1"`, `"0"`), and
      `apps/api/migrations/0006_settings.sql` seeds scalar defaults with explicit
      JSON literals (`json('60')`, `json('false')`). Added regressions in
      `apps/api/test/cookieAuth.test.ts` and `apps/api/test/settings.test.ts`.
      Verification: targeted tests pass (31/31) and `npm --workspace apps/api run typecheck`
      is clean.
- [x] **Transfer detail CSV export (2026-04-26; in `main` / production):**
      Added dedicated export endpoint
      [apps/api/src/routes/stats.ts](apps/api/src/routes/stats.ts)
      `GET /api/stats/transfer-events/export.csv` with shared transfer-detail
      filters (`from`, `to`, optional `status`, `isaIds`/`isaId`), attachment
      headers, and one-row-per-transfer CSV output (`call_count` + escaped
      aggregated `calls` field). Kept existing
      `GET /api/stats/transfer-events` route semantics and `LIMIT 200` unchanged.
      Web added `api.downloadTransferEventsCsv(...)` in
      [apps/web/src/lib/api.ts](apps/web/src/lib/api.ts) and `Transfer detail`
      section `Export CSV` button + custom from/to modal in
      [apps/web/src/pages/Dashboard.tsx](apps/web/src/pages/Dashboard.tsx),
      prefilled from the active dashboard range and applying current ISA chip
      filters. Added
      [apps/api/test/stats-export.test.ts](apps/api/test/stats-export.test.ts)
      for CSV header/escaping/call aggregation/filter wiring. Validation:
      targeted export test passes, `npm run typecheck` passes, web build passes.
- [x] **FUB reconcile + KPI alignment (2026-04-27):** [apps/api/src/services/reconcile.ts](apps/api/src/services/reconcile.ts) `reconcileTagEvents` now appends `tag_event_log` (`source = 'backfill_tag_events'`, with `(tag, fub_person_id)` pre-check and `tag_events.occurred_at` for legacy state-only pairs), runs `applyGhostsLeadTagStateRepair` after ghost deletes, and returns `isasUpserted` / `tagEventLogAppended` / `leadsTagStateGhostsRepaired` in [packages/shared/src/types.ts](packages/shared/src/types.ts). [apps/web/src/components/ReconcileButton.tsx](apps/web/src/components/ReconcileButton.tsx) + [apps/api/src/routes/admin.ts](apps/api/src/routes/admin.ts) copy updated. [apps/api/test/reconcile.test.ts](apps/api/test/reconcile.test.ts) extended. Verification: full `apps/api` Vitest is green (21 files / 183 tests) and no current quality-funnel mock debt remains. Decision: [memory-bank/decisions.md](memory-bank/decisions.md) 2026-04-27 "In-Worker Reconcile with FUB also appends `tag_event_log`…". Memory: [memory-bank/activeContext.md](memory-bank/activeContext.md) "Reconcile with FUB worker (2026-04-27)".
- [x] **Metric tag dropdown audit (2026-04-27):** Removed non-functional
      "Metric tag" control and `RangeState.tag` from
      [apps/web/src/components/RangeControls.tsx](apps/web/src/components/RangeControls.tsx);
      removed unused `api.transfers` from
      [apps/web/src/lib/api.ts](apps/web/src/lib/api.ts); added
      [apps/api/test/stats-transfers.test.ts](apps/api/test/stats-transfers.test.ts)
      for `GET /api/stats/transfers` (`tag` echo, invalid fallback, `isaId`).
      `ReconcileButton` now references `isasUpserted` for a clean web typecheck.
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
      `LiveFeed` and (historical) `TransferTable`, alongside the existing source-URL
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
      `leadsInserted` / `seeded` / `preserved`, `isasUpserted`,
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
- [x] **KPI tile number-alignment fix is live in production
      (2026-04-26 PM, UI-only).** All six cards in
      [apps/web/src/components/KpiStrip.tsx](apps/web/src/components/KpiStrip.tsx)
      come from one shared map, but the long labels (`Transfer
      Successful`, `Attempted (Realtor Unavailable)`, `Transfer
      Unsuccessful`) wrap to two lines while the short ones
      (`Working`, `Recycled`, `Viewed`) stay on one, pushing the
      `<p className="mt-2 text-3xl ...">` value down by a row on
      the wrapped tiles only. Reserved a uniform label area with
      `min-h-[2rem]` on the label flex container, added explicit
      `leading-tight` on the label and `leading-none` on the
      value, and `shrink-0` on the color dot so it never gets
      squashed. All six numbers now sit on the same baseline
      regardless of label length. Web typecheck + build clean.
      Shipped in commit `f96da9b` and deployed in the current
      production Pages alias `https://0eac3d54.fub-isa-web.pages.dev`,
      serving on `https://isa-web.theperry.group` as bundle
      `index-cqAr8wXL.js` + `index-CE5JHHGQ.css`. Live CSS verified
      to contain `.min-h-\[2rem\]{min-height:2rem}`, and the JS
      bundle references all four new utility classes
      (`min-h-[2rem]`, `leading-tight`, `leading-none`, `shrink-0`).
      Plan source:
      [.cursor/plans/fix_kpi_number_alignment_e839382d.plan.md](.cursor/plans/fix_kpi_number_alignment_e839382d.plan.md).

- [x] **`tag_event_log` first-application split (2026-04-26 evening,
      not yet deployed).** Remediation for the user-reported
      "39 working / 16 recycled / 10 viewed on a closed Sunday" tile
      inflation. Diagnosed root cause: `tag_events` is a one-row-per-
      `(tag, fub_person_id)` state table (migration `0005`), but every
      date-range KPI counted it by `occurred_at` as if it were an event
      log; FUB action plans / drip stages routinely
      remove-and-re-add ISA tags, which deletes the `tag_events` row
      via `applyTagRemovalDiff` and re-inserts it via
      `processPersonTagsChange` with today's `occurred_at`, so the
      tile pulled in re-applies as if they were first applications.
      Fix is an architectural split: `tag_events` keeps doing
      "current state matched to FUB" (untouched), and a new append-only
      `tag_event_log` table (migration `0008_tag_event_log.sql`,
      schema `(id, tag, fub_person_id, isa_user_id, occurred_at,
      event_id, source, raw_json)` plus three indexes and a partial
      `UNIQUE INDEX uq_tel_event_id ON tag_event_log
      (tag, fub_person_id, event_id) WHERE event_id IS NOT NULL`)
      becomes the sole source for any KPI that filters on a date
      range. `processPersonTagsChange` (apps/api/src/webhooks/handlers.ts)
      now appends to the log for every ISA tag in the incoming
      `peopleTagsCreated` webhook (regardless of `addedIsaTags` diff)
      via the new `Db.appendTagEventLog`. New shared service
      `apps/api/src/services/tag-events-log.ts` centralizes the
      first-occurrence CTE shape (`MIN(occurred_at) GROUP BY (tag,
      fub_person_id)`) as `computeSummaryCounts`,
      `computeIsaLeaderboardCounts`, `selectFirstOccurrenceRows`,
      `countFirstOccurrences`, and `firstOccurrenceCte`. Switched to
      first-occurrence semantic: `/api/stats/summary`,
      `/api/stats/leaderboard` per-ISA columns,
      `/api/stats/transfers` bucket aggregation, and the services
      `pace.ts`, `heatmap.ts`, and `reconcile-transfers.ts` (so the
      validation panel keeps comparing apples-to-apples against
      `transfer_events`). New backfill script
      `apps/api/scripts/backfill-tag-event-log.mjs` (npm script
      `backfill:tag-event-log`) is two-phase and idempotent: ingest
      `webhook_log` `peopleTagsCreated` rows first
      (`source = 'backfill_webhook_log'`, true historical timestamps
      for the last `WEBHOOK_LOG_RETENTION_DAYS`), then fall back to
      `tag_events` for `(tag, person)` pairs not already represented
      (`source = 'backfill_tag_events'`, `event_id = NULL`,
      best-effort historical floor). Bug fixed during testing: the
      webhook backfill phase was not updating the `presentPairs` set,
      so the fallback phase was double-inserting; the script was
      refactored into pure helpers (`indexTagEventsByPerson`,
      `indexExistingLog`, `buildWebhookBackfillStatements`,
      `buildTagEventsFallback`) and the end-to-end idempotency test
      now passes. UI honesty contract: `<KpiStrip />` and
      `<Leaderboard />` render a small amber `history-bootstrapped`
      badge when the active range's `fromIso` predates the 30-day
      webhook log retention; helper `isHistoryBootstrapped(fromIso,
      retentionDays?, now?)` exported from `KpiStrip` and reused by
      `Leaderboard`. Tests: new `tag-event-log.test.ts`,
      `backfill-tag-event-log.test.ts`, extended
      `handlers-tags-removed.test.ts` with a real-table
      remove-then-readd integration scenario that asserts the
      first-occurrence count stays pinned to the original add. D1
      mocks in `heatmap.test.ts`, `reconcile-transfers.test.ts`, and
      `validation.test.ts` updated to parse the new
      `first_occurrence` CTE shape. Worker `npm run -w apps/api test`,
      `npm run typecheck`, and `npm run -w apps/web build` all clean.
      New decisions log entry `2026-04-26: tag_events is state,
      tag_event_log is event history, dashboard date-range KPIs read
      the log`. **Deploy plan (next):** commit + push → `npm run
      migrate:remote` (applies `0008_tag_event_log.sql`) → `wrangler
      deploy` the Worker → run `node apps/api/scripts/backfill-tag-
      event-log.mjs --apply` against remote → re-deploy Pages. After
      the backfill, the user-visible "Today" tile should collapse from
      39 / 16 / 10 to whatever the *true first-application* count is
      for today (expected 0 on a closed Sunday, with no re-apply
      inflation).

- [x] **ISA Dashboard audit + enhance pass is live in production
      (2026-04-26 evening, commit `a078199`, Worker version
      `442962c6-70b4-4316-b5e2-1e44b05b36e0`, Pages alias
      `https://2766b41a.fub-isa-web.pages.dev`, custom domain
      `https://isa-web.theperry.group` serving asset
      `index-Bts0uTLe.js`).** D1 advanced to 7 migrations
      (`0006_settings.sql` + `0007_quality_stage_catalog.sql` applied
      via `migrate:remote`); `settings` table seeded with 4 default
      keys, `quality_stages` seeded with the 12-stage catalog
      (4 verified + 8 pending). All six new auth-gated endpoints
      (`/api/settings`, `/api/stats/pace`, `/api/stats/hourly-heatmap`,
      `/api/stats/quality-funnel`, `/api/stats/reconciliation`,
      `/api/admin/validation`) return `401 auth_required` on
      `isa-web.theperry.group` (proves wiring + cookieGuard). Production
      bundle confirmed via `curl | grep -oE` to contain
      `TransferPaceChart`, `Hourly heatmap`, `Pending FUB ingestion`,
      `Pace/day`, `Per day`, `Acceptance`, `calculation audit`,
      `Quality funnel`, `Min daily`, `Target daily`, and the
      pre-existing `Reconcile with FUB`. Single canonical "successful
      live transfer" definition is now `tag_events.tag =
      'ISA_TRANSFER_SUCCESSFUL'` for ISA-side metrics; agent-side
      metrics use resolved `transfer_events`; the gap is reconciled and
      surfaced explicitly via `GET /api/stats/reconciliation`. New shared services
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
      Rollback target if a regression lands: Worker version
      `b323f5f8-158d-4a04-a403-62b6361fdffe` (commit `902ed5d`); D1
      migrations are additive so no D1 rollback is required. FUB
      webhook subscriptions (250 / 251 / 252) are unchanged.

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

- [x] **`feat/isa-dashboard-monorepo-deploy` → `main` (2026-04-27):** Fast-forward merged
      and pushed to [johnbarry-tpg/follow-up-boss](https://github.com/johnbarry-tpg/follow-up-boss)
      `main`; default branch and Cloudflare Pages Production (build branch `main`) are aligned.

## Optional work (prioritized)

Active tracks (1–4 below). Deferred items are listed after; there is no separate roadmap entry for removing the legacy `FOLLOW_UP_BOSS_WEBHOOK_SECRET` (delete manually with `wrangler secret delete` when convenient).

1. **Bundle split (done 2026-04-27):** `isHistoryBootstrapped` + `HISTORY_RETENTION_DAYS` live in [apps/web/src/lib/historyBootstrapped.ts](apps/web/src/lib/historyBootstrapped.ts); [Leaderboard](apps/web/src/components/Leaderboard.tsx) no longer imports [KpiStrip](apps/web/src/components/KpiStrip.tsx) for that helper.
2. **QA reporting (done 2026-04-27; panel removed from ISA `/` 2026-05-14):** `GET /api/stats/qa-summary` ([qa-summary.ts](apps/api/src/services/qa-summary.ts)), ~~QaSummaryPanel on the dashboard~~ (deleted), `qaStatus` query param on transfer list + CSV export.
3. **Python SDK:** continue endpoint coverage, tests, docs, and MCP in user-prioritized batches ([follow_up_boss/](../follow_up_boss/), [tests/](../tests/)).
4. **FUB webhook health (done 2026-04-27):** `register:webhooks` against `https://fub-isa-api.tpg-cloudflare.workers.dev` — all three events OK (owner key).

### Deferred (not scheduled)

- **ISA Communication Volume — historical email/SMS backfill** — Optional one-off script (FUB **`GET /events`** paging + same outbound heuristic as [`handlers-comms.ts`](apps/api/src/webhooks/handlers-comms.ts); SMS may require per-person **`GET /textMessages`**). Worker **`FubClient`** intentionally has single-resource reads only; use script pacing + Python SDK list helpers as reference. See [activeContext.md](memory-bank/activeContext.md) REFLECT **2026-05-01**.
- **Worker custom domain** on `theperry.group` (e.g. `isa-api.…`) — CORS / same-origin tightening vs `*.workers.dev` only.
- **AI UI** — per-row "Summarize", per-ISA "Coach Notes" (Workers AI + AI Gateway).
- **Hardening v2** — SSE live feed, more Vitest on stats + cron, Sentry-style reporting, `fetchPerson` retries.
- **Auth v2** — self-service password reset, D1 `users` — [v2-password-reset-plan.md](v2-password-reset-plan.md) (~11–13 h when picked up).

## Up next

### Agent work-back (2026-05-12 follow-ups)

- [ ] Extend work-back with **receiving-agent** SMS/email when a safe attribution exists (e.g. `peopleUpdated` + assignee-scoped comms or FUB events), or document REST-only backfill path.
- [ ] Optional **`validation.ts`** finding + dashboard link from main ISA page to **`/handoff-workback`**.
- [ ] Recharts loading: consider lazy-loading the work-back page chart chunk (low priority).

### Python SDK (optional work 3)

- [ ] User-priority SDK work (endpoint coverage, tests, docs, MCP) — see **Python SDK next milestones** in [Backlog / phase 2](#backlog--phase-2) below.

### Dashboard (optional work 1, 2, 4)

- [x] **1 — Bundle:** [historyBootstrapped.ts](apps/web/src/lib/historyBootstrapped.ts) + Leaderboard import path (2026-04-27).
- [x] **2 — QA reporting:** [qa-summary](apps/api/src/services/qa-summary.ts) + ~~QaSummaryPanel~~ (removed from ISA `/` 2026-05-14; component deleted) + `qaStatus` on [stats transfer routes](apps/api/src/routes/stats.ts) (2026-04-27).
- [x] **4 — Webhooks:** `register:webhooks` health check 2026-04-27 (see [sessions.md](sessions.md)).
- [x] Pages custom domain `isa-web.theperry.group` on `fub-isa-web` (2026-04-26 decision).

`Deferred` items (Worker `theperry.group` API host, AI UI, hardening v2, auth v2) are under [Deferred](#deferred-not-scheduled) above, not in this list.

## Blocked

(none)

## Backlog / phase 2

- [ ] **Auth v2** — see [Deferred](#deferred-not-scheduled) and [v2-password-reset-plan.md](v2-password-reset-plan.md).
- [ ] Add future roadmap items only when explicitly requested

### python-sdk-next-milestones

Ongoing: align [follow_up_boss/](../follow_up_boss/) with Follow Up Boss REST docs; add tests in [tests/](../tests/); extend MCP when stable. **2026-04-27:** No new endpoints shipped in this pass — **next batch** is still for TPG to prioritize (e.g. pipelines, people edge cases), then small PRs + pytest per batch.
