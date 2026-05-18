# Runbook: Zero-assumption documentation audit

**Codename:** Hephaestus. This runbook describes the automated doc audit driven by [`scripts/audit-documentation.mjs`](../../scripts/audit-documentation.mjs). Policy text lives in [`docs/patterns/zero-assumption-documentation.md`](../patterns/zero-assumption-documentation.md).

## When to run

- Before a large documentation or Tier 1 surface change (`packages/shared`, `apps/api/src/routes`, `apps/api/migrations`, `follow_up_boss/`).
- Weekly (diff this week’s `memory-bank/documentation-audit-*.md` against last week’s for velocity).
- Optional before a production deploy if you are tightening doc quality.

## Command

From the **repository root**:

```bash
npm run docs:audit
```

Alias: `npm run docs:check` (same script).

## Interpreting output

- **Tier 1 (Critical)** — Blocking when CI enforcement is strict: missing file header (`@file` / `@purpose` / `@connections` in the first 30 lines, or SQL `-- @file` / `-- @purpose`), undocumented `export` symbols (TS/JS heuristic), module-level public `def` without a docstring in `follow_up_boss/` (heuristic), or bare `TODO:` / `FIXME:` / `HACK:` without the `TODO[id]:` bracket form.
- **Tier 2 (Baseline)** — Same checks; reported for ratchet; not used to fail CI unless you extend the workflow.
- **Tier 3** — Not exhaustively scanned by default (see script).

## Persistent report

Each run writes:

`memory-bank/documentation-audit-YYYY-MM-DD.md`

Use `git diff` (or copy/paste tables) week-over-week to track progress.

## Customizing tiers

Edit `classifyTier()` in [`scripts/audit-documentation.mjs`](../../scripts/audit-documentation.mjs). Paths matching `compliance`, `resp`, `tcpa`, or `regulation` are promoted to Tier 1 regardless of directory.

## CI enforcement

[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs `npm run docs:audit` on the **node** job. While Tier 1 still has gaps, the step may use **`continue-on-error: true`** so the pipeline stays green; remove that flag (or set strict failure) once Tier 1 is clean and you want merges blocked on doc debt.
