# Runbooks — Hephaestus (ISA dashboard + repo ops)

For **first-time environment creation** (D1, secrets, webhook URLs), follow [`DEPLOY.md`](../DEPLOY.md) end-to-end. This page focuses on **repeatable deploy**, **rollback**, **smoke checks**, and **incident triage**.

## Preconditions

- Cloudflare access to the account that owns Worker `fub-isa-api`, Pages project `fub-isa-web`, and D1 `fub-isa`.
- `npx wrangler login` or `CLOUDFLARE_API_TOKEN` (+ `CLOUDFLARE_ACCOUNT_ID` where needed) on the operator machine.

### Cloudflare MCP in Cursor (Hephaestus account)

Project MCP config: [`.cursor/mcp.json`](../.cursor/mcp.json) registers `cloudflare-bindings`, `cloudflare-builds`, `cloudflare-observability`, and `cloudflare-docs` (plus the Cloudflare marketplace plugin).

**Use the TPG account**, not a personal/side account:

| Resource | Value |
|----------|--------|
| Account ID | `2b2afe6fab9768426c7b7c2b97a02d94` |
| Worker | `fub-isa-api` |
| D1 name / id | `fub-isa` / `f8eb1d84-8ddc-4140-9e63-3cc075d4296f` |

After OAuth, in chat or MCP tools: `accounts_list` → `set_active_account` with `activeAccountIdParam` = account ID above → `d1_databases_list` must include **`fub-isa`** → `workers_list` must include **`fub-isa-api`**.

If MCP shows a different account (e.g. only unrelated D1 DBs, zero Workers), disconnect the three account-scoped servers in **Cursor Settings → MCP**, re-authenticate, and pick the TPG org. MCP OAuth is independent of `wrangler login` — configure both.

**Wrangler CLI** (deploy/migrate): from `apps/api`, `npx wrangler whoami` must succeed; use the same account ID in `CLOUDFLARE_ACCOUNT_ID` when using an API token.
- Node **24** and npm **11** aligned with CI (see [`CONTRIBUTING.md`](../CONTRIBUTING.md)).

## Documentation quality audit

- Run **`npm run docs:audit`** from repo root; see [Documentation audit](runbooks/documentation-audit.md) for tiers, report path, and CI behavior.

## Deploy (happy path)

From repository root after merge to `main` and green CI:

1. **Remote D1 migrations** (if any new files under `apps/api/migrations/`):

   ```bash
   npm run migrate:remote
   ```

2. **Worker**

   ```bash
   npm run deploy:api
   ```

3. **Pages** (if SPA or shared package changed)

   ```bash
   npm run build:web
   npm run deploy:web
   ```

4. **Webhooks** — Re-run registration only if the Worker **public webhook URL** changed:

   ```bash
   npm run register:webhooks
   ```

   Details: [`DEPLOY.md`](../DEPLOY.md).

### CI auto-deploy

Push to `main` can trigger [`.github/workflows/deploy-fub-isa-api.yml`](../.github/workflows/deploy-fub-isa-api.yml) and [`.github/workflows/deploy-fub-isa-web.yml`](../.github/workflows/deploy-fub-isa-web.yml) when path filters match. Forks without `CLOUDFLARE_API_TOKEN` fail fast with an explicit error. D1 migrations are **not** applied by CI by design.

## Smoke checks (production)

Run after deploy:

| Check | Expected |
|-------|----------|
| `GET https://fub-isa-api.tpg-cloudflare.workers.dev/healthz` | `200`, `{"ok":true}` |
| `GET https://isa-web.theperry.group/` | `200`, SPA loads |
| `GET https://isa-web.theperry.group/api/auth/me` without cookie | `401`, `auth_required` (proves Worker route + guard) |

<!-- TODO[Hephaestus-docs]: VERIFY owner=[Name] — Confirm smoke URLs if custom domains change. -->

## Rollback

### Worker

1. Cloudflare dashboard → Workers → `fub-isa-api` → **Deployments** → select previous version → **Rollback** (or redeploy known-good git SHA via `npm run deploy:api` from that commit).

2. If rollback is due to **bad D1 migration**, restoring data may require a point-in-time strategy (D1 backups / support); prefer forward-fix migrations when possible.

### Pages

Pages → `fub-isa-web` → **Deployments** → promote a prior successful deployment to production.

### Database

Migrations are additive in normal practice. Do not drop columns in place without an ADR and backup plan.

## Debugging

### Worker logs

```bash
cd apps/api
npx wrangler tail
```

Filter for your route, errors, or cron job identifiers.

### Local API

```bash
npm run dev:api
```

Use `apps/api/.dev.vars` with `ENVIRONMENT=development` for local webhook testing without production signature enforcement (see `.cursorrules`).

### Vitest / pytest

```bash
npm run typecheck
npm test
npm --workspace apps/web run test
pytest -q
```

Integration tests against live FUB are marked `integration` and skipped by default (`pyproject.toml`).

## Incident response (basics)

1. **User-visible outage** — Check Cloudflare status, Worker errors in tail, recent deploys.
2. **401 for all API** — Cookie secret rotated without updating users? `cookieGuard` disabled? Check Worker boot logs for warnings.
3. **Webhooks failing** — Signature mismatch (wrong `X-System-Key`), body altered by middleware, or URL not registered in FUB.
4. **Stale metrics** — Cron disabled? Webhook delivery backlog? Consider reconcile admin routes (auth-gated) per `DEPLOY.md`.

Escalation contacts: see root [`README.md`](../README.md) **Key contacts**.

## Secrets rotation

- Rotating **Cloudflare API token** used in GitHub Actions: update repository secret, re-run a workflow to verify.
- Rotating **FUB API keys** or **system key**: update Worker secrets; if system key used for webhook HMAC, ensure FUB webhook configuration still matches.
