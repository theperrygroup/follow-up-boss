# Architecture overview — Hephaestus

This document describes the **ISA Live Transfer Dashboard** and how it sits beside the **Python SDK** in one repository. For deployment steps see [`DEPLOY.md`](../DEPLOY.md). For decision history see [`memory-bank/decisions.md`](../memory-bank/decisions.md) and [`adr/README.md`](adr/README.md).

## System context

The monorepo contains:

1. **`follow_up_boss/`** — Synchronous HTTP client (`requests`) for the [Follow Up Boss REST API](https://docs.followupboss.com/).
2. **`apps/api`** — Cloudflare Worker (Hono): webhooks, authenticated JSON API, cron, D1 access.
3. **`apps/web`** — Cloudflare Pages: Vite + React + Recharts SPA.
4. **`packages/shared`** — Shared TypeScript types and ISA tag constants (`@fub-isa/shared`).

## High-level diagram

```mermaid
flowchart TB
  subgraph clients [Clients]
    Browser[Browser_SPA]
    FUB[FUB_Platform]
  end
  subgraph cloudflare [Cloudflare]
    Pages[Pages_fub-isa-web]
    Worker[Worker_fub-isa-api]
    D1[(D1_SQLite)]
  end
  Browser -->|"same-origin /api/*"| Worker
  Browser -->|"static assets"| Pages
  FUB -->|"HTTPS webhooks POST"| Worker
  Worker --> D1
  Worker -->|"REST on demand"| FUB
```

Production URLs (see [`.cursorrules`](../.cursorrules)):

- API (Worker): `https://fub-isa-api.tpg-cloudflare.workers.dev`
- Web (Pages): `https://isa-web.theperry.group` (primary), `https://fub-isa-web.pages.dev` (fallback)
- Same-origin: Worker route `isa-web.theperry.group/api/*` so the SPA uses relative `/api/*` with `VITE_API_BASE_URL` empty.

## Data flows

### Dashboard read path

1. User authenticates via `POST /api/auth/login` (public); Worker sets HttpOnly signed cookie.
2. SPA calls `GET /api/*` stats and settings routes with `credentials: "include"`.
3. Worker reads D1 (tag history, transfer events, funnel tables, settings) and returns JSON.

For **Handoff agent work-back** (`GET /api/stats/handoff-agent-workback`) — cohort, dual horizons (168h SLA vs activity window), receiving-agent tiers, schema v3 diagnostics, and FUB limitations — see [`docs/handoff-workback.md`](handoff-workback.md).

### Webhook write path

1. FUB delivers signed payloads to Worker webhook routes.
2. Worker verifies `FUB-Signature` using `HMAC-SHA256(X-System-Key, base64(rawBody))` per FUB docs (see [`apps/api/src/webhooks/verify.ts`](../apps/api/src/webhooks/verify.ts)).
3. Handlers upsert leads, `tag_events`, `tag_event_log`, `transfer_events`, funnel-related tables, etc., in bounded batches (`Promise.allSettled` for per-person isolation where applicable).

### Optional cron / backfill

Scheduled handlers in [`apps/api/src/cron/`](../apps/api/src/cron/) and `wrangler.toml` triggers perform sweeps and backfills; see `DEPLOY.md` for flags.

## External dependencies

| Dependency | Use |
|------------|-----|
| Follow Up Boss REST API | Worker `FubClient` for reconcile, backfill, event fetches |
| Follow Up Boss webhooks | Ingestion; requires account-owner API key only for subscription management (scripts), not for runtime webhook verification |
| Cloudflare Workers / Pages / D1 | Runtime and data store |
| GitHub Actions | CI on PR/push; optional deploy workflows with Cloudflare API token |

## Auth and security model

### Dashboard API (`/api/*`)

- **Cookie auth:** Signed `auth` cookie (HMAC-SHA-256) after PBKDF2 password verify; see [`apps/api/src/lib/cookieAuth.ts`](../apps/api/src/lib/cookieAuth.ts).
- **Kill-switch:** If `AUTH_COOKIE_SECRET` or `AUTH_USERS_JSON` is empty in production, `cookieGuard` self-disables with a boot warning (documented in `.cursorrules`). Same pattern retained for future Cloudflare Access (`accessGuard`) without enabling Access today.

### Webhooks (`/webhooks/*`)

- **Not** gated by cookie auth.
- In `ENVIRONMENT=production`, signature verification is enforced. Local dev typically uses `ENVIRONMENT=development` in `apps/api/.dev.vars` to bypass signature checks.

### Secrets

- Worker secrets via `wrangler secret put` — never commit real keys. User directory lives in `AUTH_USERS_JSON` secret as JSON array of `{ email, passwordHash }`.

## Scalability and constraints

- **Worker CPU time** — Long reconcile paths batch D1 statements to stay within subrequest/CPU limits; heavy work is operator-triggered or cron-scoped.
- **D1** — SQLite semantics; migrations are forward-applied; no automatic `migrate:remote` in deploy workflows (operator-run; see ADR `0005`).
- **Pages** — Static SPA; chart bundles can be large; lazy-load heavy chart code where the app already does.
- **FUB rate limits** — REST client and scripts must respect FUB limits; webhook path is push-based.

## Python SDK vs Worker

The SDK is **not** embedded in the Worker. The Worker uses its own TypeScript `FubClient`. Changes to FUB behavior may require updates in both places for parity.
