# Glossary and onboarding checklist

## Glossary

| Term | Meaning |
|------|---------|
| **Hephaestus** | Internal codename for this repository (Python SDK + ISA dashboard). |
| **FUB** | Follow Up Boss — CRM platform ([API docs](https://docs.followupboss.com/)). |
| **ISA** | Inside Sales Agent — role whose live-transfer workflow is tracked on the dashboard. |
| **D1** | Cloudflare’s SQLite-backed edge database binding (`DB` in Worker). |
| **TE** | Transfer event — persisted row tracking transfer lifecycle / QA (`transfer_events`). |
| **tag_events** | One row per `(tag, fub_person_id)` **current state**, kept in sync with FUB. |
| **tag_event_log** | Append-only **history** for date-range KPIs (first-occurrence semantics). |
| **KPI** | Dashboard summary metrics derived from `tag_event_log` and related tables. |
| **Worker** | Cloudflare Worker project `fub-isa-api` (`apps/api`). |
| **Pages** | Cloudflare Pages project `fub-isa-web` (`apps/web`). |
| **Wrangler** | Cloudflare CLI for deploy, secrets, D1 migrations, tail. |

## Acronyms

| Acronym | Expansion |
|---------|-----------|
| ADR | Architecture Decision Record (`docs/adr/`, narrative in `memory-bank/decisions.md`) |
| CTE | Common Table Expression (SQL) |
| PBKDF2 | Password-Based Key Derivation Function 2 (auth) |
| SPA | Single-page application (`apps/web`) |

## Environment variables and secrets

### Python SDK (local / scripts)

| Variable | Purpose |
|----------|---------|
| `FOLLOW_UP_BOSS_API_KEY` | REST API key |
| `X_SYSTEM` | Optional system name header |
| `X_SYSTEM_KEY` | Optional system key (also used for webhook HMAC with FUB) |

### Worker (`apps/api` — see `DEPLOY.md` and `.dev.vars`)

**Secrets** (typical production — names not exhaustive):

- `FOLLOW_UP_BOSS_API_KEY`, `FOLLOW_UP_BOSS_X_SYSTEM_KEY` (or equivalents documented in `DEPLOY.md`)
- `AUTH_COOKIE_SECRET`, `AUTH_USERS_JSON`
- Optional AI provider keys

**Vars** (non-secret config in `wrangler.toml` `[vars]`):

- `ENVIRONMENT` — `production` vs `development` affects webhook signature enforcement

**Local file:** `apps/api/.dev.vars` — gitignored; used by `wrangler dev`. Never commit.

### Pages build

| Variable | Purpose |
|----------|---------|
| `VITE_API_BASE_URL` | Empty in production for same-origin `/api/*` |
| `VITE_FUB_APP_BASE` | Optional override for “Open in FUB” URLs |

### CI (GitHub Actions)

| Secret | Purpose |
|--------|---------|
| `CLOUDFLARE_API_TOKEN` | Deploy Worker / Pages from Actions |
| `CLOUDFLARE_ACCOUNT_ID` | Explicit account binding for Wrangler |

Do not commit secrets; use `wrangler secret put` and GitHub **Secrets**.

## 3-day ramp-up for new engineers

### Day 1 — Orientation and local Python

- [ ] Clone repo; read root [`README.md`](../README.md) and [`docs/architecture.md`](architecture.md).
- [ ] Set remotes: **`origin`** = your fork or primary workspace; **`upstream`** = `theperrygroup/follow-up-boss` when applicable ([`memory-bank/projectBrief.md`](../memory-bank/projectBrief.md)).
- [ ] `pip install -e ".[dev]"` and `pytest -q` (expect integration tests deselected unless you opt in).
- [ ] Skim [`memory-bank/projectBrief.md`](../memory-bank/projectBrief.md) and [`memory-bank/techContext.md`](../memory-bank/techContext.md).

### Day 2 — TypeScript monorepo and Worker

- [ ] `npm ci` at repo root (Node 24 + npm 11 recommended).
- [ ] `npm run typecheck`, `npm test`, `npm --workspace apps/web run test`.
- [ ] Read webhook verification entrypoint and [`CONTRIBUTING.md`](../CONTRIBUTING.md) CI section.
- [ ] Trace one dashboard read route from `apps/web/src/lib/api.ts` to `apps/api/src/routes/`.

### Day 3 — Deploy path and smoke

- [ ] Read [`DEPLOY.md`](../DEPLOY.md) and [`docs/runbooks.md`](runbooks.md).
- [ ] Run `npm run dev:api` and `npm run dev:web` locally (no production secrets required for basic UI; auth may use local `.dev.vars`).
- [ ] Perform read-only smoke against staging or production URLs **if** your lead grants access (healthz, `/` , `/api/auth/me` without cookie → 401).

After day 3 you should be able to open a small PR (docs fix or test) unassisted.
