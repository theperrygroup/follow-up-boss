# Roadmap, maintenance, and technical debt

Items are grouped into **Maintenance**, **Technical debt**, and **Features**. Priorities: **P1** (do soon), **P2** (planned), **P3** (nice-to-have / deferred).

Seeded from [`memory-bank/progress.md`](../memory-bank/progress.md) and [`memory-bank/activeContext.md`](../memory-bank/activeContext.md). Dates in narrative history are not guaranteed current—use git and Cloudflare dashboards as source of truth.

<!-- TODO[Hephaestus-docs]: VERIFY owner=[Name] — Reconcile roadmap quarterly against progress.md. -->

---

## Maintenance

| ID | Priority | Item | Notes |
|----|----------|------|-------|
| M-1 | P1 | **Cloudflare API token hygiene** | If a token was exposed, rotate in Cloudflare dashboard and update GitHub repo secret `CLOUDFLARE_API_TOKEN`; verify deploy workflow. See activeContext 2026-05-02. |
| M-2 | P2 | **Webhook health** | Periodically run `npm run register:webhooks` against the canonical Worker URL after URL or subscription changes (`DEPLOY.md`). |
| M-3 | P2 | **PyPI releases** | SDK changes ship in git; PyPI cadence is explicit release train (version + CHANGELOG). Not every merge publishes. |
| M-4 | P3 | **Remove legacy `FOLLOW_UP_BOSS_WEBHOOK_SECRET`** | If still present in Cloudflare secrets, delete via `wrangler secret delete` when confirmed unused. |

---

## Technical debt

| ID | Priority | Item | Notes |
|----|----------|------|-------|
| D-1 | P3 | **Docs drift watch** | `DEPLOY.md`, `package.json` `engines`, and CI all expect **Node 24** / **npm 11**; re-verify if any workflow changes `node-version`. |
| D-2 | P2 | **Integration pytest in CI** | Live FUB tests are `integration`-marked and deselected by default; optional gated workflow if secrets are ever supplied. |
| D-3 | P3 | **Historical comms backfill** | ISA Communication Volume may lack pre-webhook email/SMS history; optional script pacing vs FUB API (`progress.md` deferred). |
| D-4 | P3 | **Worker custom domain** | e.g. dedicated API hostname on `theperry.group` vs `*.workers.dev` only—CORS / same-origin implications. |
| D-5 | P3 | **Cosmetic CI noise** | e.g. stray `console.warn` in Vitest fixtures—non-blocking cleanup. |

---

## Features

| ID | Priority | Item | Notes |
|----|----------|------|-------|
| F-1 | P2 | **Auth v2** | Self-service password reset, D1 users—see [`memory-bank/v2-password-reset-plan.md`](../memory-bank/v2-password-reset-plan.md); do not start without re-reading that plan. |
| F-2 | P3 | **AI UI** | Per-row summarize, coach notes (Workers AI + AI Gateway). |
| F-3 | P3 | **Hardening v2** | SSE live feed, broader Vitest, observability (e.g. Sentry-style), `fetchPerson` retries. |
| F-4 | P3 | **Python SDK expansion** | Endpoint coverage in user-prioritized batches per `progress.md` (`python-sdk-next-milestones`). |

---

## Risk areas to monitor

- **Webhook signature regressions** — Any change to raw body handling or middleware ordering can break `FUB-Signature` verification in production.
- **Cookie auth kill-switch** — Empty secrets open `/api/*`; boot warnings should be monitored.
- **D1 migration drift** — Skipping `migrate:remote` after schema change causes runtime errors.
- **Pace / funnel math changes** — Operator-facing; require Vitest + validation copy updates; see `memory-bank/decisions.md` for pace chart ADR chain.
