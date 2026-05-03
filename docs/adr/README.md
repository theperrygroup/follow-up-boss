# Architecture Decision Records (ADRs)

Numbered ADRs in this folder are **curated summaries** for onboarding and audits. The **authoritative dated log** with full rationale, rejected alternatives, and “do not suggest” lines remains in [`../../memory-bank/decisions.md`](../../memory-bank/decisions.md).

| ADR | Title |
|-----|-------|
| [0001](0001-polyglot-cloudflare-dashboard.md) | Polyglot monorepo and Cloudflare dashboard stack |
| [0002](0002-fub-webhook-signing.md) | FUB webhook verification (`X-System-Key` + `FUB-Signature`) |
| [0003](0003-worker-cookie-auth.md) | Worker cookie auth and Access kill-switch pattern |
| [0004](0004-tag-events-vs-tag-event-log.md) | `tag_events` (state) vs `tag_event_log` (KPI history) |
| [0005](0005-ci-deploy-and-d1-migrations.md) | CI push-to-deploy vs operator-run D1 migrations |

When adding a new ADR, use the next number, keep sections **Status / Context / Decision / Consequences**, and add a corresponding dated entry to `memory-bank/decisions.md` if it is a new decision (do not duplicate long entries—cross-link).
