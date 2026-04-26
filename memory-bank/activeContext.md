# Active Context

**Codename:** Hephaestus (Python SDK) + ISA Live Transfer Dashboard (TypeScript / Cloudflare)

## Current Focus

Live cookie auth is now in production. v2 self-service password reset is
**deferred** per the 2026-04-26 decisions entry; full spec lives in
[memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md).

**Production state — 2026-04-26 PM after Plan B deploy:**
- Worker `fub-isa-api` is on version `4c506e66-4670-420b-9df1-5f0d38cabc13`
  (commit `fb33a0a`). New routes bound:
  `https://fub-isa-api.tpg-cloudflare.workers.dev`,
  `isa-web.theperry.group/api/*` (zone `theperry.group`),
  cron `* * * * *`.
- Pages production deploy on branch `main`, source commit `fb33a0a`,
  alias `https://7e765375.fub-isa-web.pages.dev`. Custom domain
  `https://isa-web.theperry.group` is serving asset hash `index-Ch8rUe9m.js`,
  matching the local build output (relative `/api/*` calls).
- Worker secrets after deploy: `AUTH_COOKIE_SECRET` (32-byte random hex,
  generated via `openssl rand -hex 32 | wrangler secret put`),
  `AUTH_USERS_JSON` (two-record array for `john@theperry.group` and
  `john.barry@theperry.group`, each with their own PBKDF2 hash),
  plus the existing `FOLLOW_UP_BOSS_*` trio. Legacy
  `FOLLOW_UP_BOSS_WEBHOOK_SECRET` is unused and safe to delete.
- Verification curls: `/api/auth/me` and `/api/isas` both return
  `401 {"error":"auth_required"}` on both `isa-web.theperry.group` and
  `fub-isa-api.tpg-cloudflare.workers.dev`. `POST /api/auth/login` with bogus
  creds returns `401 {"error":"invalid_credentials"}` and is byte-identical
  for known-but-wrong-password vs. unknown-email (no enumeration).
- `wrangler tail` over ~45s captured 6 × 200 + 6 × 401, zero exceptions, zero
  `Cookie auth disabled` / `Access guard disabled` warnings — both gates are
  reading their secrets and operating cleanly.
- Cloudflare Access remains **declined**; `accessGuard` is retained as a
  self-disabled kill-switch. See the two 2026-04-26 entries in the decisions
  log.

## Last Completed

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
