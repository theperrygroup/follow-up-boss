# Documentation & Commenting Doctrine — Zero-Assumption Standard (Hephaestus)

**Codename:** Hephaestus. This pattern applies to the **polyglot** repo: TypeScript (`apps/`, `packages/`), JavaScript ESM scripts (`apps/api/scripts/*.mjs`), Python (`follow_up_boss/`, `tests/`, root `scripts/*.py`), and SQL migrations (`apps/api/migrations/*.sql`). It **does not replace** [`memory-bank/`](../../memory-bank/) (state, decisions ledger, progress); it **complements** it with **in-code** intent and connection mapping for humans and agents.

## Global mandate

Every file, exported function/class/type, API handler, and **non-trivial** logic block MUST include documentation that removes ambiguity. Comments explain **WHY** and **CONNECT**; they do not restate **WHAT** the syntax already shows.

**Non-trivial** includes: multi-branch business rules, webhook/cron ordering, D1/SQL shape assumptions, regex/math, async sequences with external I/O, and anything a reader could misinterpret without domain context.

## `@last-reviewed` rule

Set `@last-reviewed` (or the Python equivalent line) to the **date the file was last substantively edited for behavior**, or the **documentation wave completion date** when adding baseline headers only. Update it when contracts or side effects change.

## Placeholder issue IDs

When no external ticket exists, use **`TODO[Hephaestus-docs]:`** (or a scoped slug like **`TODO[Hephaestus-api]:`**) so markers stay grep-friendly until replaced with `TODO[ISSUE-123]:`.

---

## TypeScript / ESM (`.ts`, `.tsx`, `.mjs`)

### File-level header

Place at the **top** of the file (after shebang if any):

```ts
/**
 * @file relative/path/from/repo/root.ts
 * @purpose One-sentence business purpose: what capability this module provides.
 * @connections Comma-separated or short clauses: direct deps and primary consumers (routes, UI, cron).
 * @owner System area, e.g. ISA Dashboard / Worker, Shared types, Python SDK.
 * @last-reviewed YYYY-MM-DD
 */
```

### Exported symbols (TSDoc)

Every **exported** function, class, type alias (when it encodes a contract), `const` object used as a module API, Hono handler, and public class method MUST include:

```ts
/**
 * Business intent: outcome for the user or system.
 * @param name - Meaning, valid values, units, default when omitted.
 * @returns Shape and stability; note if Promise.
 * @throws Error types / HTTP statuses when applicable.
 * @remarks Side effects: DB writes, external APIs, cookies, cron side effects.
 * @remarks Connections: callers/callees; schema or FUB contract notes.
 * @see Relative paths for alternatives or mirrors.
 */
```

Use **`@remarks`** for **side effects** and **connections** so common TSDoc parsers stay happy (avoid custom `@sideeffects` unless the team adds an eslint typedoc tag map).

### React (`.tsx`)

- **Exported components** and **custom hooks**: document user-visible behavior, props, async effects, race risks, and cleanup.
- **Initialization order** where order matters (effects vs refs vs router).

### Inline rules

1. Never comment syntax; comment intent and downstream effects.
2. Complex conditionals: label clauses (`Condition 1: …`).
3. Async flows: `Step 1:` / `Step 2:` where sequence matters.
4. Regex/algorithms: pattern intent or cite source URL.

### Connection mapping

At imports, queries, and API calls when non-obvious:

```ts
// Connections: consumed by Dashboard KPI strip; uses D1 `leads` from migrations/0001_init.sql
```

### Tagging & markers (strict prefixes)

- `// TODO[ISSUE-ID]: Description (Owner, YYYY-MM-DD)`
- `// FIXME[SEVERITY]: Description — business impact if broken`
- `// HACK[REASON]: Description — planned remediation or ticket`
- `// REVIEW[OWNER]: Specific risk or question`
- `// COMPLIANCE[REGULATION]: Rule enforced; where to verify`

---

## Python (`follow_up_boss/`, `tests/`, `scripts/`)

JSDoc `/** */` is **invalid** at module level in Python. Use the **module docstring** as the file header:

```python
"""Hephaestus module documentation.

@file follow_up_boss/client.py
@purpose One-sentence capability.
@connections Primary importers or modules this file depends on.
@owner Python SDK | Tests | Scripts
@last-reviewed YYYY-MM-DD
"""
```

**Public** functions and classes: **Google-style** sections after a one-sentence **intent** line:

- `Args:`, `Returns:`, `Raises:`
- Add **`Note:`** or **`Yields:`** when relevant.
- Explicitly state **I/O, mutations, and global side effects** (parallel to TSDoc `@remarks Side effects`).

Keep **black** / **isort** / **mypy** compatibility; docstrings are real string literals.

---

## SQL (`apps/api/migrations/*.sql`)

Lead with an **`--`** block:

```sql
-- @file apps/api/migrations/NNNN_name.sql
-- @purpose …
-- @connections Prior migration deps, tables created/altered, Worker code that assumes this DDL
-- @owner D1 schema / ISA Dashboard
-- @last-reviewed YYYY-MM-DD
```

---

## Anti-patterns

- Repeating variable names or restating obvious control flow.
- Stale comments: update or delete during refactors.
- Closing-brace comments (`// end if`): prefer smaller functions.

## Agentic rules

- When generating new modules, read this doc and [`.cursorrules`](../../.cursorrules).
- When modifying code, update **file headers**, **`@connections` / `@remarks Connections`**, and **`@see`** where imports or contracts shift.
- When copying logic, **`@see`** the source and note intentional divergences.
- When implementing business rules, reference the requirement or regulation in **`@remarks`** or **`COMPLIANCE`** markers.

## Enforcement (manual + optional CI)

Before finishing an edit that touches documented surfaces:

1. Exported symbols have TSDoc or Python Google-style docstrings as above.
2. External deps and fragile contracts are mapped in **`@remarks Connections`** or inline **Connections:** comments.
3. TODO/FIXME tags use the strict prefixes; placeholders use **`TODO[Hephaestus-docs]:`** (or agreed slug).
4. File headers exist and **`@last-reviewed`** reflects reality.

### Automated audit

Run **`npm run docs:audit`** from the repo root (see [Documentation audit runbook](../runbooks/documentation-audit.md)). The script writes **`memory-bank/documentation-audit-YYYY-MM-DD.md`** and prints a tiered summary. When CI is configured to **fail** on Tier 1 gaps, a non-zero exit from that step blocks the merge until critical surfaces are addressed.

**Optional later:** ESLint + `eslint-plugin-jsdoc` for `apps/*` — requires an explicit dependency decision; not required for this pattern to be normative.

---

## Source doctrine (verbatim policy text)

The following is the canonical policy text; Hephaestus profiles above map it to languages and tools in this repo.

### Global Mandate

Every file, function, class, type, and non-trivial logic block MUST include documentation that eliminates ambiguity. Cursor must never generate code that assumes future readers (human or AI) will infer intent from implementation alone. Comments explain WHY and CONNECT, never restate WHAT the syntax already shows.

### File-Level Documentation

At the top of every file, insert a standardized header block (language-specific rendering per sections above).

### Function & Method Documentation (JSDoc/TSDoc Required)

Every exported function, async operation, class method, and API handler MUST include business intent, params, returns, throws, side effects, connections, and `@see` as specified in the TypeScript section (use `@remarks` for side effects and connections in TSDoc).

### Inline Commenting Rules

1. NEVER comment syntax (e.g., `// increment i by 1`). Comment intent (`// Skip processed leads to avoid duplicate ISA outreach`).
2. For complex conditionals, label each clause.
3. For async flows, annotate the sequence.
4. For regex, mathematical logic, or algorithms, explain the pattern or cite the source.

### Connection Mapping (Critical for Agentic Context)

Whenever code touches another system, module, or file, document the relationship: imports, database queries, API calls, state management.

### Tagging & Markers

Use strict prefixes so agents and humans can grep efficiently: `TODO[ISSUE-ID]`, `FIXME[SEVERITY]`, `HACK[REASON]`, `REVIEW[OWNER]`, `COMPLIANCE[REGULATION]`.

### State & Lifecycle Documentation

For components, hooks, stores, and long-running processes: document initialization order, caching/TTL, race/re-entrancy risks, cleanup/teardown.

### Agentic AI Context Rules

When generating new modules, always check existing `.cursorrules` and `/docs/patterns/` for documented architecture patterns. When modifying existing code, update all related connection comments and `@see` references. When copying logic from another file, include a `@see` link to the source and note any intentional divergences. When implementing business rules, reference the regulation or requirement that mandates the behavior.

### Enforcement

Before finishing any edit, verify every exported symbol has JSDoc/TSDoc (or Python equivalent), verify every external dependency or connection is mapped, verify all TODO/FIXME tags follow the strict prefix format, verify file headers exist and connections are current.
