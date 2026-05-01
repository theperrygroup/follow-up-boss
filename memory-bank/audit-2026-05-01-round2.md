# Audit ledger — full codebase debug sweep **round 2** (2026-05-01)

**Codename:** Hephaestus  
**Git:** `main` @ **`2ed4b50`** (`docs(memory-bank): closeout AUD-001..011 phased rollout`), clean tree, aligned with prior round-1 rollout.  
**Scope:** Same contract as [audit-2026-05-01.md](audit-2026-05-01.md) round 1 — Python SDK + TS Worker API + web SPA + shared + migrations + scripts + CI. **Read-only sweep** — no application code edits this session.

## Round-1 carryover (unchanged ID)

| ID      | Sev | Status | Notes |
|---------|-----|--------|--------|
| AUD-008 | P3  | **Deferred** | Vitest still emits Vite `esbuild` / `oxc` deprecation warnings during `npm --workspace apps/web run test`. Track with coordinated Vite + `@vitejs/plugin-react` upgrade per [decisions.md](decisions.md). |

## Roll-up (by severity) — new findings **AUD-012+**

| ID       | Sev | Subsystem | Title |
|----------|-----|-----------|-------|
| AUD-012  | P3  | Tooling / npm | Vitest **major version skew** across workspaces (`apps/api` 2.x vs `apps/web` 4.x) |
| AUD-013  | P3  | CI / Python | CI tests Python **3.11 only** while package declares **`requires-python >=3.8`** |
| AUD-014  | P3  | CI / deploy | **`deploy-fub-isa-api.yml`** does not gate on green **`ci.yml`** |
| AUD-015  | P3  | Tooling | Large **vite / wrangler / plugin-react** drift vs latest majors — correlates with AUD-008 |
| AUD-016  | P3  | Python / dev env | Pytest **`urllib3 NotOpenSSLWarning`** on macOS LibreSSL (noise in local runs) |
| AUD-017  | P3  | Docs / DX | [README.md](README.md) quick reference lists **`npm test`** without **`apps/web`** Vitest |
| AUD-018  | P3  | Python / MCP | `mcp_server.py` **`main()`** still **`print`**s uvloop fallback warning (library prefers `logging`) |
| AUD-019  | P2  | Docs | Spot-check: **`People.list_people`** uses **`GET people`** via [`follow_up_boss/people.py`](follow_up_boss/people.py) — matches standard FUB REST shape (**STATUS: spot-check only**, full parity sweep still deferred) |

**Counts:** P0=0, P1=0, P2=1, P3=7.

---

## Phase 0 — Baseline

| Check | Result |
|-------|--------|
| `git status` | Clean |
| `git log -1` | `2ed4b50` docs(memory-bank): closeout AUD-001..011 phased rollout |
| `npm run typecheck` | **pass** |
| `npm --workspace apps/api run lint` | **pass** (`tsc --noEmit`) |
| `npm --workspace apps/web run lint` | **pass** (`tsc -b --noEmit`) |
| `npm --workspace apps/api run test` | **294 passed** (round 1 sweep baseline **293** — **+1** from qa-summary case / drift OK) |
| `npm --workspace apps/web run test` | **8 passed**; stderr: **same** Vite `esbuild`/`oxc` warnings → **AUD-008** |
| `python3 -m pytest -q --no-cov` | **186 passed**, 161 deselected, 1 warning (LibreSSL / urllib3) — **not** +5 vs 186; round-2 plan note “~191” was **incorrect** for current tree |
| Closeout table vs git | [audit-2026-05-01.md](audit-2026-05-01.md) § Closeout matches phased commits **a7d7cd1..edb05b2** + **G** |

---

## Phase 1 — Round-1 regression check

| Area | Result |
|------|--------|
| QA summary SQL | [`apps/api/src/services/qa-summary.ts`](apps/api/src/services/qa-summary.ts) — both `INNER JOIN isas` clauses include **`AND … active = 1`** (total + by-ISA). **No defect.** |
| Worker error helper | `apps/api/src` has **no** `(err as Error)` matches; [`messageFromUnknown`](apps/api/src/lib/errors.ts) uses safe `Error` / `string` / `JSON.stringify` / `String` fallback. **No defect.** |
| FUB lead URL | [`apps/web/src/lib/fub.ts`](apps/web/src/lib/fub.ts) — `VITE_FUB_APP_BASE` + `trimTrailingSlash`, default `theperry2`. **No defect** (path segment `/2/people/view/` unchanged vs round 1). |
| Python signature helper | [`verify_fub_webhook_signature`](follow_up_boss/webhook_utils.py) — HMAC-SHA256 over **UTF-8 of base64(body string)** matches Worker [`verifyFubSignature`](apps/api/src/webhooks/verify.ts) (`TextEncoder` on same string). Hex validation + `compare_digest`. **No defect.** |
| MCP ImportError path | [`follow_up_boss/mcp_server.py`](follow_up_boss/mcp_server.py) L19–28 — `logger.error` + `sys.exit(1)` (acceptable; see **AUD-018** for remaining `print` in `main()`). |
| CI + README | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) + [README](README.md) — see **AUD-012–014, 017**. |

---

## Phase 2 — TS Worker API (targeted gaps)

- **Webhooks:** [`handlers.ts`](apps/api/src/webhooks/handlers.ts) — per-person / per-call work uses `settleAll` → `Promise.allSettled` (no `Promise.all` in this folder for resource fan-out). **No new defect.**
- **Tag roster join:** [`tag-events-log.ts`](apps/api/src/services/tag-events-log.ts) `buildFromClause` — `requireActiveIsa` appends `AND i.active = 1` when `joinIsaRoster` is set. Re-attribution subquery already filters `isas` with **`ia.active = 1`**. **No new defect.**
- Deeper line-by-line of `admin` / `d1` / `fub` / `validation` **deferred** to remediation-driven reads unless a static defect surfaced — none logged beyond tooling/docs findings above.

---

## Phase 3 — Web SPA (targeted gaps)

- **`getErrorMessage`** sweep was satisfied in round 1; this round only flagged **README** quick-reference gap (**AUD-017**).
- **[`apps/web/.env.production`](apps/web/.env.production)** — `VITE_API_BASE_URL=` empty. **OK.**

---

## Phase 4 — Shared + migrations + scripts (spot-check)

- **Shared types:** Spot-check (`FunnelCohortPerson`) — used in Worker + web + types. No dead-code finding this pass.
- **Migrations / scripts:** No column-reference contradiction flagged in static spot-check; full migration-vs-service grep remains optional hardening.

---

## Phase 5 — Python SDK doc-diff (sample)

- **[`follow_up_boss/people.py`](follow_up_boss/people.py)** — `list_people` → `_get("people", …)` aligns with FUB REST resource naming given [`client`](follow_up_boss/client.py) base path. Recorded as **AUD-019** (documentation-level confirmation; not a full 41-module audit).

---

## Phase 6 — Cross-cutting + dependency hygiene

| Check | Result |
|-------|--------|
| `npm outdated` (root) | Large majors behind: **vite** 5.x vs 8.x, **wrangler** 3.x vs 4.x, **@vitejs/plugin-react** 4.x vs 6.x, **vitest** api **2.1.9** vs web **4.1.5**, React types 18 vs 19, etc. → **AUD-015** (+ ties to **AUD-008**) |
| Secrets grep (`sk-`, `AKIA`, `BEGIN RSA`) | **No hits** in tracked app/SDK sources (quick grep). |
| Deploy vs CI | **[`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml)** — no `workflow_run` / job `needs` link to **`ci.yml`** → **AUD-014** |

---

## Detailed findings

### AUD-012 — P3 — Vitest version skew across workspaces

- **Evidence:** Root hoists **Vitest 2.1.9** for `apps/api` while `apps/web` declares **Vitest 4.1.5** (`npm outdated`, workspace `package.json` files).
- **Blast radius:** Contributor confusion; duplicate major tooling; harder unified Vitest config upgrades.
- **Proposed fix:** Align Vitest majors (typically bump `apps/api` to 4.x to match web, or pin both explicitly + document).

### AUD-013 — P3 — CI Python single version vs `requires-python`

- **Evidence:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) `python-version: "3.11"`; [pyproject.toml](pyproject.toml) `requires-python = ">=3.8"`.
- **Blast radius:** Syntax/stdlib regressions on **3.8–3.10** slip until local/manual CI.
- **Proposed fix:** Matrix `[3.8, 3.11]` (min + max) or lowest supported + current.

### AUD-014 — P3 — Deploy workflow does not depend on CI success

- **Evidence:** [deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml) runs `npm ci` + deploy only; no `needs: ci` / `workflow_run`.
- **Blast radius:** Broken **`main`** can still auto-publish Worker on qualifying paths.
- **Proposed fix:** Add `workflow_run` gate on successful **`CI`** workflow, or embed test steps before deploy.

### AUD-015 — P3 — Toolchain drift cluster (vite / wrangler / plugins)

- **Evidence:** `npm outdated` — **vite** 5.4.21 vs 8.x latest; **wrangler** 3.114.17 vs 4.x; **@vitejs/plugin-react** 4.7.0 vs 6.x; TypeScript 5.9 vs 6.x listed.
- **Blast radius:** Security / compat debt; overlaps **AUD-008** deprecation warnings until upgraded together.
- **Proposed fix:** Planned upgrade train (Vite + plugin + Vitest + wrangler) with smoke matrix in staging.

### AUD-016 — P3 — urllib3 LibreSSL warning on pytest (macOS)

- **Evidence:** `pytest` warnings summary — `urllib3 v2 only supports OpenSSL 1.1.1+` with macOS LibreSSL.
- **Blast radius:** Noise only for local dev on some Macs.
- **Proposed fix:** Document in README or optional `pytest.ini` `filterwarnings` for that message.

### AUD-017 — P3 — README quick reference omits web Vitest

- **Evidence:** [README.md](README.md) § ISA dashboard “Quick reference” shows `npm test` only — runs **`apps/api`** Vitest per root [package.json](package.json); web tests require `npm --workspace apps/web run test`.
- **Blast radius:** Developers skip SPA tests accidentally.
- **Proposed fix:** Add one line for web workspace test (or add `npm run test:all` script in a future BUILD).

### AUD-018 — P3 — MCP `main()` prints uvloop warning

- **Evidence:** [`follow_up_boss/mcp_server.py`](follow_up_boss/mcp_server.py) ~683 — `print("Warning: uvloop not installed…")` in `main()`.
- **Blast radius:** Minor — inconsistent with stdlib `logging` guidance elsewhere.
- **Proposed fix:** `logger.warning(...)`.

### AUD-019 — P2 — People list endpoint spot-check (documentation-level)

- **Evidence:** [`People.list_people`](follow_up_boss/people.py) calls `_get("people", …)`.
- **Blast radius:** Low — backward-compat contract for SDK consumers depends on path stability.
- **Proposed fix:** Add explicit comment linking FUB docs URL + optional integration test against mock; **full** REST parity sweep still out of scope for this audit.

---

## Remediation plan pointer

See [audit-remediation-plan-2026-05-01-round2.md](audit-remediation-plan-2026-05-01-round2.md).
