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

This repository is **not** a Node/Express/React/Prisma application; there is no `src/` Express layout or app database layer in-tree.

## Environment

- API credentials and optional system headers via environment variables (see README and `follow_up_boss/client.py` defaults)
- Do not commit real `.env` files with secrets

## Key architectural decisions

See `memory-bank/decisions.md` for the full log. Cursor should read that file before proposing stack or layout changes that contradict this document.
