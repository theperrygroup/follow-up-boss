# Active Context

**Codename:** Hephaestus (Python SDK) + ISA Live Transfer Dashboard (TypeScript / Cloudflare)

## Current Focus

Open the PR for `feat/isa-dashboard-monorepo-deploy` and pick the first dashboard follow-up
(Cloudflare Access lockdown, custom domain, AI UI, hardening v2).

## Last Completed

- Merged the standalone `fub-isa-dashboard` repo into this one as a **polyglot monorepo**
  under `apps/api` (Cloudflare Worker, Hono), `apps/web` (Vite + React + Recharts), and
  `packages/shared` (TS types + ISA tag constants). Root npm workspaces, `tsconfig.base.json`,
  and `DEPLOY.md` added; `.gitignore` updated for `node_modules` / `.wrangler` / `.dev.vars` /
  `dist`; consolidated `.env.example` covers both Python SDK and TS dashboard.
- Deployed the **first** Cloudflare stack:
  - Worker → `https://fub-isa-api.tpg-cloudflare.workers.dev` (cron `* * * * *` for
    `sweepMonitoring`, which also probabilistically prunes `webhook_log`).
  - D1 → `fub-isa` (`f8eb1d84-8ddc-4140-9e63-3cc075d4296f`), all migrations applied.
  - Pages → `https://fub-isa-web.pages.dev`, calling the Worker directly via CORS
    (Pages `_redirects` does not support cross-zone proxying, so we baked
    `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` into
    `apps/web/.env.production`).
- Registered FUB webhooks idempotently against the live Worker for `peopleTagsCreated`,
  `peopleUpdated`, `callsCreated` (ids 250 / 251 / 252) using a one-shot owner-key
  override. Discarded the owner key — runtime keeps using a sub-user key for outbound
  reads.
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
- Cloudflare Access is **deferred**: `accessGuard` self-disables when
  `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are empty so the dashboard can be public
  for v1; a boot-time `console.warn` makes the state visible in `wrangler tail`.

## Immediate Next Step

Push `feat/isa-dashboard-monorepo-deploy` and open a PR against `johnbarry-tpg/follow-up-boss:main`
that summarizes deployed URLs, secrets set, and the follow-up backlog.

## Open Questions

(none — Access lockdown, custom domain, AI UI, and hardening v2 will be tracked as
separate post-merge follow-ups.)

## Notes for Next Session

- **`origin`:** [johnbarry-tpg/follow-up-boss](https://github.com/johnbarry-tpg/follow-up-boss) (private) — default `git push` / `git pull`.
- **`upstream`:** [theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss) — use `git fetch upstream` and merge or PR when syncing with the org copy.
- README and `pyproject.toml` URLs still point at **theperrygroup/follow-up-boss** (public package metadata); change only if you intentionally want PyPI/docs to reference the personal repo.
- Internal codename remains **Hephaestus**; PyPI name remains **follow-up-boss**.
- Dashboard live URLs:
  - API / Worker: `https://fub-isa-api.tpg-cloudflare.workers.dev`
  - Web / Pages: `https://fub-isa-web.pages.dev`
- Dashboard secrets stored in the Worker (`wrangler secret list` for current names):
  `FOLLOW_UP_BOSS_API_KEY`, `FOLLOW_UP_BOSS_X_SYSTEM_KEY`. The legacy
  `FOLLOW_UP_BOSS_WEBHOOK_SECRET` is still there but unused — safe to delete.
- FUB webhook ids: `peopleTagsCreated=250`, `peopleUpdated=251`, `callsCreated=252`.
