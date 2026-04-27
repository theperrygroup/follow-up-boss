# Active Context

**Codename:** Hephaestus (Python SDK) + ISA Live Transfer Dashboard (TypeScript / Cloudflare)

## Current Focus

The ISA Dashboard audit + enhance pass (2026-04-26 evening) has landed in
code. The dashboard is now driven by a single canonical "successful live
transfer" definition (ISA side: `tag_events.tag = 'ISA_TRANSFER_SUCCESSFUL'`;
agent side: resolved `transfer_events`; cross-side gap reconciled and
surfaced explicitly), a shared settings layer (D1 `settings` + `useSettings`
hook + `SettingsModal`), centralized pace/trend/heatmap/funnel services,
and a new `ValidationPanel` that renders the live audit + reconciliation
+ formulas + conflict-resolution log straight from
[`/api/admin/validation`](apps/api/src/services/validation.ts). Audit
deliverable also exported to
[memory-bank/validation-report.md](memory-bank/validation-report.md).

**Production is still on commit `902ed5d`** (Worker version
`b323f5f8-158d-4a04-a403-62b6361fdffe`). The audit work is staged on disk
only; the next explicit ask is to push migrations
`0006_settings.sql` + `0007_quality_stage_catalog.sql` and deploy the
Worker + Pages bundles.

Live cookie auth is now in production. v2 self-service password reset is
**deferred** per the 2026-04-26 decisions entry; full spec lives in
[memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md).

**Production state — 2026-04-26 PM after reconcile-button deploy:**
- Worker `fub-isa-api` is on version `b323f5f8-158d-4a04-a403-62b6361fdffe`
  (commit `902ed5d`, "implement real-time tag removal handling and dashboard
  reconcile button"). Same routes bound as before:
  `https://fub-isa-api.tpg-cloudflare.workers.dev`,
  `isa-web.theperry.group/api/*` (zone `theperry.group`),
  cron `* * * * *`. Prior version (rollback target if needed) was
  `2485dfe4-d652-4fef-9a87-685ec1517173`. Secrets and bindings unchanged
  (`AUTH_COOKIE_SECRET`, `AUTH_USERS_JSON`, `FOLLOW_UP_BOSS_*`,
  `D1: fub-isa`, `AI`).
- Pages production deploy on branch `main`, source commit `902ed5d`,
  alias `https://31e802ef.fub-isa-web.pages.dev`. Custom domain
  `https://isa-web.theperry.group` is serving asset hash `index-D58QmMjT.js`,
  matching the local build output. Bundle confirmed to contain
  `Reconcile with FUB`, `reconcile-tags`, and `reconcileTags` strings via
  `curl https://isa-web.theperry.group/assets/index-D58QmMjT.js | grep -oE`,
  so the new `<ReconcileButton />` is on the wire.
- D1 schema unchanged: `migrate:remote` reports "No migrations to apply!"
  (migration `0005_tag_events_unique.sql` was already applied during the
  prior session). `applyTagRemovals` and `reconcileTagEvents` use only
  pre-existing columns.
- Smoke (2026-04-26 evening, all green from CLI):
  - `curl https://fub-isa-api.tpg-cloudflare.workers.dev/healthz` →
    `{"ok":true}`.
  - `curl https://isa-web.theperry.group/api/healthz` → `{"ok":true}`
    (Worker is reachable through the same-origin route).
  - `curl -X POST https://isa-web.theperry.group/api/admin/reconcile-tags`
    (no cookie) → `HTTP 401 {"error":"auth_required"}` — the new admin
    endpoint correctly inherits `cookieGuard`.
  - `curl -I https://isa-web.theperry.group/` → `HTTP/2 200`, returns the
    new bundle hash, confirming the Pages production alias is updated.
- Manual confirmations to perform when convenient (not blocking):
  - In a logged-in browser, click "Reconcile with FUB" in the dashboard
    header. Expected ~30s, then a result panel with `tagEventsInserted = 0`,
    `tagEventsGhostsDeleted = 0`, and `tagEventsAlreadyPresent` summing to
    the FUB-aligned 2455 across the six ISA tags
    (1339 + 592 + 455 + 33 + 12 + 24).
  - Live tag-removal smoke: remove `ISA-Viewed` from a known FUB test lead
    → wait ~10s → `tag_events` count for `ISA-Viewed` should drop by exactly
    1; re-add the tag in FUB to restore.
- FUB webhook subscriptions (ids 250 / 251 / 252) are unchanged; they
  already target `*.workers.dev` and the Worker hostname did not move.
- Cloudflare Access remains **declined**; `accessGuard` is retained as a
  self-disabled kill-switch. See the two 2026-04-26 entries in the decisions
  log.
- Auto-reconcile cron is **deliberately deferred** per the new
  2026-04-26 reconcile-button decisions entry; revisit only if
  `peopleUpdated` drift becomes routine.

## Last Completed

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
    flight, then a modal panel mirroring the CLI's stdout report:
    `tagEventsInserted`, `tagEventsGhostsDeleted`, `tagEventsAlreadyPresent`,
    `leadsInserted` / `leadsTagStateSeeded` / `leadsTagStatePreserved`,
    `isasInserted`, `proxyHistogram`, and a per-tag ghost breakdown when
    non-empty. Shared `ReconcileResult` type lives in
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
