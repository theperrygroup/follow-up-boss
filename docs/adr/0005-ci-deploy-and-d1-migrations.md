# ADR 0005: CI push-to-deploy vs operator-run D1 migrations

**Status:** Accepted  

**Context**

The team wanted faster delivery: push to `main` should deploy the Worker and Pages after tests pass. At the same time, applying D1 migrations remotely on every deploy risks unreviewed schema drift or partial failure modes.

**Decision**

- **GitHub Actions** workflows deploy **`fub-isa-api`** and **`fub-isa-web`** on path-filtered pushes to `main` when secrets exist, after **typecheck**, **Vitest** (API + web as configured), and **pytest** (with integration tests deselected by default via `pyproject.toml`).
- **Remote D1 migrations** (`npm run migrate:remote`) remain **operator-run**, not embedded in the deploy workflows.

Fork safety: workflows include an explicit step that fails with a clear message when `CLOUDFLARE_API_TOKEN` is missing.

**Consequences**

- Every merge that includes a migration file still requires a human to run `migrate:remote` before or after deploy as per runbook.
- CI and local Node versions are pinned to **Node 24** / **npm 11** to match lockfile behavior (see decisions log 2026-05-02 PM).

**Related narrative:** [`memory-bank/decisions.md`](../../memory-bank/decisions.md) — **2026-05-02 (PM): CI auto-deploys both Worker and Pages…** and related CI ADRs.
