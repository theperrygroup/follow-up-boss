# Tech Context

**Codename:** Hephaestus

## Confirmed stack

| Layer        | Choice                         | Notes                                                |
|--------------|--------------------------------|------------------------------------------------------|
| Language     | Python 3.8+                    | See `pyproject.toml`                                 |
| Distribution | `follow-up-boss` (PyPI name)   | Import package `follow_up_boss`                      |
| HTTP client  | `requests`                     | Sync API calls in `follow_up_boss/client.py`       |
| Config       | `python-dotenv` / env vars   | e.g. `FOLLOW_UP_BOSS_API_KEY`, optional X-System     |
| Tests        | pytest, pytest-cov           | Under `tests/`                                       |
| Quality      | black, isort, mypy, flake8   | Dev optional-deps in `pyproject.toml`              |
| Optional     | fastmcp, pydantic, uvloop    | `[project.optional-dependencies]` → `mcp`          |

## Package layout

- **`follow_up_boss/`** — SDK modules (client, resources, pagination, webhooks helpers, MCP entrypoint)
- **`tests/`** — pytest modules
- **`apps/api`**, **`apps/web`**, **`packages/shared`** — ISA Live Transfer Dashboard (TypeScript, Cloudflare Worker + Pages + D1; see `.cursorrules` and `memory-bank/activeContext.md`)

The repo is **polyglot**: the Python table above covers the package only. The dashboard is **not** a Node/Express/Prisma monolith under a single `src/` Express app; it is Workers + Hono + Vite as documented in `memory-bank/decisions.md`.

## Environment

- API credentials and optional system headers via environment variables (see README and `follow_up_boss/client.py` defaults)
- Do not commit real `.env` files with secrets

## Key architectural decisions

See `memory-bank/decisions.md` for the full log. Cursor should read that file before proposing stack or layout changes that contradict this document.
