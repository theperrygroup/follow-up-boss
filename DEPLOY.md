# Deploy runbook

## Prerequisites

- Node 20+ and npm installed.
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

```bash
curl -X POST https://fub-isa-api.<sub>.workers.dev/api/isas/sync
```

(Behind Cloudflare Access in production — run this once before turning Access on,
or scope your Access bypass to your IP for the initial seed.)

## 7. Register FUB webhooks

```bash
cd apps/api
WORKER_URL=https://fub-isa-api.<sub>.workers.dev npm run register:webhooks
```

This script reads `FOLLOW_UP_BOSS_API_KEY` / `FOLLOW_UP_BOSS_X_SYSTEM_KEY` from
`apps/api/.dev.vars` (or the shell env), then idempotently creates
`peopleTagsCreated`, `peopleUpdated`, and `callsCreated` subscriptions pointing
at the Worker.

> Note: FUB signs webhooks with `HMAC-SHA256(X-System-Key, base64(rawBody))`
> and sends the lowercase hex digest in the `FUB-Signature` header (see
> [docs](https://docs.followupboss.com/reference/webhooks-guide)). The Worker
> already has the `X-System-Key` from step 4, so signature verification works
> out of the box — there is no separate per-subscription HMAC secret to
> configure on FUB's side. While testing locally, set `ENVIRONMENT=development`
> in `.dev.vars` to bypass the signature check.

## 8. Build & deploy the dashboard (Pages)

Update `apps/web/public/_redirects` and replace
`fub-isa-api.YOUR-WORKERS-SUBDOMAIN.workers.dev` with your real Worker hostname
(this proxies `/api/*`, `/webhooks/*`, `/healthz` from the Pages domain to the
Worker so the browser stays same-origin and Cloudflare Access JWTs flow
through).

```bash
npm run build:web
npm run deploy:web
```

(First-time only: when prompted, accept the project name `fub-isa-web`.)

## 9. Cloudflare Access policy

In the Cloudflare Zero Trust dashboard:

1. Settings → Custom Pages → choose your team domain (`<team>.cloudflareaccess.com`).
2. Access → Applications → Add application → **Self-hosted**.
3. Application domain: your Pages domain (e.g. `fub-isa-web.pages.dev` or your
   custom hostname).
4. Add a policy: e.g. allow emails ending in `@theperry.group`.
5. Note the **Audience (AUD) tag** for the application.

Then set the Worker vars so it can validate the JWT:

```bash
cd apps/api
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN   # e.g. theperry.cloudflareaccess.com
npx wrangler secret put CF_ACCESS_AUD           # AUD tag from the Access app
npx wrangler deploy
```

While `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are unset, `/api/*` routes
are still gated (they will return 401) — set them before you flip the Access
policy on or you'll be unable to load the dashboard.

## 10. Smoke test

Visit `https://fub-isa-web.pages.dev/`. You should:

1. Be redirected through `<team>.cloudflareaccess.com` and authenticated.
2. See the dashboard with a KPI strip (zeros at first) and "No data" charts.
3. In FUB, apply `ISA-Viewed` to a test lead. Within ~10 seconds you should
   see the Live Activity feed pick it up and the leaderboard increment.
4. Apply `ISA_TRANSFER_SUCCESSFUL` to the same lead. A `monitoring` row will
   appear in the Transfer Detail table. After the lead is reassigned in FUB
   (or after the 15-minute monitor window expires), the row will move to
   `resolved` (or `stale`).

## Troubleshooting

- **`/api/*` returns `access_required`**: set `CF_ACCESS_TEAM_DOMAIN` and
  `CF_ACCESS_AUD`, or set `ENVIRONMENT=development` for local testing.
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
  `http://localhost:8787/__scheduled`.
- **D1 row counts drift**: query directly with
  `npx wrangler d1 execute fub-isa --remote --command "SELECT COUNT(*) FROM tag_events"`.
