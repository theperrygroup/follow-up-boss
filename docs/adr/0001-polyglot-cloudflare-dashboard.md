# ADR 0001: Polyglot monorepo and Cloudflare dashboard stack

**Status:** Accepted  

**Context**

The organization needs a maintained Python client for the Follow Up Boss REST API and an internal **ISA Live Transfer Dashboard** for operations. Hosting options included a separate dashboard repository, a traditional VPS app, or a serverless edge stack.

**Decision**

Keep **one private monorepo** (`follow-up-boss` on GitHub, codename **Hephaestus**) containing:

- Python package `follow_up_boss` with `pytest` and dev tooling (`black`, `isort`, `mypy`, `flake8`).
- Dashboard under `apps/api` (Cloudflare Worker + Hono), `apps/web` (Vite + React + Pages), and `packages/shared` (shared types and ISA tag constants).

Use **Cloudflare Workers + D1 + Pages** for the dashboard—not a generic Node monolith in this repo.

**Consequences**

- CI must cover both Python and Node workspaces.
- Contributors need both toolchains for full-stack changes.
- Clear boundaries: SDK remains synchronous `requests`-based unless explicitly scoped otherwise (see `.cursorrules`).

**Related narrative:** See evolving stack notes in [`memory-bank/decisions.md`](../../memory-bank/decisions.md) (polyglot monorepo, dashboard merge, first Cloudflare deploy entries).
