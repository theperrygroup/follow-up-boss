# ADR 0004: `tag_events` (state) vs `tag_event_log` (KPI history)

**Status:** Accepted  

**Context**

`tag_events` was modeled as one row per `(tag, fub_person_id)` with upserts on FUB sync—effectively **current state**. Date-range KPIs that counted rows by `occurred_at` inflated when tags were removed and re-added (re-applies looked like new first-time events).

**Decision**

Split responsibilities:

- **`tag_events`** — Continues to represent **state** matched to FUB (dedupe / upsert semantics, unique on tag + person where applicable).
- **`tag_event_log`** — Append-only **event history** used for date-range KPIs, leaderboards, pace inputs that need first-occurrence semantics, with controlled backfill sources (`webhook_log`, `tag_events` fallback).

**Consequences**

- New queries for “how many in this range” must read from the log (or services built on it), not raw `tag_events` alone.
- Backfill scripts and migrations are part of the operational story (`DEPLOY.md`, `memory-bank/progress.md`).

**Related narrative:** [`memory-bank/decisions.md`](../../memory-bank/decisions.md) — **2026-04-26** entry: “tag_events is state, tag_event_log is event history…”.
