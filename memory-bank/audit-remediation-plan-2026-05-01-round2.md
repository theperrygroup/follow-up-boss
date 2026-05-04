# Remediation plan — AUD-012 through AUD-019 (round 2, 2026-05-01)

**Source:** [audit-2026-05-01-round2.md](audit-2026-05-01-round2.md). **Carryover:** **AUD-008** remains deferred per [decisions.md](decisions.md) (toolchain upgrade).

**Priority order**

1. **P2** — AUD-019 (SDK docs / parity confidence)
2. **P3** — CI/deploy/docs/tooling cluster — minimize merge conflicts by batching related workflow edits

---

## AUD-019 — P2 — SDK endpoint parity confidence (`People.list_people`)

| Field | Detail |
|-------|--------|
| **Files** | [follow_up_boss/people.py](follow_up_boss/people.py), optional test under `tests/` |
| **Minimal change** | Docstring links to official “People” REST docs + explicit note that `_get("people")` tracks `/v1/people` via client base URL |
| **Tests** | Optional: mock client asserts path segment `people` unchanged |
| **Deploy** | PyPI on release only |

---

## AUD-014 — P3 — Gate Worker deploy on CI green — **done (2026-05-03)**

| Field | Detail |
|-------|--------|
| **Files** | [.github/workflows/deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml), [.github/workflows/deploy-fub-isa-web.yml](.github/workflows/deploy-fub-isa-web.yml) |
| **Shipped** | Replaced **`push`** triggers with **`workflow_run`** (`workflows: [CI]`, `types: [completed]`) plus **`workflow_dispatch`**. Deploy jobs run only when the triggering CI run **`conclusion == success`**, **`event == push`**, **`head_branch == main`** (not PR CI). Path filters preserve the old **`paths:`** behavior so SDK-only commits skip Worker/Pages upload. Deploy workflows still run typecheck + Vitest + pytest before **`wrangler deploy`**. |
| **Tests** | N/A (workflow YAML); confirm **`Deploy fub-isa-api`** / **`Deploy fub-isa-web`** fire after a green **`CI`** run on **`main`**. |
| **Deploy** | Workflow-only |

---

## AUD-013 — P3 — Python version matrix in CI

| Field | Detail |
|-------|--------|
| **Files** | [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| **Minimal change** | `strategy.matrix.python-version: [3.8, 3.11]` (or min supported + latest supported) |
| **Tests** | CI matrix must stay green on both |
| **Deploy** | none |

---

## AUD-012 — P3 — Align Vitest majors across workspaces

| Field | Detail |
|-------|--------|
| **Files** | [apps/api/package.json](apps/api/package.json), [apps/web/package.json](apps/web/package.json), root [package-lock.json](package-lock.json) |
| **Minimal change** | Bump `apps/api` Vitest to **4.x** line used by web (or pin both to a single shared devDependency at root — product choice) |
| **Tests** | `npm --workspace apps/api run test` + full root typecheck |
| **Deploy** | none |

---

## AUD-015 + AUD-008 — P3 — Coordinated frontend toolchain upgrade

| Field | Detail |
|-------|--------|
| **Files** | `apps/web` — `vite`, `@vitejs/plugin-react`, `vitest`; optionally root `wrangler` **4.x** with Workers compatibility testing |
| **Minimal change** | Single upgrade PR: Vite + plugin-react + Vitest together; fix AUD-008 deprecation warnings |
| **Tests** | `npm --workspace apps/web run test`, `npm run build:web`, smoke Pages preview |
| **Deploy** | **`deploy:web`** when touching SPA bundle; Worker unchanged unless wrangler shared |

---

## AUD-016 — P3 — urllib3 / LibreSSL pytest noise

| Field | Detail |
|-------|--------|
| **Files** | [pyproject.toml](pyproject.toml) `[tool.pytest.ini_options]` `filterwarnings`, or [README.md](README.md) macOS note |
| **Minimal change** | Filter `NotOpenSSLWarning` in pytest config **or** document one-line env workaround |
| **Tests** | `pytest -q` locally on macOS |
| **Deploy** | none |

---

## AUD-017 — P3 — README quick reference completeness

| Field | Detail |
|-------|--------|
| **Files** | [README.md](README.md) |
| **Minimal change** | Add `npm --workspace apps/web run test` next to `npm test`, or document `npm run test` = API-only |
| **Tests** | none |
| **Deploy** | none |

---

## AUD-018 — P3 — MCP uvloop warning uses logging

| Field | Detail |
|-------|--------|
| **Files** | [follow_up_boss/mcp_server.py](follow_up_boss/mcp_server.py) `main()` |
| **Minimal change** | Replace `print` with `logger.warning` |
| **Tests** | Optional smoke: import `main` path — not required if trivial |
| **Deploy** | PyPI on release |

---

## Merge verification gate (post-remediation)

- `npm run typecheck` && `npm --workspace apps/api run test` && `npm --workspace apps/web run test`
- `pytest -q` with `pip install -e ".[dev]"`
- **AUD-014:** confirm **`Deploy fub-isa-api`** / **`Deploy fub-isa-web`** run after a successful **`CI`** **`workflow_run`** on **`push`** to **`main`** (and skip when path filters match nothing)
