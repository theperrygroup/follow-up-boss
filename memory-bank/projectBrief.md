# Project Brief

**Codename:** Hephaestus

## What This Is
Hephaestus is the internal codename for this Python SDK for the Follow Up Boss REST API.
The package (`follow-up-boss`, import `follow_up_boss`) provides endpoint wrappers,
shared client behavior, and helper utilities so integrations can automate CRM workflows
without hand-writing HTTP calls.

## Primary Users
- Internal engineers at The Perry Group building Follow Up Boss automations and integrations
- Technical collaborators with private-repo access who contribute endpoint coverage and tests
- Tooling maintainers using the optional MCP server interface

## Core Features (Phase 1)
- [x] Comprehensive Follow Up Boss endpoint coverage through resource modules in `follow_up_boss/`
- [x] Shared client auth, pagination support, and error handling utilities for reliable API usage
- [x] Webhook helpers and an optional MCP server entrypoint for AI/tool integrations
- [x] Pytest suite in `tests/` that mirrors package modules and protects behavior

## Integrations / APIs
- Follow Up Boss REST API (`https://docs.followupboss.com/`)
- Follow Up Boss webhook payload/signing flows (helpers in `follow_up_boss/webhook_utils.py`)
- Optional MCP runtime dependencies (`fastmcp`, `pydantic`, `uvloop`) for `follow_up_boss/mcp_server.py`

## Non-Negotiables
- Use **`origin`** for the primary private workspace remote (`johnbarry-tpg/follow-up-boss`) and **`upstream`** for the organization copy (`theperrygroup/follow-up-boss`) when syncing; do not drop `upstream` without an explicit decision
- Preserve backward compatibility for public methods unless a versioned break is documented
- Keep core client behavior synchronous `requests`-based unless explicitly scoped otherwise
- Require test updates for behavior changes and maintain code quality tooling (`black`, `isort`, `mypy`, `flake8`)
- Never commit real credentials; API keys and system headers come from env vars or constructor args

## Out of Scope (Phase 1)
- Building the ISA dashboard in a **separate repository** (the in-repo `apps/web` + `apps/api` stack is the chosen approach; a second dashboard repo is out of scope)
- A generic VPS/Express/Prisma **app server** for the SDK (the Python client stays sync-HTTP–first; dashboard auth is Cloudflare cookie auth per `memory-bank/decisions.md`, not a duplicate auth product in the SDK)
- Renaming the published package/import names (`follow-up-boss` / `follow_up_boss`)
