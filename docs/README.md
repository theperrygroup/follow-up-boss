# Hephaestus documentation hub

**Codename:** Hephaestus — Follow Up Boss Python client (`follow-up-boss`) plus the **ISA Live Transfer Dashboard** (Cloudflare Workers, Pages, D1).

The repository root [`README.md`](../README.md) is the primary landing page (purpose, quickstart, PyPI usage). This directory holds **architecture**, **ADRs**, **runbooks**, **roadmap**, and **onboarding** material for engineers.

## Contents

| Document | Description |
|----------|-------------|
| [Handoff agent work-back (metrics + limitations)](handoff-workback.md) | SLA + engagement work-back, schema v3, FUB/D1 caveats, verification commands |
| [Zero-assumption documentation (code + comments)](patterns/zero-assumption-documentation.md) | Hephaestus-wide file headers, TSDoc/Python docstrings, connection mapping, strict TODO markers |
| [Architecture overview](architecture.md) | System diagram, data flows, dependencies, auth, scalability |
| [Architecture Decision Records](adr/README.md) | Numbered ADRs (canonical narrative still in [`memory-bank/decisions.md`](../memory-bank/decisions.md)) |
| [Runbooks](runbooks.md) | Deploy, rollback, smoke checks, incidents |
| [Documentation audit](runbooks/documentation-audit.md) | `npm run docs:audit`, Tier 1/2 output, report path, CI toggle |
| [Roadmap and technical debt](roadmap.md) | Maintenance, debt, and feature backlog with priorities |
| [Glossary and onboarding](glossary-onboarding.md) | Domain terms, env vars, 3-day ramp-up |
| [Webhook and Janus integration guide](webhook-and-janus-integration-guide.md) | Canonical reference: FUB `/webhooks/*` signing + events, Janus `POST /api/janus/sync` contract, auth, deploy checklist |
| [Janus Chrome extension (spec)](readme-janus-extension.md) | Planned MV3 extension: ISA disposition enforcement, FUB overlay, proposed `/api/janus/*` contract with Hephaestus |
| [Manage Janus (operator user guide)](manage-janus-user-guide.md) | How to use `/manage-janus`, issue webhook URL + per-ISA sync keys, rotate/revoke, verify ingest |
| [ISA tags in FUB (user guide)](readme-isa-tags.md) | Which tags to apply when, spelling rules, accuracy / reconcile notes for the ISA dashboard |

## Related repo docs

- [`DEPLOY.md`](../DEPLOY.md) — First-time Cloudflare setup, D1 migrations, secrets, webhook registration
- [`memory-bank/`](../memory-bank/) — Agent workflow context, dated decisions log, progress ledger
- [`.cursorrules`](../.cursorrules) — Stack constraints and non-negotiables for contributors and automation

---

## Documentation maintenance pact

This section is the team contract for keeping docs accurate.

### Ownership

- **Documentation owner (rotating):** `[Name]` — calendar reminder quarterly to assign the next owner.
- **Architecture / ADR approver:** `[Name or role]` — signs off on ADR merges that affect production behavior.

### When to update docs

Pull requests that change any of the following **must** include documentation updates in the same PR (or a follow-up PR opened within one business day, with a tracking issue):

- Wrangler routes, bindings, or environment names
- Authentication or session behavior (`cookieGuard`, login routes, secrets)
- Webhook verification or event handlers
- D1 schema or migration semantics
- GitHub Actions deploy or CI gates

For those changes: update [`architecture.md`](architecture.md) and/or add or revise an ADR under [`adr/`](adr/README.md). Link to the relevant dated section in [`memory-bank/decisions.md`](../memory-bank/decisions.md) when the decision narrative already exists there.

### Review cadence

- **Monthly (light):** Skim `docs/roadmap.md` and archive completed items; fix broken links in `docs/`.
- **Quarterly (deep):** Walk through [`CONTRIBUTING.md`](../CONTRIBUTING.md) on a clean machine or CI image; confirm commands still match `package.json` / `pyproject.toml`.

### PR checklist hook

Contributors should tick (in the PR description or template):

- [ ] Ran tests per [`CONTRIBUTING.md`](../CONTRIBUTING.md)
- [ ] If architectural change: updated `docs/architecture.md` or `docs/adr/`
- [ ] If new env var or secret: updated `docs/glossary-onboarding.md` and `DEPLOY.md` as appropriate

### Stale content

Sections that cannot be verified in-repo are tagged with `<!-- TODO[Hephaestus-docs]: VERIFY owner=[Name] -->` in HTML comments in Markdown source. Remove the tag once verified.

### External links

Prefer stable links: official [Follow Up Boss API docs](https://docs.followupboss.com/), Cloudflare docs. Avoid hotlinking to ephemeral deployment IDs in permanent prose unless the runbook explicitly tracks a release.
