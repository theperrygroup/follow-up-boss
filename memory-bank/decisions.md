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
