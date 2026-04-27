# Active Context

**Codename:** Hephaestus (Python SDK) + ISA Live Transfer Dashboard (TypeScript / Cloudflare)

## Current Focus

**ISA tag model (2026-04-27):** FUB workflow / completion tags are canonical
**`ISA-VIEWED` / `ISA-WORKING` / `ISA-RECYCLE` / `ISA-HANDOFF`** (see
[packages/shared/src/tags.ts](packages/shared/src/tags.ts));
`TRANSFERRED TO AGENT` normalizes to `ISA-HANDOFF`. Ingestion and
`TAG_QUERY_ALIASES` (reconcile / backfill) keep D1 and FUB aligned through
renames. Migration **`0009_isa_tag_canonical_names.sql`** rewrites
`tag_events` / `tag_event_log`; optional
`apps/api/scripts/migrate-isa-tag-json.mjs` for `leads.tag_state_json`.
KPI/leaderboard include a **Handoff** column; **`GET /api/stats/isa-outcomes`**
exposes live-transfer vs handoff first-occurrence stats; the validation panel
adds **tagging integrity** (e.g. handoff + `transfer_events` in-window conflicts)
and **ISA outcomes** sections. FUB Smart Lists and filters are still edited in
FUB — [DEPLOY.md](DEPLOY.md) §11.

**Full codebase audit + correction pass (2026-04-27, branch):** Plan
[full_codebase_audit_fix_52b0d05d.plan.md](.cursor/plans/full_codebase_audit_fix_52b0d05d.plan.md)
implemented end-to-end. Highlights: `PATCH` QA status JSON parse guard; quality
funnel stages 2–3 deduped by `(person, local day)`; `IN (?,...)` parameters for
`isaIds` in `quality-funnel.ts` + `reconcile-transfers.ts`; D1
`loadSettings` sanitization for `thresholds` / `rollingAverageWindows`; per-
isolate `POST /api/admin/reconcile-tags` rate limit (429, 2 minutes); web
`getErrorMessage` + improved `api.ts` error bodies; stale-data fixes on
QualityFunnel / ValidationPanel / AgentReceiveLeaderboard / HourlyHeatmap;
`ReconcileButton` unmount guard; test mocks aligned with `INNER JOIN isas` +
bound params; `paceChartColors.ts` extracted so Vite code-splits
`TransferPaceChart` (~214 kB main + ~410 kB chart chunk). A follow-up **optional
consistency sweep** completed the same `getErrorMessage` pattern in
[apps/web/src/pages/Dashboard.tsx](apps/web/src/pages/Dashboard.tsx),
[LiveFeed.tsx](apps/web/src/components/LiveFeed.tsx),
[SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx),
[ManageIsasModal.tsx](apps/web/src/components/ManageIsasModal.tsx), and
[settings.tsx](apps/web/src/lib/settings.tsx) (no remaining `err as Error` usage
in `apps/web` source). Verification: Vitest **186/186**, `npm run typecheck`,
`npm -w apps/web run build` green.

`tag_events` and `tag_event_log` have been split into "current state" vs
"event history" (migration `0008_tag_event_log.sql`, plan
`tag_event_log_first-application_3f714047.plan.md`). All date-range KPIs
on the dashboard — `/api/stats/summary` (the tile counts the user
reported as inflated), `/api/stats/leaderboard` per-ISA columns,
`/api/stats/transfers` bucket aggregation, `services/pace.ts`,
`services/heatmap.ts`, and `services/reconcile-transfers.ts` — now read
through [apps/api/src/services/tag-events-log.ts](apps/api/src/services/tag-events-log.ts)'s
first-occurrence CTE (`MIN(occurred_at) GROUP BY (tag, fub_person_id)`)
against the new append-only log instead of `tag_events.occurred_at`.
`processPersonTagsChange` (apps/api/src/webhooks/handlers.ts) now
appends to `tag_event_log` for every ISA tag in the incoming
`peopleTagsCreated` webhook (idempotent via partial unique on
`(tag, fub_person_id, event_id) WHERE event_id IS NOT NULL`). Backfill
script `apps/api/scripts/backfill-tag-event-log.mjs` ingests
`webhook_log` first (true historical timestamps for the last
`WEBHOOK_LOG_RETENTION_DAYS`) and falls back to `tag_events` for older
pairs (best-effort floor, `event_id = NULL`). The
`<KpiStrip />` tiles and `<Leaderboard />` table now render a small
"history-bootstrapped" badge when the active range's `fromIso` predates
the 30-day webhook log retention, so users see when a count includes
the bootstrap floor instead of provably-first applications. Decisions
log has a new entry: "tag_events is state, tag_event_log is event
history, dashboard date-ranges read the log". **Now deployed/live
(2026-04-27):** remote migrations are up to date, remote
`backfill-tag-event-log` applied 69 webhook-history inserts (then dry-run
idempotent at 0 pending inserts), Worker deployed as version
`323a973e-c04e-4feb-98b4-75b7c2d9fbed`, and Pages deployed at alias
`https://0eac3d54.fub-isa-web.pages.dev`. Remediation plan source:
[.cursor/plans/tag_event_log_first-application_3f714047.plan.md](.cursor/plans/tag_event_log_first-application_3f714047.plan.md).

**"Reconcile with FUB" worker (2026-04-27) — extends
[apps/api/src/services/reconcile.ts](apps/api/src/services/reconcile.ts):**
`reconcileTagEvents` now keeps **KPI-consistent** state, not just
`tag_events`. It snapshots existing `tag_event_log` pairs and
`tag_events.occurred_at`, then appends log rows with
`source = 'backfill_tag_events'` (same semantics as
`backfill-tag-event-log.mjs` step 2) for any `(tag, fub_person_id)` FUB
still shows that is missing from the log — including pre-0008
`tag_events` rows, using the state table's `occurred_at` for
`first_occurrence` so operators are not required to run a separate
log-backfill for those pairs. New inserts into `tag_events` get a
matching log row in the same run (in-memory `(tag, person)` de-dupe; NULL
`event_id` backfills are not unique-enforced in SQLite, so the pre-check
matters). After ghost `DELETE`s, **`applyGhostsLeadTagStateRepair`**
realigns `leads.tag_state_json` from the merged FUB `person` when the
lead still appears in the paginate union, or removes only the ghosted
tag names when the person disappears from every `?tags=` result.
[`ReconcileResult`](packages/shared/src/types.ts) exposes
`isasUpserted`, `tagEventLogAppended`, `leadsTagStateGhostsRepaired`
(plus the existing tag_events counters and `proxyHistogram`). The
dashboard panel surfaces wall time and FUB API call count. Comments in
[apps/api/src/routes/admin.ts](apps/api/src/routes/admin.ts) note that
very large FUB result sets may need a future
`scheduled`+`ctx.waitUntil` path. **Still true:** reconcile does **not**
call `openTransferEvent` (no backfill of post-transfer **monitoring**).
`backfill-tag-event-log.mjs` **step 1** (`webhook_log` history) is not
duplicated in the worker. Verification status as of 2026-04-26 PM:
`apps/api` full Vitest is green (21 files / 183 tests), and
[apps/api/test/reconcile.test.ts](apps/api/test/reconcile.test.ts)
covers the reconcile service (9 cases as of 2026-04-27).

The ISA Dashboard audit + enhance pass (commit `a078199`) is **live in
production** as of 2026-04-26 evening. The dashboard is now driven by a
single canonical "successful live transfer" definition (ISA side:
`tag_events.tag = 'ISA_TRANSFER_SUCCESSFUL'`; agent side: resolved
`transfer_events`; cross-side gap reconciled and surfaced explicitly), a
shared settings layer (D1 `settings` + `useSettings` hook +
`SettingsModal`), centralized pace/trend/heatmap/funnel services, and a
new `ValidationPanel` that renders the live audit + reconciliation +
formulas + conflict-resolution log straight from
[`/api/admin/validation`](apps/api/src/services/validation.ts). Audit
deliverable also exported to
[memory-bank/validation-report.md](memory-bank/validation-report.md).

Live cookie auth is now in production. v2 self-service password reset is
**deferred** per the 2026-04-26 decisions entry; full spec lives in
[memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md).

**Production state — 2026-04-26 PM after dashboard-audit deploy:**
- Worker `fub-isa-api` is on version `442962c6-70b4-4316-b5e2-1e44b05b36e0`
  (commit `a078199`, "feat(api): enhance ISA Dashboard with settings and
  validation features"). Same routes bound as before:
  `https://fub-isa-api.tpg-cloudflare.workers.dev`,
  `isa-web.theperry.group/api/*` (zone `theperry.group`),
  cron `* * * * *`. Prior version (rollback target if needed) is
  `b323f5f8-158d-4a04-a403-62b6361fdffe` (commit `902ed5d`). Secrets and
  bindings unchanged (`AUTH_COOKIE_SECRET`, `AUTH_USERS_JSON`,
  `FOLLOW_UP_BOSS_*`, `D1: fub-isa`, `AI`).
- Pages production deploy on branch `main`, source commit `a078199`,
  alias `https://2766b41a.fub-isa-web.pages.dev`. Custom domain
  `https://isa-web.theperry.group` is serving asset hash
  `index-Bts0uTLe.js`, matching the local build output. Bundle confirmed
  via `curl https://isa-web.theperry.group/assets/index-Bts0uTLe.js |
  grep -oE` to contain `TransferPaceChart`, `Hourly heatmap`,
  `Pending FUB ingestion`, `Pace/day`, `Acceptance`, `Per day`,
  `calculation audit`, `Quality funnel`, `Min daily`, `Target daily`,
  and `Reconcile with FUB`, so all new components are on the wire.
- D1 schema advanced to **7 migrations**: `0006_settings.sql` and
  `0007_quality_stage_catalog.sql` applied via `npm run migrate:remote`.
  Verified post-migrate: `settings` has 4 rows
  (`thresholds`, `rollingAverageWindows`, `minCallDurationSeconds`,
  `qaApprovedRequiredForFunnel`), `quality_stages` has 12 rows
  (4 verified + 8 pending). Migrations are additive (`CREATE TABLE IF
  NOT EXISTS`, `ON CONFLICT … DO NOTHING`) so a Worker rollback is safe
  without a D1 rollback.
- Smoke (2026-04-26 evening, all green from CLI):
  - `curl https://fub-isa-api.tpg-cloudflare.workers.dev/healthz` →
    `{"ok":true}`.
  - `curl https://isa-web.theperry.group/api/healthz` → `401
    {"error":"auth_required"}`. Note: this is **not** a regression — the
    Worker route binding is `isa-web.theperry.group/api/*`, so
    `/api/healthz` enters the `cookieGuard` `/api/*` middleware and
    correctly demands auth. The bare `/healthz` lives at the Worker
    root and is only reachable on `*.workers.dev`. Both prove the
    Worker is up and the cookie guard is in place.
  - All six new auth-gated routes return `401 {"error":"auth_required"}`
    on `https://isa-web.theperry.group`: `/api/admin/validation`,
    `/api/settings`, `/api/stats/pace`, `/api/stats/hourly-heatmap`,
    `/api/stats/quality-funnel`, `/api/stats/reconciliation`. This
    confirms the new routes are wired and behind `cookieGuard`.
  - `curl -I https://isa-web.theperry.group/` → `HTTP/2 200`; HTML
    references `index-Bts0uTLe.js`, confirming the Pages production
    deploy is propagated to the custom domain.
- Manual confirmations to perform when convenient (not blocking):
  - In a logged-in browser, open
    `https://isa-web.theperry.group/`: dashboard should now show
    `<TransferPaceChart />` (with red/yellow/green bands + percentile
    band + per-ISA raw/smoothed/trend), `<HourlyHeatmap />`,
    `<QualityFunnel />` (4 verified + 8 pending), and the new columns
    `Pace/day` / `% of target` / `Trend` on the ISA leaderboard plus
    `Per day` / `Acceptance` / `Trend` on the agent leaderboard. The
    header has a new `Settings` button next to `Manage ISAs`. The
    footer has a collapsed `Validation & calculation audit` panel that
    expands to render the live `/api/admin/validation` report.
  - Run `Reconcile with FUB` once and confirm the totals still match
    the FUB-aligned 2455 across the six ISA tags
    (1339 + 592 + 455 + 33 + 12 + 24) — no regression from the prior
    deploy.
- FUB webhook subscriptions (ids 250 / 251 / 252) are unchanged; they
  already target `*.workers.dev` and the Worker hostname did not move.
- Cloudflare Access remains **declined**; `accessGuard` is retained as a
  self-disabled kill-switch. See the two 2026-04-26 entries in the decisions
  log.
- Auto-reconcile cron is **deliberately deferred** per the new
  2026-04-26 reconcile-button decisions entry; revisit only if
  `peopleUpdated` drift becomes routine.

## Last Completed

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

- **Auth/settings hardening follow-up (2026-04-26, branch-only; not yet deployed).**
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

- **Transfer detail CSV export (2026-04-26, branch-only; not yet deployed).**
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
  - **Not yet deployed.** All work is staged on disk; production is
    still on commit `a078199`. The deploy plan is: commit + push → run
    `npm run migrate:remote` (applies `0008_tag_event_log.sql`) →
    `wrangler deploy` the Worker → run `node
    apps/api/scripts/backfill-tag-event-log.mjs --apply` against
    remote → re-deploy Pages. After the backfill, the user-visible
    "Today" tile should collapse from 39 / 16 / 10 to whatever the
    *true first-application* count is for today (likely 0 on a closed
    Sunday, with no re-apply inflation).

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
  - **Not yet deployed.** All work is staged on disk; production is still
    on commit `902ed5d` with the prior dashboard. Deploy is the next
    explicit ask.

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
    see **Current Focus** for the full field list. Shared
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

Push `feat/isa-dashboard-monorepo-deploy` to `origin` and open the PR against
`johnbarry-tpg/follow-up-boss:main`. The Production Pages environment is
already running this branch's tip via direct `wrangler pages deploy --branch
main`, so the PR is for code-review hygiene rather than a hot deploy.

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

- **`origin`:** [johnbarry-tpg/follow-up-boss](https://github.com/johnbarry-tpg/follow-up-boss) (private) — default `git push` / `git pull`.
- **`upstream`:** [theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss) — use `git fetch upstream` and merge or PR when syncing with the org copy.
- README and `pyproject.toml` URLs still point at **theperrygroup/follow-up-boss** (public package metadata); change only if you intentionally want PyPI/docs to reference the personal repo.
- Internal codename remains **Hephaestus**; PyPI name remains **follow-up-boss**.
- Dashboard live URLs:
  - API / Worker: `https://fub-isa-api.tpg-cloudflare.workers.dev`
  - Web / Pages: `https://isa-web.theperry.group` (primary, custom domain) and
    `https://fub-isa-web.pages.dev` (fallback, same Pages project)
- Dashboard secrets stored in the Worker (`wrangler secret list` for current names):
  `FOLLOW_UP_BOSS_API_KEY`, `FOLLOW_UP_BOSS_X_SYSTEM_KEY`, plus the new
  `AUTH_COOKIE_SECRET` (32-byte random hex) and `AUTH_USERS_JSON` (JSON array of
  `{ email, passwordHash }` records — see the new 2026-04-26 cookie-auth
  decisions entry). The legacy `FOLLOW_UP_BOSS_WEBHOOK_SECRET` is still there
  but unused — safe to delete.
- Owner-level FUB API key is now stored locally in `apps/api/.env` as
  `FOLLOW_UP_BOSS_OWNER_API_KEY` for owner-only webhook administration and audits
  (e.g. listing/repairing webhook subscriptions). Do not commit this secret.
- FUB webhook ids: `peopleTagsCreated=250`, `peopleUpdated=251`, `callsCreated=252`.
