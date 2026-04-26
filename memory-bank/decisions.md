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
