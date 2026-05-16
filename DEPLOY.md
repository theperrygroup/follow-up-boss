# Deploy runbook

## Prerequisites

- **Node 24** and **npm 11** (matches GitHub Actions and the root lockfile; older Node versions are not validated in CI).
- A Cloudflare account.
- `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` env var) to authenticate.

## 1. Install dependencies

```bash
npm install
```

## 2. Create the D1 database

```bash
cd apps/api
npx wrangler d1 create fub-isa
```

Copy the printed `database_id` and paste it into `apps/api/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "fub-isa"
database_id = "<paste-here>"
migrations_dir = "migrations"
```

## 3. Apply migrations

Local first (for `wrangler dev`):

```bash
npm run migrate:local
```

Then remote:

```bash
npm run migrate:remote
```

## 4. Set Worker secrets

```bash
cd apps/api
npx wrangler secret put FOLLOW_UP_BOSS_API_KEY
npx wrangler secret put FOLLOW_UP_BOSS_X_SYSTEM_KEY
# Note: FUB signs webhooks with the X-System-Key above (HMAC-SHA256 of
# base64(rawBody) per https://docs.followupboss.com/reference/webhooks-guide),
# so no separate webhook secret is needed.

# Optional (for AI Gateway fallback)
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put MOONSHOT_API_KEY
npx wrangler secret put CF_AI_GATEWAY_ACCOUNT_ID
npx wrangler secret put CF_AI_GATEWAY_ID
```

## 5. Deploy the Worker

```bash
npm run deploy:api
```

Note the printed Worker URL, e.g. `https://fub-isa-api.<sub>.workers.dev`.

### Re-deploys after schema changes

Whenever a change adds files under `apps/api/migrations/`, treat the
migration application **and** the file commit as part of the same change as
the Worker deploy. Skipping either side leaves the repo, the deployed code,
and the live D1 schema out of step:

1. **Commit the migration file in the same PR as any code that depends on
   its columns.** The migration file is the source of truth for the remote
   schema; an applied-but-uncommitted migration leaves fresh clones out of
   step.
2. **Run `npm run migrate:remote` before `npm run deploy:api`.** Skipping
   this leaves the Worker reading or writing columns that don't exist in
   D1, which surfaces as `SQLITE_ERROR: no such column …` at request time.
3. **Verify the schema landed:**

   ```bash
   npx wrangler d1 execute fub-isa --remote --command "SELECT name FROM d1_migrations ORDER BY id"
   npx wrangler d1 execute fub-isa --remote --command "PRAGMA table_info(transfer_events)"
   ```

   (or `PRAGMA table_info(<changed-table>)`).
4. **Sanity-check git:** `git ls-files apps/api/migrations/` should match
   `ls apps/api/migrations/` — no `??` (untracked) migration files in
   `git status`.

## 6. Sync the ISA roster from FUB

When **`AUTH_COOKIE_SECRET`** and **`AUTH_USERS_JSON`** are set in production,
`/api/*` (except the auth endpoints registered before `cookieGuard`) requires a
valid **`auth`** cookie — anonymous **`curl`** to **`POST /api/isas/sync`** returns **401**
`auth_required`. Options:

- Call from the browser while logged into the dashboard (same-origin **`/api/*`**).
- Or obtain a session cookie via **`POST /api/auth/login`** (JSON body **`email`**, **`password`**),
  then **`curl -b 'auth=…'`** against the Worker URL.

```bash
# Example after login (cookie value omitted — copy from browser devtools or login response flow)
curl -X POST -b 'auth=<cookie>' https://fub-isa-api.<sub>.workers.dev/api/isas/sync
```

If cookie auth is **not** configured (`AUTH_*` empty), `cookieGuard` self-disables and the POST succeeds without a cookie (wide-open **`/api/*`** — see §9).

## 7. Register FUB webhooks

```bash
cd apps/api
WORKER_URL=https://fub-isa-api.<sub>.workers.dev npm run register:webhooks
```

This script reads `FOLLOW_UP_BOSS_API_KEY` / `FOLLOW_UP_BOSS_X_SYSTEM_KEY` from
`apps/api/.dev.vars` (or the shell env). If FUB returns **403 owner-only** on
`/webhooks`, set **`FOLLOW_UP_BOSS_OWNER_API_KEY`** in **`apps/api/.env`** (see
[`.env.example`](.env.example)) — that key is **script-only** (register-webhooks)
and is **not** a Worker runtime secret.

The script then idempotently creates subscriptions
pointing at the Worker, including **`peopleTagsCreated`**, **`peopleUpdated`**,
**`callsCreated`**, funnel/outcome events (**`appointmentsCreated`/`Updated`**,
**`dealsCreated`/`Updated`**, **`peopleStageUpdated`**), and **ISA Communication
Volume** (**`emailsCreated`**, **`textMessagesCreated`**).

Apply D1 migration **`0012_isa_outbound_messages`** (`npm run migrate:remote` from
`apps/api`) before relying on email/SMS counts; outbound rows accumulate from
webhook traffic forward (no historical backfill in this train).

After deploy, send a test outbound email and SMS in FUB and confirm D1 rows in
`isa_outbound_messages` and `GET /api/stats/communication-volume` (authenticated).

**Handoff work-back:** interpreting `GET /api/stats/handoff-agent-workback` (fixed 7d SLA vs activity window, receiving-agent tiers, schema v3 diagnostics) is documented in [`docs/handoff-workback.md`](../docs/handoff-workback.md). Operators should read the **data limitations** section before changing thresholds or coaching from this tab alone.

> Note: FUB signs webhooks with `HMAC-SHA256(X-System-Key, base64(rawBody))`
> and sends the lowercase hex digest in the `FUB-Signature` header (see
> [docs](https://docs.followupboss.com/reference/webhooks-guide)). The Worker
> already has the `X-System-Key` from step 4, so signature verification works
> out of the box — there is no separate per-subscription HMAC secret to
> configure on FUB's side. While testing locally, set `ENVIRONMENT=development`
> in `.dev.vars` to bypass the signature check.

## 8. Build & deploy the dashboard (Pages)

### Production (same-origin on `isa-web.theperry.group`)

Ship **[`apps/web/.env.production`](apps/web/.env.production)** with **`VITE_API_BASE_URL=`** (empty). The browser then calls **`/api/*`** on the **same host** as the SPA; [`apps/api/wrangler.toml`](apps/api/wrangler.toml) binds the Worker to **`isa-web.theperry.group/api/*`** (`[[routes]]` on zone **`theperry.group`**), so the HttpOnly auth cookie and **`credentials: "include"`** work without CORS.

Webhooks continue to target **`https://fub-isa-api.<sub>.workers.dev`** (see §7); only dashboard traffic uses the custom-domain `/api/*` route.

### Pages preview / `*.pages.dev` fallback

[`apps/web/public/_redirects`](apps/web/public/_redirects) proxies **`/api/*`**, **`/webhooks/*`**, and **`/healthz`** to the deployed Worker URL with **`200`** so the SPA stays same-origin relative URLs while preview hosts proxy API traffic. Adjust the Worker hostname in `_redirects` if your Workers subdomain differs. A final **`/* → /index.html 200`** line preserves SPA routing for routes such as **`/manager`**.

### Optional: explicit API URL (local or alternate hosting)

If you run the SPA on an origin **without** the Worker route or `_redirects` proxy, set a full Worker base URL at build time:

```bash
# apps/web/.env.production (alternate layouts only)
VITE_API_BASE_URL=https://fub-isa-api.<sub>.workers.dev
```

The client sends **`credentials: "include"`**; cross-origin setups require correct CORS on the Worker.

Optional: set **`VITE_FUB_APP_BASE`** (e.g. `https://yourteam.followupboss.com`) so in-app “Open in FUB” links target the correct FUB web hostname.

### Build and deploy

```bash
npm run build:web
npm run deploy:web
```

(First-time only: when prompted, accept the project name `fub-isa-web`.)

## 9. Authentication / Cloudflare Access

Cloudflare Access (Zero Trust) is **intentionally not used** for this
deployment. The relevant facts:

- `apps/api/wrangler.toml` ships with `CF_ACCESS_TEAM_DOMAIN = ""` and
  `CF_ACCESS_AUD = ""` in `[vars]`.
- `apps/api/src/lib/access.ts` `accessGuard` short-circuits to `next()` when
  either var is empty (Cloudflare Access is off).
- The Worker still boots with `ENVIRONMENT=production`, so the
  `verifyFubSignature` HMAC check on `/webhooks/*` remains enforced.
- `apps/api/src/index.ts` logs `"Access guard disabled: …"` once at boot so
  the no-Access state is obvious in `wrangler tail`.

Threat model with Access off:

- `/webhooks/*` — protected by FUB's HMAC-SHA256 signature
  (`X-System-Key`, base64(rawBody) → `FUB-Signature`). Spoofed webhooks are
  rejected.
- `/api/*` — gated by **`cookieGuard`** when **`AUTH_COOKIE_SECRET`** and **`AUTH_USERS_JSON`**
  are set (normal production). Without those secrets, the guard self-disables and **`/api/*`**
  is publicly reachable — intentional kill-switch shape per `memory-bank/decisions.md`.
- `accessGuard` is **retained in code** as a kill-switch: setting both vars
  (or both as secrets) at any time re-enables Access without a code change.

If you ever decide to turn Access back on, do not `wrangler secret put` the
`CF_ACCESS_*` values blindly — secrets override vars, and you will lock
yourself out until you create the matching Access application + policy in the
Cloudflare Zero Trust dashboard first.

### 9a. Confirm `cookieGuard` is live in production

After any Worker deploy, run this three-line smoke to confirm `/api/*` is
gated and that the boot warning did **not** report the kill-switch as engaged:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://isa-web.theperry.group/api/auth/me
# expect: 401

curl -sS https://isa-web.theperry.group/healthz
# expect: {"ok":true}

npx wrangler tail --format=pretty | grep -E 'Cookie auth disabled|cookieGuard self-disabled' || echo 'cookieGuard active'
```

If you see **`Cookie auth disabled`** or **`cookieGuard self-disabled`** in
`wrangler tail`, the Worker booted with empty `AUTH_COOKIE_SECRET` /
`AUTH_USERS_JSON` and `/api/*` is wide open. Set the secrets per §9b and
redeploy immediately.

### 9b. `AUTH_USERS_JSON` shape and `AUTH_COOKIE_SECRET` rotation

**`AUTH_USERS_JSON`** is a JSON array of `{ email, passwordHash }` records.
`passwordHash` is the `pbkdf2$<iter>$<salt-hex>$<hash-hex>` string emitted by
[apps/api/scripts/hash-password.mjs](apps/api/scripts/hash-password.mjs):

```bash
# Mint a hash for one user.
node apps/api/scripts/hash-password.mjs 'correct-horse-battery-staple'
# pbkdf2$100000$<salt>$<hash>

# Combine into the secret payload (all users at once; secret is fully
# overwritten by each `wrangler secret put`).
printf '%s' '[
  {"email":"alice@example.com","passwordHash":"pbkdf2$100000$..."},
  {"email":"bob@example.com","passwordHash":"pbkdf2$100000$..."}
]' | npx wrangler secret put AUTH_USERS_JSON
```

To **add or remove a user** you must `wrangler secret put AUTH_USERS_JSON`
again with the *full* updated array — there is no per-record patch.

**`AUTH_COOKIE_SECRET` rotation** (e.g. on suspected session compromise or
quarterly cadence):

```bash
# 1. Generate fresh 32-byte hex.
NEW_SECRET=$(openssl rand -hex 32)

# 2. Overwrite the secret.
printf '%s' "$NEW_SECRET" | npx wrangler secret put AUTH_COOKIE_SECRET

# 3. Redeploy (secret takes effect for new Worker isolates).
npm run deploy:api
```

Rotation invalidates **every** signed cookie, forcing all dashboard users to
log in again. This is the intended kill-switch for compromised sessions; do
not rotate during a busy operating window unless you mean to log everyone
out.

## 10. Smoke test

Visit `https://isa-web.theperry.group/` (primary) or
`https://fub-isa-web.pages.dev/` (fallback — same Pages project). You should:

1. See the dashboard with a KPI strip (zeros at first) and "No data" charts.
2. In FUB, apply `ISA-VIEWED` to a test lead. Within ~10 seconds you should
   see the Live Activity feed pick it up and the leaderboard increment.
3. Apply `ISA_TRANSFER_SUCCESSFUL` to the same lead. A `monitoring` row will
   appear in the Transfer Detail table. After the lead is reassigned in FUB
   (or after the 15-minute monitor window expires), the row will move to
   `resolved` (or `stale`).

## 12. Background jobs (cron triggers)

`apps/api/wrangler.toml` declares cron triggers under `[triggers] crons`:

| Cron expression | Job | Handler | Purpose |
| --- | --- | --- | --- |
| `* * * * *` (every minute) | `sweepMonitoring` | [apps/api/src/cron/sweepMonitoring.ts](apps/api/src/cron/sweepMonitoring.ts) | Polls `transfer_events` rows in `monitoring` status; resolves to an agent or marks `stale` after the monitor window. |
| `* * * * *` (every minute, gated) | `syncSpeedLeadsList` | [apps/api/src/cron/syncSpeedLeadsList.ts](apps/api/src/cron/syncSpeedLeadsList.ts) | When `SPEED_LEADS_SMART_LIST_ID` is set, paginates FUB `/people?listId=…` (100 rows/page). Default `SPEED_LEADS_SYNC_INTERVAL_MINUTES=1` runs every tick; increase **N** to sync only when `floor(scheduledTimeMs/60_000) % N === 0` (membership can lag up to **N** minutes). |
| `* * * * *` (minute === 7) | `sweepFunnelOutcomes` | [apps/api/src/cron/sweepFunnelOutcomes.ts](apps/api/src/cron/sweepFunnelOutcomes.ts) | Hourly safety-net delta against FUB `/appointments` and `/deals` to catch dropped webhooks. Bounded (max 500 rows each). Reuses list rows for ingestion when possible to skip redundant per-id GETs. |
| `0 12 * * *` (daily 12:00 UTC) | `runScheduledTeBackfill` | [apps/api/src/cron/backfillTransferEventsScheduled.ts](apps/api/src/cron/backfillTransferEventsScheduled.ts) | D1-only gap fill for `transfer_events` from `tag_event_log`. Same cohort as manual `POST /api/admin/backfill-transfer-events-from-log`. **Does not consume FUB API quota.** |

**Concurrency / overlap:** Cloudflare's scheduled trigger guarantee is
**at-most-once per scheduled instant** per Worker. There is no in-Worker
distributed mutex; if a sweep runs longer than the next slot, the next
invocation simply does its own pass over a fresh `listDueMonitoring`
window. Each cron handler is bounded (`MAX_PER_RUN = 50` for monitoring,
500 for funnel outcomes, `TE_BACKFILL_MAX_INSERTS_PER_RUN` for TE), so a
slow run cannot exhaust the Worker CPU budget for the next one.

### FUB API quota knobs (optional)

| Var | Role |
| --- | --- |
| `SPEED_LEADS_SYNC_INTERVAL_MINUTES` | Smart-list sync cadence on the minute cron (**1** = every tick, default). Larger **N** reduces `/people?listId=` traffic; speed-to-lead list membership can trail by up to **N** minutes. |
| `WEBHOOK_SETTLE_CONCURRENCY` | Cap parallel webhook resource handlers (each id may trigger a FUB GET). Empty or **0** = unlimited (historical behavior). Try **5** if tails show HTTP **429** from FUB. |

Minute cron handlers log **JSON** lines (`job`: `sweepMonitoring`, `syncSpeedLeadsList`, `sweepFunnelOutcomes`) including `fub_pages` / delta page counts and funnel `appointments_preload_ingests` / `deals_preload_ingests` for quota visibility in `wrangler tail`.

### TE backfill enable / runtime knobs

| Var | Role |
| --- | --- |
| `TE_BACKFILL_SCHEDULED_ENABLED` | Must be `"true"` to run. Default shipped `false` until you verify. |
| `TE_BACKFILL_WINDOW_DAYS` | Rolling lookback (default `35`). |
| `TE_BACKFILL_MAX_INSERTS_PER_RUN` | Cap per run (default `400`); remaining gaps wait for the next day. |

- Skipped when `ENVIRONMENT=development` (local `wrangler dev`).
- Logs one JSON line per run (`job: te_backfill_scheduled`); use
  `npx wrangler tail` after setting `TE_BACKFILL_SCHEDULED_ENABLED=true`.

## 13. Manager dashboard — D1-only backfill scripts (no FUB quota)

Run from `apps/api` after **`migrate:remote`** and a Worker deploy. All scripts default to **dry-run**
(print counts / config only); pass **`--apply`** to write. Remote D1 is the default (`wrangler d1 execute --remote`);
use **`--local`** where supported for Miniflare.

| npm script | Purpose |
| --- | --- |
| `npm run backfill:leads-first-call -- --days=365 --apply` | Sets `leads.first_call_time` from earliest call per person when **NULL**. |
| `npm run backfill:hourly-stats -- --days=90 --apply` | Rebuilds `hourly_stats` from `calls` + `transfer_events` (Denver hour buckets; conversation threshold from `settings.minCallDurationSeconds`). |
| `npm run seed:dashboard-counters -- --days=90 --apply` | Upserts `dashboard_counters` snapshot metrics for the window. |
| `npm run backfill:appointment-attendance -- --apply` | Loops **`POST /api/manager/infer-appointments`** until idle (100 rows/call). Set **`AUTH_DEV_COOKIE`** in **`apps/api/.dev.vars`** (full cookie header value) or pass **`--cookie=`**. Optional **`API_BASE_URL`** (default production Pages origin). |

Recommended order for go-live: **leads-first-call → hourly-stats → dashboard-counters → appointment-attendance**, then reload **`/manager`** and walk the verification matrix in **[AUDIT_REPORT_MANAGER_AREA.md](AUDIT_REPORT_MANAGER_AREA.md)** / audit remediation plan.

## Troubleshooting

- **Webhooks aren't firing**: `npx wrangler tail` and look for the
  `peopleTagsCreated` POSTs. Confirm the URL matches what FUB is sending using
  `npm run register:webhooks` again.
- **`npm run register:webhooks` returns `403 Only the account owner may access webhooks`**:
  the FUB `/webhooks` endpoint is owner-only. Set
  `FOLLOW_UP_BOSS_OWNER_API_KEY` in `apps/api/.env` (the script prefers it
  automatically). The runtime sub-user `FOLLOW_UP_BOSS_API_KEY` cannot list
  or repair webhook subscriptions.
- **Worker logs `SQLITE_ERROR: no such column …`**: the deployed Worker is
  reading/writing a column that hasn't been applied to remote D1. See
  "[Re-deploys after schema changes](#re-deploys-after-schema-changes)" — run
  `npm run migrate:remote`, verify with `PRAGMA table_info(<table>)`, then
  redeploy.
- **Cron isn't running locally**: Miniflare doesn't trigger crons by default.
  Use `npx wrangler dev --test-scheduled`, then visit
  `http://localhost:8787/__scheduled` (with multiple crons, Wrangler may invoke
  them in sequence — TE backfill still no-ops unless you override vars).
- **D1 row counts drift**: query directly with
  `npx wrangler d1 execute fub-isa --remote --command "SELECT COUNT(*) FROM tag_events"`.

## 11. ISA tag names in Follow Up Boss (manual; not in this repo)

Smart Lists, lead views, and org filters are configured **in FUB**. The Worker stores **canonical** tag strings and normalizes legacy/case variants on ingest. After deploying code that includes migration `0009_isa_tag_canonical_names.sql` and (if needed) `node apps/api/scripts/migrate-isa-tag-json.mjs` for `leads.tag_state_json`, align the org:

1. **Workflow / completion tags (ALL-CAPS after `ISA-`):** `ISA-VIEWED`, `ISA-WORKING`, `ISA-RECYCLE`, `ISA-HANDOFF`.
2. **Retire** the legacy label `TRANSFERRED TO AGENT` in FUB in favor of `ISA-HANDOFF` (the API maps the old phrase to that tag).
3. **Replicate** any Smart List or saved filter that still references `ISA-Viewed` / `ISA-Working` / `ISA-Recycle` (or mixed case) to the new spellings, or they will not match the same people as the dashboard’s `/api/stats/*` and reconcile queries.
4. **Order of operations (recommended):** deploy the Worker (normalization in webhooks) → apply D1 migration `0009` → run the lead JSON script if you use it → then rename/add tags in FUB to minimize a window where D1 and FUB labels disagree (reconcile unions `TAG_QUERY_ALIASES` to stay consistent during transition).
