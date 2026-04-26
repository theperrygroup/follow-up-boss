# Architectural Decisions

**Codename:** Hephaestus

## Template for new entries:
### YYYY-MM-DD: [Decision Title]
**Decided:** [What was chosen]
**Reason:** [Why]
**Rejected alternatives:** [What was NOT chosen and why]
**Do not suggest:** [Explicit instruction to Cursor]

---

### 2026-04-25: Project codename Hephaestus
**Decided:** This repository is identified everywhere as **Hephaestus** (docs, rules, memory-bank, package metadata description).
**Reason:** Single internal name for the project while keeping the PyPI distribution name `follow-up-boss` unchanged.
**Rejected alternatives:** Renaming the PyPI package to match the codename (would break installs and imports).
**Do not suggest:** Dropping the codename from new docs or referring to the repo only by the folder name when a human-facing label is appropriate.

---

### 2026-04-25: README and Cursor rules match Python client reality
**Decided:** README states clearly that **theperrygroup/follow-up-boss** is the canonical remote for *this* codebase (not a parallel “effort elsewhere”). `.cursorrules` and `memory-bank/techContext.md` describe the Python `follow_up_boss` / `tests` layout and stack, not Node/Express/Prisma.
**Reason:** Avoid misleading contributors and assistants about repo identity and technology.
**Rejected alternatives:** Leaving a Node-oriented `.cursorrules` “for future app work” (would contradict the actual repository contents).
**Do not suggest:** Reintroducing an Express/`src/` stack description for this repo without an explicit project scope change.

---

### 2026-04-25: Memory-bank canonical remote references corrected
**Decided:** Memory-bank files must use **theperrygroup/follow-up-boss** as the canonical GitHub remote; **Hephaestus** remains an internal codename only.
**Reason:** Contradictory remote names in internal docs cause contributor confusion and conflict with actual git configuration.
**Rejected alternatives:** Keeping a codename-based remote alias in memory-bank while using `theperrygroup/follow-up-boss` in README and package metadata.
**Do not suggest:** Treating the internal codename as a separate repository remote unless the repository is explicitly renamed.

---

### 2026-04-25: Personal private `origin` plus org `upstream`
**Decided:** This checkout uses **`origin` → johnbarry-tpg/follow-up-boss** (private, full history pushed) and **`upstream` → theperrygroup/follow-up-boss** for optional fetch/merge or cross-repo PRs. README and `pyproject.toml` continue to link **theperrygroup/follow-up-boss** unless a deliberate publication change is requested.
**Reason:** Satisfies a personal private GitHub home for day-to-day pushes while preserving a clear path to stay aligned with the organization repository.
**Rejected alternatives:** Replacing all README/pyproject URLs with the personal repo without an explicit product decision (would confuse PyPI users if the “official” repo stays under the org).
**Do not suggest:** Removing `upstream` or force-pushing to it from this workspace without explicit instruction.

---

### 2026-04-25: Polyglot monorepo for Python SDK + ISA Dashboard
**Decided:** The ISA Live Transfer Dashboard (TypeScript / Cloudflare Worker + Pages + D1) lives **inside** `johnbarry-tpg/follow-up-boss` under `apps/api`, `apps/web`, and `packages/shared`. Python SDK keeps the existing `follow_up_boss/` and `tests/` layout. Root manages the JS/TS workspace via npm workspaces and `tsconfig.base.json`. Python tooling is unaffected.
**Reason:** Single source of truth for everything that talks to FUB; the dashboard re-uses domain knowledge from the SDK and shares an issue tracker / PR review surface. A separate repo would have made it harder to evolve them in lockstep.
**Rejected alternatives:** Keeping the dashboard in a sibling repo (extra context-switching, duplicated env / docs); flattening the dashboard into the package (would pollute the PyPI distribution).
**Do not suggest:** Re-applying the Python `.cursorrules` to TypeScript files under `apps/`, or treating `apps/` and `packages/` as Python sources.

---

### 2026-04-25: FUB webhook signing follows FUB's official scheme
**Decided:** The Worker verifies inbound FUB webhooks with `HMAC-SHA256(key = X-System-Key, message = base64(rawBody))` and reads the `FUB-Signature` header — the exact algorithm documented at https://docs.followupboss.com/reference/webhooks-guide. The previously-planned `FOLLOW_UP_BOSS_WEBHOOK_SECRET` env var is deprecated and unused; it remains optional in the type only for backwards-compat.
**Reason:** FUB does not expose a per-subscription HMAC secret. Reusing the X-System-Key (which is already required for outbound calls) means signature verification "just works" for real deliveries, with no FUB-side configuration step.
**Rejected alternatives:** Continuing to ship a hand-rolled `FOLLOW_UP_BOSS_WEBHOOK_SECRET` (would have failed every real signature check); reading `X-FUB-Signature` (FUB sends `FUB-Signature`, no `X-` prefix); HMACing the raw body (FUB HMACs `base64(body)`).
**Do not suggest:** Reintroducing a separate webhook secret, signing the raw body without base64-encoding first, or relying on the legacy `X-FUB-Signature` header name.

---

### 2026-04-25: Cloudflare Access deferred for v1 dashboard
**Decided:** Ship v1 of the dashboard public on `*.workers.dev` / `*.pages.dev` with `accessGuard` self-disabling when `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are empty. Worker still runs with `ENVIRONMENT=production` so FUB webhook signature verification is enforced. A `console.warn` at boot makes the no-Access state obvious in `wrangler tail`.
**Reason:** Unblocks first real deploy and end-to-end verification without prerequisite Zero Trust setup. The Access middleware is in place, so the lockdown is a config flip — not a refactor.
**Rejected alternatives:** Holding the deploy until Access is configured (delays validation of the whole pipeline); dropping the Access middleware entirely (would have to be rebuilt later); also disabling signature verification (would let anyone spoof FUB webhooks).
**Do not suggest:** Removing the `accessGuard` or the boot warning, or letting `ENVIRONMENT=development` ship to production.

---

### 2026-04-25: Cross-zone Pages → Worker uses CORS, not `_redirects`
**Decided:** The Pages app calls the Worker directly via CORS, with `apps/web/.env.production` baking `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` and the Worker's CORS middleware allowing `*` while the public origin is intentionally permissive. `apps/web/public/_redirects` is preserved as a no-op for future use behind a custom domain.
**Reason:** Cloudflare Pages `_redirects` with status `200` only routes within the same zone; it cannot proxy `*.pages.dev → *.workers.dev`. Empirically confirmed during deploy: `/api/...` returned the SPA shell instead of JSON.
**Rejected alternatives:** Continuing to fight `_redirects` (impossible by design); putting Pages and Worker behind a Worker route on a custom domain (correct long-term answer; deferred until we own a domain to point at this).
**Do not suggest:** Re-enabling `credentials: "include"` while `Access-Control-Allow-Origin: *` is in use, or putting `_redirects` back as the cross-origin path.

---

### 2026-04-25: Separate operational status from human QA review status
**Decided:** Keep `transfer_events.status` strictly for monitoring lifecycle (`monitoring` / `resolved` / `stale`) and add a separate durable QA field (`qa_status` with `pending` / `approved` / `rejected`, plus `qa_status_at`) for human call-audit labeling and downstream reporting.
**Reason:** One column cannot safely represent both automation lifecycle state and human quality disposition without ambiguity, reporting errors, and brittle UI behavior.
**Rejected alternatives:** Reusing `transfer_events.status` for QA labels (breaks sweep logic and existing status filters); storing QA only in front-end state (not durable for audit/reporting).
**Do not suggest:** Overloading lifecycle `status` with QA outcomes or adding a manual save workflow for QA selection.

---

### 2026-04-26: Preserve `leads.tag_state_json` outside the `peopleTagsCreated` path
**Decided:** Split the lead upsert into two methods on `Db` (`apps/api/src/services/d1.ts`): `upsertLeadFromPerson(person)` is the only caller allowed to mutate `tag_state_json` and is used exclusively from `processPersonTagsChange` (the `peopleTagsCreated` handler); a new sibling `upsertLeadProfile(person)` refreshes phone / email / source / `last_seen_assigned_user_id` only and is used by the `peopleUpdated` handler (`maybeResolveTransfer` for both the monitoring and no-monitoring branches) and by the `sweepMonitoring` cron. New rows are still seeded with the literal `'[]'` empty tag list on insert; the conflict UPDATE clause for `upsertLeadProfile` does not list `tag_state_json` at all.
**Reason:** FUB does not guarantee delivery order between `peopleTagsCreated` and `peopleUpdated` (or between either and the next sweep tick). The previous single-method upsert overwrote `tag_state_json` with FUB's then-current tag list on every call, so any non-tag webhook (or sweep cycle) that landed before the matching `peopleTagsCreated` would push the diff baseline forward and cause `diffNewIsaTags` to return empty — silently dropping the `tag_events` insert and (for `ISA_TRANSFER_SUCCESSFUL`) the `transfer_events` monitoring start.
**Rejected alternatives:** Adding a boolean opts flag (e.g. `{ syncTagState }`) to the existing method (subtle conditional behavior; default would either keep the bug or quietly change the sole tag-aware caller); moving the diff into `peopleUpdated` as a fallback (adds dedupe complexity that D1 cannot do atomically without a carefully designed unique constraint on `tag_events` — see the separate decision on accepting that residual risk); writing `tag_state_json = COALESCE(...)` in the existing path (still fragile under cross-handler races).
**Do not suggest:** Reintroducing `tag_state_json = excluded.tag_state_json` in `upsertLeadProfile`'s conflict UPDATE; calling `upsertLeadFromPerson` from `peopleUpdated`, the cron sweep, or any other path that did not just observe a tag-creation event; collapsing the two methods back into one without an alternative cross-handler tag-state guard.

---

### 2026-04-26: No `peopleUpdated` tag-diff fallback (accepted residual risk)
**Decided:** Do not run `diffNewIsaTags` from the `peopleUpdated` webhook as a defensive fallback for the case where FUB might fail to emit `peopleTagsCreated` for an ISA tag. Continue to rely on `peopleTagsCreated` as the sole authoritative tag-event source.
**Reason:** All observed FUB traffic during smoke testing fired `peopleTagsCreated` reliably (579 entries in `webhook_log` during the audit window), and the bug fix above (preserving `tag_state_json` outside that path) is sufficient to keep the diff baseline stable across out-of-order deliveries. Adding a second tag-diff site would require dedupe protection on both `tag_events` and `transfer_events` to avoid duplicate inserts when both webhooks land with non-empty diffs, and D1 cannot do a transactional check-then-insert across statements; any safe implementation needs a deliberately designed compound unique index that accommodates legitimate re-tagging.
**Rejected alternatives:** Running `processPersonTagsChange` from `peopleUpdated` immediately (creates duplicate `tag_events` / `transfer_events` rows on simultaneous deliveries); adding a coarse `(fub_person_id, tag, day)` unique constraint without further design (would block legitimate same-day re-applies that the analytics depend on).
**Revisit when:** `webhook_log` shows `peopleUpdated` events for an ISA-tagged person without a matching `peopleTagsCreated` for the same tag in a sustained way, OR the FUB API contract changes to make `peopleTagsCreated` non-authoritative.
**Do not suggest:** Wiring `processPersonTagsChange` (or any tag-diff logic) into the `peopleUpdated` handler without first landing a vetted dedupe key.

---

### 2026-04-26: `eventId`-based dedupe is the canonical webhook-replay defense
**Decided:** Continue to rely solely on the existing `webhook_log (event, event_id)` partial-unique index (`uq_webhook_log_event_id`, defined in `0001_init.sql` and short-circuited at the top of each handler via `Db.logWebhook`) for FUB webhook replay protection. No additional dedupe layer (e.g. body hashing, time-bucketed compound keys) will be added.
**Reason:** Every FUB delivery observed against the live Worker has carried a non-null `eventId`, so the existing partial-unique index plus the early `Db.logWebhook` short-circuit already protect against the realistic replay path. Commit `567616d` additionally tightened the downstream traceability story by fixing `processPersonTagsChange` to record the real `body.eventId` in `tag_events.raw_json` (it had previously stored `occurredAt` under the `eventId` key), so the in-app trail and the dedupe key now agree.
**Rejected alternatives:** Hashing the full body as a fallback dedupe key for null-`eventId` deliveries (no observed traffic; adds storage and CPU cost); using a `(event, person_id, occurred_at)` tuple as a secondary key (false positives on legitimate re-applies, especially at coarse occurred_at resolution).
**Revisit when:** FUB starts delivering webhooks with a missing or empty `eventId`, OR `webhook_log` shows duplicate-row accidents that slip past the existing partial-unique index.
**Do not suggest:** Removing the `event_id`-based duplicate check at the top of `Db.logWebhook`, dropping `uq_webhook_log_event_id`, or adding a hand-rolled body-hash dedupe column without a concrete failure mode justifying it.

---

### 2026-04-26: Empty `webhook_log` rows for `callsCreated` is the expected baseline
**Decided:** Treat the absence of `callsCreated` rows in `webhook_log` as expected when no inbound calls have happened in the window. Verification of the `callsCreated` subscription's *health* must come from the FUB owner-API listing (`GET /v1/webhooks` keyed by event/url), not from row counts in our database.
**Reason:** During the audit, `webhook_log` had 0 `callsCreated` rows for the smoke window even though the subscription was live and correctly registered (verified via the owner API as id `252` pointing at `/webhooks/callsCreated` on the live Worker). Inferring "subscription is broken" from "0 rows" would be a category error: an inactive call queue produces zero deliveries by design.
**Rejected alternatives:** Adding a synthetic heartbeat call from the Worker to FUB to keep the row count non-zero (pollutes real call analytics); building a dashboard alert that fires on "no `callsCreated` in N hours" (high false-positive rate during quiet periods).
**Revisit when:** A real call is placed in FUB (e.g. via the dialer) and no matching `callsCreated` row appears in `webhook_log` within minutes — that *would* indicate a subscription or signature regression and should be investigated.
**Do not suggest:** Treating `SELECT COUNT(*) FROM webhook_log WHERE event = 'callsCreated'` as a liveness probe, or removing the `callsCreated` subscription because the count is zero.

---

### 2026-04-26: Pages custom domain `isa-web.theperry.group` is live; Cloudflare Access is declined (not deferred)
**Decided:** `https://isa-web.theperry.group` is attached as a Pages custom domain on the `fub-isa-web` project (alongside `fub-isa-web.pages.dev`, which remains live as a fallback) and is the **primary** dashboard URL going forward. Cloudflare Access / Zero Trust **will not be used** for this deployment — the previous "deferred for v1" stance is now formally declined. The Worker is **unchanged**: it stays at `https://fub-isa-api.tpg-cloudflare.workers.dev` with `[vars] CF_ACCESS_TEAM_DOMAIN = ""` / `CF_ACCESS_AUD = ""` and the `accessGuard` middleware retained in code as a future kill-switch (it short-circuits to `next()` when either var is empty). `apps/web/.env.production` keeps `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` so the SPA on either Pages origin reaches the Worker via CORS; `PUBLIC_WEB_ORIGIN="*"` already allows the new origin without code changes.
**Reason:** End-user access via a branded hostname is the goal; the team accepts that `/api/*` is publicly reachable read API. `/webhooks/*` continues to be HMAC-verified (`HMAC-SHA256(X-System-Key, base64(rawBody))`, `FUB-Signature` header — see 2026-04-25 entry), so webhook spoofing is blocked even without Access. Keeping `accessGuard` and the boot-time `console.warn` means turning Access on later is a config flip, not a refactor. Re-running `register:webhooks` is unnecessary because the Worker hostname did not change (FUB subscription ids `250` / `251` / `252` keep delivering correctly).
**Revisit when:** v1 is working and stable in production — then optionally run `npm run register:webhooks` with the same `*.workers.dev` `WORKER_URL` as in `DEPLOY.md` as an idempotent FUB subscription health check (backlog checkbox in `memory-bank/progress.md`).
**Rejected alternatives:** Putting `/api/*` behind Cloudflare Access (the previous "deferred" stance, declined now); adding a hand-rolled token gate in front of `/api/*` (extra surface area for no concrete current threat); migrating the Worker hostname to `theperry.group` at the same time (out of scope here — left as an optional follow-up that would unlock `_redirects` same-origin proxying and let `PUBLIC_WEB_ORIGIN` be pinned to a single origin); tightening CORS to a single origin now (`apps/api/src/lib/cors.ts` only supports one allowed origin and would reject the still-live `*.pages.dev` fallback).
**Do not suggest:** Re-introducing `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` setup steps as required deploy work; `wrangler secret put CF_ACCESS_*` (secrets override the empty `[vars]` and would re-enable the gate without an Access application existing); removing `accessGuard`, the boot warning, or the production signature check; updating `apps/web/public/_redirects` to point at the Worker (still cross-zone — would not proxy); editing `apps/web/.env.production` to use a `theperry.group` API host (the Worker is not on `theperry.group` yet); pretending `/api/*` returns `401`/`access_required` when `CF_ACCESS_*` are unset — the code does the opposite.

---

### 2026-04-26: v2 password reset deferred; Send Email binding chosen over Resend; CLI-only admin escape hatch
**Decided:** Ship the v1 signed-cookie auth as-is for now. Provision users by editing the `AUTH_USERS_JSON` Worker secret with PBKDF2 hashes minted via `apps/api/scripts/hash-password.mjs`. **Do not** build a self-service password reset flow yet. The full v2 plan is committed to [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md) — that file is the canonical spec to follow when v2 work starts. When v2 is built, the email channel will be the **Cloudflare Email Routing Send Email binding** (`[[send_email]] allowed_destination_addresses = [...]`), not Resend or another third-party transactional provider. The "admin escape hatch" for password recovery / new-user provisioning is a **CLI script** (`apps/api/scripts/admin-reset.mjs` + sibling `admin-add-user.mjs`) that goes straight to D1 via `wrangler d1 execute --remote --file=...`; **no privileged HTTP endpoint** is added to the Worker.
**Reason for the v1-first stance:** v1 already locks the dashboard for two known users with strong PBKDF2 hashing, signed cookies, and same-origin routing. Adding self-service reset on top before either user has actually used v1 would be premature optimization — there is no observed pain to fix yet, and the v2 design changes the user-storage model (Worker secret → D1 table) which is a real migration that should not be rushed.
**Reason for Send Email binding over Resend:** Cloudflare's `[[send_email]]` binding requires every destination address to be a verified Email Routing destination on this account (anti-relay protection). For a fixed two-user list (or a small in-org list on `theperry.group`), the per-address one-time click-to-confirm verification cost is trivial, and the alternative — Resend — adds a third-party dependency, an API key to keep in `RESEND_API_KEY`, and a vendor relationship that does not buy us anything until we need to email someone outside `theperry.group`. Plan to swap to Resend (free 3000/month) only when we hit a concrete need to email an unverified recipient; the cutover is one file behind a `sendResetEmail()` helper.
**Reason for CLI escape hatch over privileged HTTP endpoint:** the trust model that gates the CLI (wrangler auth on `tpg-cloudflare` plus shell access to this repo) is already exactly the trust model of whoever should be allowed to reset passwords. A privileged endpoint would add a new attack surface, a new secret (`ADMIN_API_KEY`) to leak, and a new auth path to debug, in exchange for marginal mobile-friendliness that does not offset those costs at the two-user scale. The CLI also keeps working when the Worker itself is in a bad state, which is precisely when an escape hatch matters most.
**Rejected alternatives:** Building v2 now alongside v1 (no observed need; would slow v1 verification); using Resend from day one (commits to a third-party vendor for a flow we may never strain); shipping a privileged `POST /api/admin/reset` endpoint instead of a CLI (extra surface area, extra secret, marginal benefit at the two-user scale); skipping the escape hatch entirely and trusting the email path (the email path is itself unverified until at least one successful reset has happened, so the bootstrap case must have a non-email recovery option).
**Revisit when:** v1 has been in production long enough for real lockout pain to surface; OR a third user is added who is not on `theperry.group`; OR Cloudflare Email Routing has an outage that materially blocks ops; OR an audit/compliance requirement asks for a documented self-service reset flow.
**Do not suggest:** Starting v2 implementation work without re-reading [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md) first; replacing the Send Email binding with Resend pre-emptively before a concrete recipient-verification problem surfaces; building a privileged HTTP admin reset endpoint instead of (or alongside) the CLI; skipping the `password_version` cookie claim (it is the only mechanism that invalidates pre-reset sessions); allowing the v2 work to remove `accessGuard` or its self-disable shape (the 2026-04-26 "Cloudflare Access declined" entry still holds and must coexist with v2).

---

### 2026-04-26: Worker-side signed-cookie auth chosen over Cloudflare Access (Plan B)
**Decided:** Lock down `/api/*` with a custom Worker-side signed-cookie scheme implemented in `apps/api/src/lib/cookieAuth.ts` and gated by a new `cookieGuard` middleware mounted on `app.use("/api/*", ...)` in `apps/api/src/index.ts`. Passwords are stored as `pbkdf2$100000$<salt-hex>$<hash-hex>` (PBKDF2-SHA-256, 100k iterations, 16-byte salt, 32-byte derived key) inside the `AUTH_USERS_JSON` Worker secret as a small JSON array; the cookie is `auth=<base64url-payload>.<hex-hmac-sha256>` signed with `AUTH_COOKIE_SECRET` (also a Worker secret). The cookie is HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age=7d. Public auth routes are `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (registered before `cookieGuard`); the login handler always runs PBKDF2 against either the real or a dummy hash to neutralize email-enumeration timing leaks. A `[[routes]]` block in `apps/api/wrangler.toml` (`isa-web.theperry.group/api/*`) puts the Worker on the Pages custom-domain origin so the SPA calls `/api/*` same-origin without any CORS or cross-origin cookie semantics. `apps/web/.env.production` is set to `VITE_API_BASE_URL=` (empty) and the SPA wraps the dashboard in a new `<AuthGate>` (in `apps/web/src/components/AuthGate.tsx`) that renders `<Login>` when `GET /api/auth/me` returns 401. A `node apps/api/scripts/hash-password.mjs '<password>'` CLI mints PBKDF2 hashes locally for splicing into `AUTH_USERS_JSON`.
**Reason:** Three concrete constraints made Cloudflare Access (Zero Trust) the wrong tool for this deployment: (1) the same Cloudflare account hosts another Pages project the user does not want a Zero Trust posture leaking into, (2) Zero Trust enrollment requires a credit card on file even on the free 50-seat tier, and (3) the access list is just two operators — no SSO/MFA/identity-provider story is needed. A worker-side scheme keeps the lockdown entirely inside this project's Worker + Pages footprint, requires zero account-level changes, and uses only the platform's Web Crypto API (no new npm dependencies). PBKDF2-SHA-256 at 100k iterations + a per-user 16-byte random salt is sufficient for a two-user list and runs in ~80–100 ms on Workers — slow enough to deter brute force, fast enough not to need `ctx.waitUntil`. HMAC-SHA-256 on a base64url-encoded `{ email, exp }` payload gives a stateless cookie that the Worker can re-validate on every request without a DB lookup. Same-origin via `[[routes]]` removes the CORS-and-credentials trap that a cross-origin auth cookie would otherwise create. The 18 `cookieAuth.test.ts` cases (PBKDF2 round-trip + verify, MAC tamper, payload tamper, expiry, malformed values, `findUser` case-insensitivity, cookie-header parsing) lock the contract in place.
**Rejected alternatives:** Cloudflare Access / Zero Trust (declined for the reasons above and per the parallel 2026-04-26 entry above; the `accessGuard` middleware is retained in code as a future kill-switch, not removed); Firebase Authentication (overkill for a two-user list, adds a third-party identity provider, and pulls a heavy SDK into the SPA); a hand-rolled bearer token in `localStorage` (vulnerable to XSS exfiltration, no CSRF advantage over a SameSite=Lax HttpOnly cookie); Argon2id (no Workers-native binding; would require an WASM dep and longer cold starts for marginal gain at 100k PBKDF2); JWT with `jose` (extra dep + algorithm-confusion footguns for a flow that does not need claims beyond `email` and `exp`); putting the Worker on a `*.theperry.group` API hostname like `isa-api.theperry.group` (would still leave `*.pages.dev` cross-origin and re-introduce the CORS-credentials problem; same-origin via `[[routes]]` on the Pages domain is strictly simpler).
**Do not suggest:** Removing `accessGuard`, its boot warning, or its self-disable shape (this entry coexists with the 2026-04-26 "Cloudflare Access declined" entry — both must remain true); replacing PBKDF2 with bcrypt/scrypt/argon2 without a concrete failure mode (no Workers-native primitive); switching the cookie to `SameSite=None` to support `*.pages.dev` direct calls to `*.workers.dev` (would force CORS Allow-Credentials with explicit Allow-Origin echo and undo the same-origin simplicity); writing user records or password hashes into git or `wrangler.toml [vars]` (must live only in the `AUTH_USERS_JSON` Worker secret); committing `AUTH_COOKIE_SECRET` anywhere (Worker secret only); adding `localStorage`-based auth state to the SPA; weakening the dummy-hash branch in `loginHandler` (the equal-time PBKDF2 path is the email-enumeration defense); reordering `app.use("/api/*", cookieGuard)` ahead of the `/api/auth/{login,logout,me}` route registrations (they must remain publicly reachable).
