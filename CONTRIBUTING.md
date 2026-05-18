# Contributing to Hephaestus (`follow-up-boss`)

**Codename:** Hephaestus — published Python package **`follow-up-boss`** (`import follow_up_boss`) plus the **ISA Live Transfer Dashboard** under `apps/` and `packages/`.

## Repository and branching

- Canonical organization repo: **[theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss)**.
- Use **`origin`** for your primary workspace remote and **`upstream`** for the organization copy when syncing; do not drop `upstream` without an explicit decision (see [`memory-bank/projectBrief.md`](memory-bank/projectBrief.md)).

Typical flow:

1. Branch from `main` (`feature/…` or `fix/…`).
2. Open PRs against the repo your team uses for review (often `upstream/main`).

## PR checklist

- [ ] **Scope** — Smallest change that solves the problem; no unrelated refactors.
- [ ] **Tests** — Add or update tests for behavior changes:
  - Python: `pytest` from repo root (with dev extras installed).
  - API: `npm test` (Vitest in `apps/api`).
  - Web: `npm --workspace apps/web run test`.
- [ ] **Types** — `npm run typecheck` (both workspaces).
- [ ] **Documentation audit** — When touching Tier 1 surfaces (`packages/shared`, `apps/api/src/routes`, `apps/api/migrations`, `follow_up_boss/`, or paths matching compliance keywords), run `npm run docs:audit` locally. If CI enforces the audit without `continue-on-error`, PRs must be green.
- [ ] **Python style** — `black follow_up_boss tests` and `isort follow_up_boss tests` for library changes.
- [ ] **Secrets** — Never commit API keys, hashes, or `.dev.vars`.
- [ ] **Docs** — If you change routes, auth, webhooks, D1 schema, deploy workflows, or CI gates: update [`docs/architecture.md`](docs/architecture.md) and/or an ADR under [`docs/adr/`](docs/adr/README.md) in the same PR (or same-day follow-up with an issue link).
- [ ] **Memory bank** — For Cursor/agents following `.cursorrules`, update [`memory-bank/activeContext.md`](memory-bank/activeContext.md) and [`memory-bank/progress.md`](memory-bank/progress.md) after meaningful work.

## Local development

### Python SDK

```bash
pip install -e ".[dev]"
pytest -q
```

Default pytest config excludes `integration` and `slow` markers. Live FUB API tests require env vars and `-m integration` when you intend to run them.

### Monorepo (dashboard)

Use **Node 24** and **npm 11** to match CI, root `package.json` `engines`, and `DEPLOY.md`.

```bash
npm ci
npm run typecheck
npm test
npm --workspace apps/web run test
```

Local servers (run in separate terminals):

```bash
npm run dev:api   # Worker locally
npm run dev:web   # Vite
```

## CI/CD (GitHub Actions)

| Workflow | When | What |
|----------|------|------|
| [`ci.yml`](.github/workflows/ci.yml) | PR and push to `main` | `npm ci` → typecheck → Vitest API → Vitest web; Python **3.8** and **3.11** matrix with `pip install -e ".[dev]"` → `pytest -q` |
| [`deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) | Push to `main` (path filters) | Gates then `wrangler deploy` for Worker `fub-isa-api` when `CLOUDFLARE_API_TOKEN` is set |
| [`deploy-fub-isa-web.yml`](.github/workflows/deploy-fub-isa-web.yml) | Push to `main` (path filters) | Gates, `build:web`, then Pages deploy when token is set |

Forks without Cloudflare secrets should fail the deploy jobs with an explicit **Require Cloudflare API token** error — that is expected.

**D1:** Migrations are **not** applied by CI deploy; operators run `npm run migrate:remote` per [`docs/runbooks.md`](docs/runbooks.md) and [`DEPLOY.md`](DEPLOY.md).

## Debugging tips

- **Worker:** `cd apps/api && npx wrangler tail`
- **Vitest:** run a single file with `npm --workspace apps/api run test -- path/to/file.test.ts`
- **pytest:** `pytest -q path/to/test_file.py`

## Runbooks and deploy

See **[`docs/runbooks.md`](docs/runbooks.md)** (smoke checks, rollback, incidents) and **[`DEPLOY.md`](DEPLOY.md)** (first-time setup, secrets, webhooks).

## Where to read first

1. [`README.md`](README.md)
2. [`docs/architecture.md`](docs/architecture.md)
3. [`memory-bank/decisions.md`](memory-bank/decisions.md) for full ADR-style history
