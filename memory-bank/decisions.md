# Architectural Decisions

**Codename:** Hephaestus

## Template for new entries:
### YYYY-MM-DD: [Decision Title]
**Decided:** [What was chosen]
**Reason:** [Why]
**Rejected alternatives:** [What was NOT chosen and why]
**Do not suggest:** [Explicit instruction to Cursor]

---

### 2026-05-25: Canonical Git remote — Project_Hephaestus private fork, org upstream

**Decided:** Set **`origin`** to [johnbarry-tpg/Project_Hephaestus](https://github.com/johnbarry-tpg/Project_Hephaestus) (private fork; GitHub rename from `follow-up-boss`). Keep **`upstream`** as [theperrygroup/follow-up-boss](https://github.com/theperrygroup/follow-up-boss) for org sync via PR until `main` is merged there. Leave [README.md](../README.md), [CONTRIBUTING.md](../CONTRIBUTING.md), and [pyproject.toml](../pyproject.toml) URLs on the org repo for public PyPI/package metadata.

**Reason:** The personal repo was renamed; stale `origin` URL broke `git fetch`. The org `main` branch lags the Hephaestus ISA monorepo by ~207 commits; the private fork is the day-to-day source of truth while org admins review the upstream PR.

**Rejected alternatives:** Pointing `origin` at the org repo (no push access from this account); changing PyPI/README URLs to the private fork before org merge (would confuse public package consumers).

**Do not suggest:** Reverting `origin` to `johnbarry-tpg/follow-up-boss` (404). Direct `git push upstream main` without org admin merge rights.

---

### 2026-05-20: Janus extension ingest — Bearer for /sync, cookie for everything else

**Decided:** Mount [`janusRouter`](../apps/api/src/janus/router.ts) at **`/api/janus`** **before** the global `cookieGuard` in [`apps/api/src/index.ts`](../apps/api/src/index.ts) so **`POST /api/janus/sync`** authenticates via per-ISA Bearer (`Authorization: Bearer <plaintext>`). The same router re-applies `cookieGuard` to its own `/agents/*` admin sub-tree (defense-in-depth) and the read endpoints `/api/agents/*` are mounted **after** the global cookieGuard. Bearer plaintext is generated as `janus_<base64url(32)>`, persisted as **SHA-256 hash + first-12-char prefix** in [`janus_agent_keys`](../apps/api/migrations/0020_janus_ingest.sql); plaintext is shown **once** at create / rotate. Sync handler synchronously upserts [`janus_snapshots_latest`](../apps/api/migrations/0020_janus_ingest.sql) and defers history `INSERT OR IGNORE` (idempotent on `(agent_id, sync_timestamp)`), `last_seen_at` touch, and `janus_sync_log` write to `c.executionCtx.waitUntil(...)` so the operator-facing 200 is fast. Daily retention (30-day window) prunes `janus_sync_log` and `janus_snapshots_history` only — never agents, keys, or `janus_snapshots_latest` — and piggybacks on the existing **`0 12 * * *`** cron slot in [`wrangler.toml`](../apps/api/wrangler.toml). Validator is hand-rolled (project does not already use Zod) and is the **single source of validation truth** for the frozen v1.12.1 contract; types live in [`@fub-isa/shared/janus`](../packages/shared/src/janus.ts).

**Reason:** The Janus Chrome MV3 service worker cannot send the dashboard's HttpOnly cookie cross-origin, so `/api/janus/sync` MUST accept a Bearer-only request. Cookie-auth still gates every operator surface (admin CRUD + read endpoints), so a leaked Bearer compromises a single ISA's snapshot stream and nothing else. SHA-256-only storage matches the existing `cookieAuth.ts` posture (no plaintext secrets at rest); the 12-char prefix lets D1 do an indexed lookup before the constant-time hash compare. `INSERT OR IGNORE` on `(agent_id, sync_timestamp)` makes the 1-minute extension cadence safe to retry without duplicate rows. Existing daily cron slot avoids a new `[triggers]` entry per the prompt's "match the project's existing cron registration pattern" rule.

**Rejected alternatives:** (1) Reusing the FUB HMAC verifier — the FUB pipeline is signed with the operator's `X-System-Key` and does not fit a per-ISA token model. (2) Storing tokens in a KV namespace — adds a new binding; D1 already has the schema and the prefix lookup is cheap. (3) Putting the Bearer middleware behind the global cookieGuard — would 401 every extension POST in production. (4) A new `[triggers] crons` entry at `15 9 * * *` — adds operator surface; the existing daily slot is sufficient. (5) Adding `JANUS_LOG_ACTIONS` to `tags.ts` — keeping it co-located in `janus.ts` keeps the FUB tag enum isolated from the extension's display-string contract.

**Do not suggest:** Removing the order **`app.route("/api/janus", janusRouter)` before `app.use("/api/*", cookieGuard)`** in [`apps/api/src/index.ts`](../apps/api/src/index.ts) (would break ingest). Re-adding the wildcard CORS override inside the route handler — global `corsMiddleware` already echoes wildcard while `PUBLIC_WEB_ORIGIN="*"`; the override would be clobbered on the way out. Storing or logging the plaintext Bearer in D1, response bodies, or `janus_sync_log.error`. Pruning `janus_snapshots_latest`, `janus_agents`, or `janus_agent_keys` from the retention cron — those are operator-controlled. Modifying `apps/api/src/webhooks/*` or the Janus extension repo (locked at v1.12.1) when extending this surface.

---

### 2026-05-19: `isas.departed_at` — hide leavers from current work, keep historical KPIs

**Decided:** Add nullable `isas.departed_at` (migration 0019). Roster semantics: `active=0` = not an ISA (auto-upsert gate unchanged); `active=1` AND `departed_at IS NULL` = current ISA; `active=1` AND `departed_at` set = departed (manual operator action in Manage ISAs). **Current-work** queries (`GET /api/events/recent`, default `GET /api/isas`) add `AND departed_at IS NULL`. **Historical** KPI/leaderboard queries keep `WHERE active = 1` only so departed ISAs remain in stats. Live activity adds optional `?isaUserIds=` multi-filter. `GET /api/isas/activation-hints` surfaces inactive users with 7d calls/tag_events for operator activation.

**Reason:** Operators need to filter Live activity by ISA; new ISAs need a visible “activate me” prompt; departing ISAs must disappear from the live feed without erasing leaderboard history when someone leaves FUB.

**Rejected alternatives:** Auto-depart from FUB user `status=Inactive` (deferred — manual gate matches manual activation); flipping `active=0` on departure (would drop historical KPI rows); call-first Live activity feed (out of scope).

**Do not suggest:** Auto-clearing `departed_at` on FUB sync (`upsertIsa` must not touch `departed_at`); applying `departed_at` filter to leaderboard/historical SQL without an explicit product change.

---

### 2026-05-19: tag_events is a re-attributable state row, not a first-occurrence record

**Decided:** [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts) now calls `Db.insertTagEvent` for **every current ISA tag** the webhook reports the lead carries (snapshot-style), not only for tags newly added in that payload. `Db.insertTagEvent`'s existing `ON CONFLICT(tag, fub_person_id) DO UPDATE SET ... WHERE excluded.occurred_at > tag_events.occurred_at` guards stale/out-of-order replays. `openTransferEvent` remains gated on `addedIsaTags` so re-applies of `ISA_TRANSFER_SUCCESSFUL` do not open duplicate monitor windows. A one-time backfill ([`backfill-tag-events-reattribute.mjs`](apps/api/scripts/backfill-tag-events-reattribute.mjs)) re-stamps existing `tag_events` rows from the latest `tag_event_log` row per `(tag, fub_person_id)` when the log credits a different active-roster ISA at a strictly newer timestamp.

**Reason:** The Live activity feed [`GET /api/events/recent`](apps/api/src/routes/events.ts) INNER JOINs `tag_events.isa_user_id` to `isas.active = 1`. When a lead changes hands (new ISA picks it up after the tag is already present from a previous ISA), the prior "only insert for newly-added tags" rule left `tag_events.isa_user_id` pinned to the original ISA forever, hiding the new ISA's ongoing work from the operator-facing feed (Roland Mapalad regression, 2026-05-19). Re-attributing on every snapshot is the correct semantic for a "state of the lead right now" table; first-occurrence semantics already live in `tag_event_log` (migration 0008) which is the source for date-range KPIs (`MIN(occurred_at) GROUP BY (tag, fub_person_id)`).

**Rejected alternatives:** Switching Live activity to read from `tag_event_log` (larger query change, duplicates per pair, harder to gate on "currently tagged"); only updating `isa_user_id` without `occurred_at` (leaves Roland's row sunk below recent activity in the DESC sort); broadening `creditIsaUserIdForTag` to always return `assignedUserId` (loses the 2026-04-26 invariant that newly-added tags credit the previous assignee so a receiving agent does not inherit ISA production KPIs).

**Do not suggest:** Reverting `insertTagEvent` to the `addedIsaTags`-only loop, or moving `openTransferEvent` outside the `addedIsaTags` gate (would double-open monitors). Do not rely on `tag_events.occurred_at` as a "first application" timestamp — that contract belongs to `tag_event_log`.

---

### 2026-05-15: Handoff Workback full recalibration — schema v3 + funnel parity

**Decided:** Ship **`schema_version` 3** for `GET /api/stats/handoff-agent-workback` with **`workback_diagnostics`** (receiving-tier cohort counts, `funnel_stage2_received_count`, `percentile_interpolation: "linear_inclusive"`), **`median_seconds_to_first_outbound_in_activity_window`** (distinct from the any-delay median), and **linear P90** on sorted first-outbound deltas. Align **funnel `evaluatePerson` stage 2** with **`resolveReceivingAgentForWorkback`** (live: snapshot assignee on TE when anchor id null; handoff: inferred lead assignee when no in-window assignment). **Unresolved** `by_agent` row (`isa_user_id: 0`) rolls up **outcomes + volume** for cohort parity. Document the contract in **`docs/handoff-workback.md`** and surface diagnostics in the SPA.

**Reason:** Managers were mixing horizons and questioning divergent funnel vs work-back paths; P90 method was ambiguous; unresolved rows understated fallout when volume/outcomes were gated on `agKey > 0`.

**Rejected alternatives:** Keeping funnel stage 2 strictly on `transferred_to_agent_id` only for live (under-counted “received” vs leaderboard); using nearest-rank P90 without documenting it.

**Do not suggest:** Reintroducing divergent “received” semantics between funnel JSON and work-back without a version bump and doc update.

---

### 2026-05-15: Zero-assumption documentation doctrine (in-code; memory-bank unchanged)

**Decided:** Adopt the **Zero-Assumption Documentation & Commenting** standard as canonical under [`docs/patterns/zero-assumption-documentation.md`](../docs/patterns/zero-assumption-documentation.md). TypeScript/ESM: file-level `/** @file … */` headers; TSDoc on exports with `@remarks` for **side effects** and **connections** (no custom `@sideeffects` tag unless eslint is extended). Python: module docstring carries `@file` / `@purpose` / `@connections` / `@owner` / `@last-reviewed` lines; public APIs use **Google-style** `Args`/`Returns`/`Raises` plus explicit I/O notes. SQL migrations: leading `--` header block with purpose and ordering deps. **Placeholder** markers: `TODO[Hephaestus-docs]:` when no external issue ID yet.

**Reason:** Agentic and human readers need **why** and **cross-module contracts** without inferring from implementation alone; memory-bank does not substitute for per-file connection mapping at the code boundary.

**Rejected alternatives:** Relying on memory-bank alone for all context (stale risk, wrong file); enabling ESLint jsdoc gates immediately (**deferred** — requires new devDependencies and explicit opt-in after baseline docs land).

**Do not suggest:** Removing or bypassing memory-bank reads/updates for operational state; dropping file headers on new modules.

---

### 2026-05-15: Agent work-back — fixed 7d SLA vs activity window (display + bugfix)

**Decided:** Keep **backend semantics** unchanged: fixed **168h** for SLA-style counts (`with_outbound_within_168h`, `touched_168h`, `no_outbound_touch_168h`, etc.) and configurable **`handoffWorkbackActivityWindowDays`** for engagement / window call+comms volume. Ship (1) a **bugfix** so per-receiving-agent **`median_sec_to_first_outbound`** uses the same per-lead delta samples as the ISA rollup (push to **`AgentAgg.deltas`** when first outbound falls within **168h**). (2) **SPA contract** — labels, **`PlainInfoTooltip`** copy, and chart subtitle make the **two horizons** explicit so managers do not mix “≤7d” tiles with **N-day** window columns.

**Reason:** v2 introduced a second horizon; the UI previously implied a single clock. The missing **`ar.deltas`** writes made agent medians always **null**, which read as broken.

**Rejected alternatives:** Re-defining SLA buckets to use **N** days everywhere (would change KPI meaning vs historical funnel docs and tests without a deliberate version bump).

**Do not suggest:** Dropping the fixed **7d** SLA layer without an explicit product decision and **`schema_version` / changelog** plan.

---

### 2026-05-15: Coaching by ISA — Worker aggregate decoupled from Live feed rows

**Decided:** Ship **`GET /api/stats/isa-coaching-summaries?lookbackDays=7|14|30`** (same auth as other **`/api/stats/*`**) that reads completed **`call_audits`** with non-null **`audit_subject_isa_user_id`**, filters by **`datetime(COALESCE(call_called_at, updated_at)) >= cutoff`**, and returns per-ISA rows (counts, recency-weighted final score, norm averages, suspicious count in window) from [`apps/api/src/services/isa-coaching-summaries.ts`](apps/api/src/services/isa-coaching-summaries.ts). The Live activity SPA loads coaching cards from **`api.isaCoachingSummaries`** in [`apps/web/src/components/LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) while **`computeAuditHeaderMetrics`** stays tied to **`filteredDisplayRows`** + in-memory audits.

**Reason:** “Coaching by ISA” previously walked only tag-event rows in view, so Historical windows and unloaded tails hid QA that already exists in D1.

**Rejected alternatives:** Client-only widening of **`callAuditsBatch`** (cannot fetch audits for calls absent from the feed cursor).

**Do not suggest:** Re-binding per-ISA coaching bars to **`computeCoachingByIsa(filteredDisplayRows, …)`** without an explicit product decision to make coaching list-scoped again.

---

### 2026-05-15: Live activity feed — refresh IntersectionObserver after append

**Decided:** In [`apps/web/src/components/LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx), after each **`loadMore`** completes (**`finally`**), schedule **two** **`requestAnimationFrame`** ticks (post-commit), then if **`scrollStateRef.current.canLoadMore`** and the sentinel node exists, call **`unobserve`** then **`observe`** again on the same **`IntersectionObserver`** instance held in **`feedScrollObserverRef`**.

**Reason:** The observer only notifies when intersection **crosses** a threshold. New rows mount **above** the sentinel; if the sentinel **remains** inside the list’s scrollport, no second event fires and pagination stalls until the user jiggles scroll.

**Rejected alternatives:** Replacing **`root`** with **`null`** (viewport) only — would still need the same “still visible” chaining for short lists; switching entirely to scroll listeners — heavier and duplicates geometry.

**Do not suggest:** Removing the re-observe without another explicit “still intersecting” pass after **`tailRows`** updates.

---

### 2026-05-15: `GET /api/events/recent` — `callFilter=outbound_30_90` (30s to under 90s outbound)

**Decided:** Add **`callFilter=outbound_30_90`** (case-insensitive match like **`conversation`**) applying **`COALESCE(c_isa.duration_sec, c_any.duration_sec) >= ? AND < ?`** with **[`RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC`, `RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC`)** = **[30, 90)** in [`apps/api/src/lib/recent-events-call-fields.ts`](apps/api/src/lib/recent-events-call-fields.ts). **`conversation`** remains **[90, 300)**. At most one duration filter per request (**`else if`** in [`apps/api/src/routes/events.ts`](apps/api/src/routes/events.ts)).

**Reason:** Product asked for a Live activity list filter adjacent to the existing 90s–5m band; ranges are disjoint so the SPA uses **mutually exclusive** checkboxes and a single **`callFilter`** query param.

**Rejected alternatives:** Overloading **`callFilter=conversation`** to mean both bands; generic **`minSec`/`maxSec`** query params (wider contract surface without need).

**Do not suggest:** Sending both duration filters in one URL — only one branch applies.

---

### 2026-05-13: Tailwind CSS v4 — global CSS uses `@import "tailwindcss"` + `@config`

**Decided:** In [`apps/web/src/styles/index.css`](apps/web/src/styles/index.css), use **`@import "tailwindcss";`** (not v3 **`@tailwind base/components/utilities`**, which v4 removed). Load the existing JS theme file explicitly with **`@config "../../tailwind.config.js";`** relative to `src/styles/`. Set **`body { font-family: var(--font-sans); }`** instead of **`theme("fontFamily.sans")`** so the stack resolves against v4’s CSS theme variables.

**Reason:** **`@tailwindcss/postcss`** alone does not expand legacy **`@tailwind`** directives; without the v4 import, almost no generated utilities ship, which breaks the entire dashboard layout. JS configs are not auto-discovered in v4 without **`@config`**.

**Rejected alternatives:** Pinning Tailwind to v3 (already on **^4.x**); removing **`tailwind.config.js`** without migrating **`content`** / **`theme.extend`** to CSS (**`@theme`**) — unnecessary churn for a one-line import + config directive.

**Do not suggest:** Re-adding **`@tailwind base`** in this app while staying on Tailwind 4.

---

### 2026-05-13: Tailwind CSS v4 — PostCSS uses `@tailwindcss/postcss`

**Decided:** In [`apps/web/postcss.config.js`](apps/web/postcss.config.js), replace the **`tailwindcss`** (and separate **`autoprefixer`**) PostCSS plugin entries with the **`@tailwindcss/postcss`** plugin only. Add **`@tailwindcss/postcss`** to [`apps/web/package.json`](apps/web/package.json) **`devDependencies`** (keep **`tailwindcss`** **^4.x** for the framework; it no longer registers itself as a PostCSS plugin the way v3 did).

**Reason:** **`tailwindcss` v4** throws at build time if PostCSS loads **`tailwindcss: {}`** directly — the PostCSS adapter lives in **`@tailwindcss/postcss`**, which is what **Vite 8** + **`postcss`** invoke during **`apps/web`** production CSS processing.

**Rejected alternatives:** Pinning Tailwind back to **v3** (would fight the repo’s **^4.3** range and Dependabot trajectory); adding ad-hoc Vite-only CSS pipelines (duplicates what PostCSS already owns).

**Do not suggest:** Re-adding **`tailwindcss: {}`** under **`plugins`** in PostCSS for this app without confirming upstream Tailwind re-merged the plugin.

---

### 2026-05-13: Post-Dependabot TypeScript 6 + single React 19 in npm workspaces

**Decided:** After merging Dependabot bumps (including **TypeScript 6** and **React 19**), add **`"ignoreDeprecations": "6.0"`** under **`compilerOptions`** in [`tsconfig.base.json`](tsconfig.base.json) (silences **`baseUrl`** deprecation noise until a paths migration). Set **`compilerOptions.rootDir`** to **`"../.."`** in [`apps/api/tsconfig.json`](apps/api/tsconfig.json) and [`apps/web/tsconfig.json`](apps/web/tsconfig.json) so included **`packages/shared/src`** sources satisfy TS 6 **`TS6059`** / **`rootDir`** rules. Add root [`package.json`](package.json) **`overrides`** for **`react`** and **`react-dom`** to **`^19.2.6`** and regenerate **`package-lock.json`** so **Recharts 3**, **Floating UI**, **react-router**, and **Testing Library** resolve the same **React 19** instance (avoids “Objects are not valid as a React child” from mixed React copies).

**Reason:** **`gh pr list`** from the workspace clone targets **`theperrygroup/follow-up-boss`** by default; the **26** queued PRs lived on the **`johnbarry-tpg`** fork and required explicit **`--repo`**. Merges landed major semver jumps; local **`npm run typecheck`** / Vitest exposed TS 6 **`rootDir`** strictness and a **dual-React** install graph until overrides + lock regeneration.

**Rejected alternatives:** Downgrading **Recharts** / **React** immediately (would undo merged security/version work); leaving **`npm ls`** showing **React 18** under **Recharts** (breaks web Vitest at runtime).

**Do not suggest:** Removing **`overrides`** without verifying **`npm ls react`** shows a single **19.x** line for **`@fub-isa/web`** transitive deps.

---

### 2026-05-13: SPA `datetime-local` values → API ISO timestamps (local wall clock)

**Decided:** **`inputValueToIso`** in [`apps/web/src/lib/dates.ts`](apps/web/src/lib/dates.ts) parses **`datetime-local`** strings (**`YYYY-MM-DDTHH:mm`**, optional **`:ss`**) with the **local** `Date` constructor (`new Date(year, monthIndex, …)`) and returns **`toISOString()`** (UTC instant) for the API. Do not use **`new Date(trimmedString)`** for this path: ISO-like strings **without** a `Z` / offset are interpreted inconsistently across engines and process timezone (e.g. **`TZ=UTC`** in CI or servers treats some forms as UTC wall time, shifting **`fromOccurredAt` / `toOccurredAt`**, export CSV bounds, and dashboard range controls).

**Reason:** Operators expect the picker to mean “my local 14:00,” matching **`localToInputValue`**.

**Rejected alternatives:** Appending **`Z`** manually (forces UTC wall clock); relying on **`Date.parse`** spec edge cases.

**Do not suggest:** Reverting to string-only `Date` parsing for shared `inputValueToIso` without checking all callers (**`LiveFeed`**, **`RangeControls`**, **`Dashboard`** export).

---

### 2026-05-13: ISA Call Audit Scoring (Live + Historical activity)

**Superseded (2026-05-14):** scoring model and schema — see **ISA Call QA scorecard v2** entry above.

**Decided (v1, historical):** **D1 `call_audits`** table (**`0015_call_audits.sql`**) stores **one row per `fub_call_id`** (FK to **`calls`**), with three **1–5** category scores, required **accent** enums per category (snake_case in DB / API), optional per-category and overall comments, **`audit_status`** **`draft` | `complete`** (complete only when all six required fields are set). **`computed_final_score`** (0–100) and **`computed_final_rating`** are **always recomputed on the Worker** using shared [`call-audit-score.ts`](packages/shared/src/call-audit-score.ts) (40% / 35% / 25% weights, transfer-accent **+5 / +2 / −5** modifier, clamp 0–100, rating bands 90 / 75 / 60). **API:** **`POST /api/call-audits/batch`** (body **`callIds`**, max **100**) and **`PUT /api/call-audits/:fubCallId`** partial merge; **`404`** if **`calls`** row missing. **Auditor** is **`auditor_email`** from cookie auth (**`c.var.user.email`**, else **`dev@local`** in non-production). **SPA:** [`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx) batch-loads audits for visible outbound **`fub_call_id`s**, shows **Audit summary header** + **filters** (client-side on loaded rows), **Audit** drawer with auto-save (debounced comments). **v1:** any authenticated user may edit the single row per call (last writer wins).

**Reason:** Fast QA on the same surface operators already use; single canonical audit per call keeps row badges and aggregates simple.

**Rejected alternatives:** Per-auditor multiple rows per call (heavier queries + row UI); client-only scoring (tampering).

**Do not suggest:** Removing **`calls`** FK integrity check without a replacement strategy for orphan audits.

---

### 2026-05-13: Call audits — suspicious activity, rolling 7d penalty, clear audit

**Decided:** Extend **`call_audits`** ([`0017_call_audits_suspicious.sql`](apps/api/migrations/0017_call_audits_suspicious.sql)) with **`audit_subject_isa_user_id`** (from SPA on save), **`suspicious_activity`** + reason/comment/timestamps, penalty snapshot columns, and **`suspicious_escalation_status`**. Server applies **`computeBaseCallAuditResult`** then **`applySuspiciousAndRollingPenalties`**: per-call **−15** when flagged; **“Fake or non-substantive call”** caps score before rolling subtraction then forces **`high_risk`**; rolling tier from peer **completed** audits in **7d** **`updated_at`** window **excluding the current `fub_call_id`** (tiers 0/3/7/12/20 when **`total >= 8`**). Escalation snapshot each save: **`under_review`** if **`flagged7d >= 3`** OR **`total7d >= 8` and `rate >= 0.25`**; **`high_risk_manipulation`** if **`flagged10d >= 5`** OR **`total10d >= 12` and `rate >= 0.30`** (dominates). Toggling suspicious **off** clears reason/comment/penalty/escalation snapshot fields. **`DELETE /api/call-audits/:fubCallId`** removes the row. **`POST /api/call-audits/batch`** returns **`isaSuspiciousRollups`** for distinct ISAs in the result set. Leadership: **`GET /api/stats/suspicious-activity-summary`**, **`GET /api/stats/call-audits/export.csv`**. SPA: destructive **Clear audit**; suspicious block after six metrics complete; **💩** badge with **`aria-label="Suspicious activity flagged"`**; Live row badge; coaching header **5/7/10d** rate display (penalty engine stays 7d server-side).

**Reason:** Mitigate metric gaming with a server-authoritative penalty ladder and auditable snapshots; give ops a full reset for mistaken audits.

**Rejected alternatives:** Client-only suspicious flags (tampering); applying rolling penalties when the call is not flagged (would punish normal audits).

**Do not suggest:** Inferring suspicious reasons outside the shared tuple or storing escalation without the documented thresholds.

---

### 2026-05-13: Call QA — Transition Quality, draft suspicious UX, recency aggregates

**Decided:** Merge Handoff + Transfer into **Transition Quality** (`score_transition_quality` / `comment_transition_quality`, migration **`0018_call_audits_transition_quality.sql`** with SQL backfill from legacy scores). Shared five-metric model in [`packages/shared/src/call-audit-score.ts`](packages/shared/src/call-audit-score.ts) (weights **28% / 30% / 14% / 10% / 14%**, `normalizeTransitionQualityLikert1to5`, updated guardrails and **+3** bonus when Qualification and Transition are both 4–5; `legacyTransitionScoreFromHandoffTransfer` for reads; **`isCallAuditPersistComplete`** = all five Likerts **or** suspicious on with valid **`suspicious_reason`**). **Suspicious + incomplete Likerts:** Worker persists **`audit_status: complete`** when only the suspicious path is satisfied (numeric base **0** / **`high_risk`** before **`applySuspiciousAndRollingPenalties`**; partial Likerts without all five are **not** blended into a weighted score). Rolling penalties and escalation snapshots run when persist-complete **and** **`audit_subject_isa_user_id`** is set; Worker does **not** return **`audit_incomplete_for_suspicious`**. **SPA:** Likert optional copy when flagged; coaching header hint when open call has incomplete scores (draft or suspicious-complete); audit drawer omits the **“Score breakdown (0–100)”** label. Coaching aggregates counting **`audit_status === 'complete'`** include suspicious-only rows (low post-penalty scores) unless filtered later. **Recency:** [`packages/shared/src/call-audit-recency.ts`](packages/shared/src/call-audit-recency.ts) powers coaching aggregates (lookback **7 / 14 / 30**), optional client-side daily raw snippet, **`GET /api/stats/suspicious-activity-summary`** team **30d** recency-weighted suspicious pressure + tier, and per-ISA pressure on **`POST /api/call-audits/batch`** rollups. CSV export adds transition columns and keeps legacy handoff/transfer for audit trail.

**Reason:** Product spec; unblock reviewers; avoid half-scored audits distorting rolling tiers while still capturing early flags.

**Rejected alternatives:** Dropping legacy handoff/transfer columns in the same release as the merge; applying rolling subtraction before **complete**.

**Do not suggest:** Re-gating suspicious UI behind **complete** or removing **`0018`** backfill for production rows.

---

### 2026-05-13: npm workspaces — `install-strategy=nested` for dashboard `tsc`

**Decided:** Root [`.npmrc`](.npmrc) sets **`install-strategy=nested`** so **`apps/web`** (and other workspaces) install transitive dependencies under their own **`node_modules`**, allowing **`tsc -b`** to resolve **`react-router-dom`**, **Recharts**, etc., under the same layout Vite already used.

**Reason:** Default hoisted-only installs left **`apps/web/node_modules`** nearly empty; **`npm run typecheck`** failed with missing modules despite a valid root **`node_modules`**.

**Rejected alternatives:** Long **`paths`** aliases in **`apps/web/tsconfig.json`** for every hoisted package (fragile).

**Do not suggest:** Removing **`.npmrc`** without verifying **`npm run typecheck`** from a clean **`npm ci`**.

---

### 2026-05-14: ISA Call QA scorecard v2 (six Likert metrics, per-ISA coaching header)

**Superseded for metric count and weights (2026-05-13):** Handoff + Transfer merged into **Transition Quality** (five scored dimensions); see **Call QA — Transition Quality, draft suspicious UX, recency aggregates** above. **`0016`** schema columns may still exist for legacy reads until fully retired.

**Decided:** Replace the v1 three-score + accent-enum model with **six** manual **1–5** metrics (Qualification, Handoff, Transfer, Accent Intelligibility stored as **`score_accent_intelligibility`**, Speaking Speed, Sentiment), shared math in [`packages/shared/src/call-audit-score.ts`](packages/shared/src/call-audit-score.ts) (weights 24/20/18/14/10/14, guardrails, **acceptable** band 65–79). D1 [`0016_call_audits_six_metrics.sql`](apps/api/migrations/0016_call_audits_six_metrics.sql) rebuilds **`call_audits`** and drops **`accent_*`** columns; existing rows are copied with new scores **NULL** and **draft** status. Main [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) pace section is **full-width** only (no embedded **`LiveFeed`**). [`CallAuditSummaryHeader.tsx`](apps/web/src/components/CallAuditSummaryHeader.tsx) shows **per-ISA** dimension coaching cards; audit drawer surfaces **API error text** on save failure.

**Reason:** Product spec for coaching dimensions; remove duplicate live panel vs **`/live-activity`**; improve save diagnostics.

**Rejected alternatives:** Keeping legacy accent enums alongside new fields (schema noise).

**Do not suggest:** Using accent-outcome enums as transfer modifiers in the new score path.

---

### 2026-05-13: Live activity — Historical subtab + `occurred_at` range query

**Decided:** **`GET /api/events/recent`** accepts optional **`fromOccurredAt`** and **`toOccurredAt`** (ISO timestamps; **both required** when either is present, else **`400 occurred_at_range_incomplete`**). When set, the Worker adds **`datetime(te.occurred_at) >= datetime(?) AND datetime(te.occurred_at) <= datetime(?)`** with **`Date.parse`** validation, **`from <= to`**, and a hard cap **`RECENT_EVENTS_MAX_RANGE_DAYS` (366)** (**`400 occurred_at_range_too_large`** if exceeded). Range binds are applied **after** the two outbound-call lookback binds and **before** optional conversation-duration and cursor predicates so placeholder order stays stable. **[`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx)** adds **Live** vs **Historical** subtabs: historical uses presets + **`datetime-local`** + **Load range**, no 8s polling, reuses scroll paging and **`callFilter=conversation`** with the same endpoint. Outbound call columns remain **rolling 14d from “now”** (unchanged); only **`tag_events.occurred_at`** is windowed for historical browsing.

**Reason:** Operators need to jump to older **`tag_events`** windows without paging backward from the head of the live stream.

**Rejected alternatives:** Separate `/api/events/historical` route (duplicate handler surface); unbounded ranges (Worker abuse).

**Do not suggest:** Widening the outbound-call join to the UI date window without an explicit product + performance decision.

---

### 2026-05-13: Live activity — active ISA roster only

**Decided:** **`GET /api/events/recent`** uses **`INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1`** (replacing **`LEFT JOIN isas`** with no active gate). **`tag_events`** rows whose assignee is not on the curated active roster (or has **`isa_user_id` NULL**) are excluded so the wall matches KPI/leaderboard ISA scope.

**Reason:** Operators reported non-ISA / inactive-assignee noise in the feed.

**Rejected alternatives:** Client-side filter only (would still ship noise and waste payload).

**Do not suggest:** Dropping the join and filtering in JS.

---

### 2026-05-13: Live activity — cursor paging + conversation duration filter

**Decided:** **`GET /api/events/recent`** supports optional cursor **`beforeOccurredAt`** (ISO) + **`beforeId`** (both required to apply; partial params ignored) for stable **`ORDER BY te.occurred_at DESC, te.id DESC`** paging. Optional **`callFilter=conversation`** keeps rows whose joined latest outbound duration is **≥ 90s and < 300s** (90s–5 minute “orange + green” auditor window; excludes sub-90s, 5m+, and no-call rows). Responses include **`hasMore`**; the Worker queries **`LIMIT limit + 1`** and trims to **`limit`**. **[`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx)** polls the first page only, appends tail pages on scroll, and exposes a **90s–5 min outbound only** checkbox.

**Reason:** Ops wall needs older history without raising default poll payload; managers asked to focus on calls likely worth reviewing.

**Rejected alternatives:** Offset-only paging (unstable under live inserts); client-only duration filter (wastes sparse pages when filtering).

**Do not suggest:** Re-expanding **`callFilter=conversation`** to include **≥ 300s** without an explicit product decision (user chose sweet-spot only).

---

### 2026-05-13: ISA dashboard — pipeline snapshot ISA chips + comm volume single-chip + LiveFeed help UX

**Decided:** **`GET /api/stats/isa-pipeline-snapshot`** accepts optional **`isaIds`/`isaId`** (FUB user ids); **[`computeIsaPipelineSnapshot`](apps/api/src/services/isa-pipeline-snapshot.ts)** filters assignee buckets and recomputes totals. SPA passes dashboard chips; footer clarifies point-in-time D1 inventory vs KPI date range. **`IsaCommunicationVolume`** always passes **`isaIds`** when the selection is non-empty (fixes single-chip team rollup). **`PlainInfoTooltip`** + **[`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx)** replace inline help copy; conversation filter floor **90s** (was **120s**).

**Reason:** Filters and copy matched operator expectations; single-chip comm volume was a deliberate rank hack that read wrong for totals.

**Rejected alternatives:** Applying KPI **`tag_event_log`** range to pipeline snapshot without a historical state model (would mix semantics).

**Do not suggest:** Dropping **`PlainInfoTooltip`** touch parity with **`KpiInfoTooltip`** without an explicit a11y alternative.

---

### 2026-05-13: Live activity — outbound call join, transcript extraction, payload cap

**Decided:** Extend **`GET /api/events/recent`** with **`last_outbound_*`** columns from **`calls`**: latest outbound per **`fub_person_id`** within **`RECENT_EVENTS_CALL_LOOKBACK_DAYS` (14)** UTC, preferring **`json_extract(raw_json,'$.userId') = tag_events.isa_user_id`** when **`isa_user_id`** is set, else falling back to latest outbound for that person. **`last_outbound_transcript`** is **`COALESCE(json_extract` … `)`** over **`transcript`**, **`transcription`**, **`callTranscript`**, **`fullTranscript`** (repo has no fixtures proving FUB populates these; UI shows transcript only when non-empty). Responses run through **`capRecentEventTranscript`** (**48k** chars max per row). **[`LiveFeed.tsx`](apps/web/src/components/LiveFeed.tsx)** shows duration badge color buckets, **Recording** link when **`recording_url`** exists, expandable transcript + **Download .txt**.

**Reason:** Auditors need call length and recording access next to tag state; transcripts are opportunistic from stored API payloads without a separate FUB feature flag.

**Rejected alternatives:** Worker proxy for recordings (only if CORS/auth blocks direct links); shipping uncapped transcript JSON (payload risk).

**Do not suggest:** Asserting full transcripts are always available via FUB REST.

**Amendment (2026-05-13):** FUB may return a **non-URL placeholder** in `recordingUrl` (e.g. text about privacy) instead of `null`. Treat as **no URL**: sanitize in **`ingestCall`** and **`GET /api/events/recent`** via **`isUsableRecordingUrl`** ([`packages/shared/src/recording-url.ts`](packages/shared/src/recording-url.ts)); UI only links **`http(s)://`** values so the SPA does not resolve junk as a path on **`isa-web.theperry.group`**. **`GET /api/events/recent`** also **`COALESCE`** D1 **`recording_url`** with **`json_extract(raw_json,'$.recordingUrl')`** when the column is empty. **`upsertCall`** overwrites **`recording_url`** on conflict (no **`COALESCE`** with the prior row) so re-ingested calls can clear stale placeholders.

---

### 2026-05-13: Manager View — Source scatter dot color uses a minimum-dials floor

**Decided:** On the manager **Source performance** scatter, encode **transfer rate** as dot fill only when **`dials >= 5`**; otherwise use a fixed neutral slate (`#64748b`). The API still returns exact rates; the hover tooltip lists all metrics and explains the floor when it applies.

**Reason:** Very small denominators make transfer percentage visually misleading at a glance.

**Rejected alternatives:** Capping or hiding rates in the API response (would reduce transparency for exports or future drill-downs).

**Do not suggest:** Dropping raw rates from JSON or the tooltip.

---

### 2026-05-13: Agent work-back v2 — engagement score, outcomes, comms volume, tiered assignee

**Decided:** Extend **`GET /api/stats/handoff-agent-workback`** to **`schema_version: 2`**: (1) **Receiving agent** uses shared [`receiving-agent-resolve.ts`](apps/api/src/services/receiving-agent-resolve.ts) (same tiers as the receiving-agent leaderboard: confirmed / snapshot / inferred / unresolved) plus roster or snapshot **`assignedTo`** display names. (2) **`loadOutcomeBundle`** includes **`transfer_events.lead_snapshot_json`** and **`leads.last_seen_assigned_user_id`** per cohort person. (3) **Activity window** (default **14d**, **`handoffWorkbackActivityWindowDays`** in dashboard settings) bounds outbound **calls**, **`isa_outbound_messages`** matched by **`json_extract(raw_json, '$.personId')`**, stage-change caps, and **EngagementScore v1** (`scoring_model_version` **`2026-05-13-engagement-v1`**) — weighted sum of agent-attributed calls, other outbound calls, qualifying bonus, SMS/email, stage motion (capped), and funnel **milestone** bonuses from **`evaluateFunnelStageFlags`** (appointment, deal, in_contract, closed, commission). Weights and model id are echoed in JSON. (4) **Outcome buckets** per lead: success (closed/commission flags), in_flight, fallout_no_agent (funnel “not received” within 7d), fallout_stalled (received agent known but no outbound and no qualifying touch in the activity window); cohort totals + **`by_agent`** rollups include counts and **median seconds** to first qualifying call and first appointment. (5) **Slippage:** median hours from **`entry_at`** to first outbound in window, first qualifying call, first appointment **`created_at`**. SPA **`HandoffWorkbackPage`** shows v2 KPIs, sortable agent table, and an inline **Definitions** block.

**Reason:** v1 under-attributed receiving agents (LA-only handoff path, no snapshot/inferred) and mis-labeled non-roster agents; managers need interpretable engagement and funnel-aligned coaching buckets without a second conflicting ladder. JSON-extract on **`isa_outbound_messages`** avoids a migration in this phase while staying Worker-bounded (80-id chunking).

**Rejected alternatives:** A separate conflicting “conversion score” not tied to **`evaluatePerson`** flags; attributing SMS/email with **`isa_user_id`** alone when **`user_id`** represents the sender.

**Do not suggest:** Removing **`HMAC`** webhook verification; storing raw comms content in new tables without an explicit product ask.

---

### 2026-05-12: Vite 6 — `cookie` package resolve alias (Pages production build)

**Decided:** In [`apps/web/vite.config.ts`](apps/web/vite.config.ts), add **`resolve.alias.cookie`** → repo-hoisted **`node_modules/cookie/dist/index.js`** (absolute via `path.resolve`).

**Reason:** **`react-router@7`** depends on **`cookie@1`**, whose `package.json` exposes only a CJS **`main`** (no **`exports`** / **`module`**). Vite **6.4**’s dependency pre-bundle / commonjs resolver fails with *“Failed to resolve entry for package cookie”* on `vite build`, blocking **`deploy:web`**.

**Rejected alternatives:** Downgrading **`react-router-dom`** (larger churn); patching **`node_modules/cookie`** (non-durable).

**Do not suggest:** Removing the alias without verifying **`npm run build:web`** on the project’s Node/Vite versions.

---

### 2026-05-12: Hephaestus — handoff / transfer agent work-back reporting (vertical slice)

**Decided:** SLA-style metrics on the **same cohort** as the transfer & handoff funnel (`tag_event_log` first-occurrence `ISA_TRANSFER_SUCCESSFUL` / `ISA-HANDOFF`, `funnelEntryDedupRule`, active ISA roster), **`GET /api/stats/handoff-agent-workback`**, D1 reads only (no new migration). Touch signals in v1: **outbound `calls`** (`is_incoming = 0`) from cohort `entry_at`; **`lead_stage_events`** for “any row in (entry, entry+7d]”; `loadOutcomeBundle` enriches calls with **`user_id`** from `raw_json` for a **non-ISA outbound** heuristic. Export **`buildCohort`**, **`loadOutcomeBundle`**, **`pickAnchorTe`** from [`transfer-handoff-funnel.ts`](apps/api/src/services/transfer-handoff-funnel.ts). SPA **`/handoff-workback`** + nav **Agent work-back**.

**Reason:** Reuse proven cohort + assignment resolution; avoid mis-labeling `isa_outbound_messages` (ISA-attributed) as agent post-handoff work.

**Rejected alternatives:** New D1 fact table in this pass; treating non-ISA outbound as proof the receiving agent dialed.

**Do not suggest:** Dropping webhook signature verification or mixing email/SMS from `isa_outbound_messages` into this metric without an explicit assignee attribution design.

---

### 2026-05-07: Hephaestus Worker — reduce Follow Up Boss REST usage without changing dashboard semantics

**Decided:** (1) [`sweepFunnelOutcomes`](apps/api/src/cron/sweepFunnelOutcomes.ts) passes list/delta rows into [`ingestAppointment`](apps/api/src/webhooks/handlers-outcomes.ts) / [`ingestDeal`](apps/api/src/webhooks/handlers-outcomes.ts) when [`appointmentSnapshotUsable`](apps/api/src/webhooks/handlers-outcomes.ts) / [`dealSnapshotUsable`](apps/api/src/webhooks/handlers-outcomes.ts) passes, skipping redundant `GET /appointments/:id` and `GET /deals/:id`; otherwise fall back to GET (parity with prior behavior). (2) Optional **[vars]** `SPEED_LEADS_SYNC_INTERVAL_MINUTES` (default **1**) gates [`syncSpeedLeadsList`](apps/api/src/cron/syncSpeedLeadsList.ts) on `floor(scheduledTimeMs/60_000) % N === 0`. (3) Optional `WEBHOOK_SETTLE_CONCURRENCY` caps parallel webhook resource handlers via [`settleWebhookBatch`](apps/api/src/webhooks/handlers.ts). (4) Minute/hourly cron logs emit one JSON line per job (`job`, `scheduledTime`, FUB page counts, funnel `*_preload_ingests`).

**Reason:** List endpoints return the same resource objects as single-resource GET for appointments/deals; duplicate GETs doubled hourly sweep quota. Structured logs support quota monitoring in `wrangler tail`.

**Rejected alternatives:** Inferring person/tag state from webhook-only JSON on `peopleUpdated` without a documented payload contract — too risky for tag-removal and assignment semantics.

**Do not suggest:** Removing the preload fallback-to-GET path when list rows are sparse (required for correctness).

---

### 2026-05-08: D1 / SQLite — `tag_event_log` UPSERT must repeat partial unique index `WHERE`

**Decided:** [`Db.appendTagEventLog`](apps/api/src/services/d1.ts) uses `ON CONFLICT(tag, fub_person_id, event_id) WHERE event_id IS NOT NULL DO NOTHING` to match migration **[`0008_tag_event_log.sql`](apps/api/migrations/0008_tag_event_log.sql)** partial unique index **`uq_tel_event_id`**. Vitest asserts the emitted SQL shape in [`tag-event-log.test.ts`](apps/api/test/tag-event-log.test.ts).

**Reason:** Omitting `WHERE event_id IS NOT NULL` on `ON CONFLICT` makes SQLite/D1 return **`SQLITE_ERROR` (7500): ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint**. The `INSERT` then throws inside `processPersonTagsChange` on the first ISA tag in the loop, so **`insertTagEvent`**, **`openTransferEvent`**, and the rest of the handler never run; `settleAll` logs per-person failures. Symptom: **`tag_event_log` had zero `source='webhook'` rows** while **`webhook_log`** showed healthy `peopleTagsCreated` volume; KPIs depended on **`backfill_tag_events`** from **`POST /api/admin/reconcile-tags`**.

**Rejected alternatives:** Dropping the partial unique index in favor of a full unique on `(tag, fub_person_id, event_id)` — would forbid multiple legitimate **`event_id = NULL`** backfill rows documented in migration **0008**.

**Do not suggest:** Removing the `WHERE event_id IS NOT NULL` clause from `ON CONFLICT` when targeting **`uq_tel_event_id`**.

---

### 2026-05-06: Dashboard npm security upgrades — Wrangler 4 + Vite 6 + Hono 4.12

**Decided:** Raise **[`apps/api/package.json`](../apps/api/package.json)** **`hono`** to **`^4.12.14`** (lock resolves **≥ 4.12.14**, clears Dependabot Hono advisories). Bump **`wrangler`** to **`^4.88.0`** in **[`package.json`](../package.json)**, **[`apps/api/package.json`](../apps/api/package.json)**, and **[`apps/web/package.json`](../apps/web/package.json)** so **`miniflare`/`undici`** and tooling **`esbuild`** align with patched releases (**npm audit** clean). Upgrade **[`apps/web/package.json`](../apps/web/package.json)** **`vite`** from **5.x** to **`^6.4.2`** (patched line for esbuild-related **`vite`** advisory chain); keep **`@vitejs/plugin-react`** **`^5.1.4`** (peer supports Vite 6). Refresh **[`package-lock.json`](../package-lock.json)** with **`docker run … node:24-bookworm-slim npm install`** before commit so **Linux `npm ci`** stays valid.

**Reason:** Dependabot/npm audit flagged **hono**, **undici** (via Wrangler 3 / Miniflare), and **esbuild** (via Vite 5 / Wrangler); Wrangler 4 + Vite 6.4.2 clears the tree without `overrides`.

**Rejected alternatives:** **`npm audit fix --force`** (would jump versions unpredictably). Staying on **Wrangler 3** — audit remained red on **undici**. **`overrides`** for **undici**/**esbuild** — risks breaking **workerd**/**miniflare** pairing.

**Do not suggest:** Removing the Linux lockfile refresh step when bumping dashboard deps on macOS-only machines.

---

### 2026-05-06: Dependabot version updates + Linux lockfile verification

**Decided:** Commit **[`.github/dependabot.yml`](.github/dependabot.yml)** with **`version: 2`** and three **`updates`** entries (**`npm`**, **`pip`**, **`github-actions`**) at **`directory: "/"`**, **`schedule.interval: weekly`**, **`day: monday`**, **`open-pull-requests-limit: 15`** (raised from **5** when Dependabot hit the open-PR cap). Enable Dependabot alerts + automated security fixes on the operator fork via GitHub API (**`PUT …/vulnerability-alerts`**, **`PUT …/automated-security-fixes`**). When **`npm ci`** fails on Linux with **`Missing: @emnapi/runtime@… from lock file`**, refresh **`package-lock.json`** using **`npm install`** on **Linux x64** (verified in-agent with **`docker run … node:24-bookworm-slim`**) so hoisted **`node_modules/@emnapi/runtime`** entries exist — same constraint as **2026-05-02 (PM)** lockfile ADR; do not strip those entries from macOS-only lockfile regens.

**Reason:** Scheduled dependency PRs + alerts without manual polling; **`npm ci`** in **CI** must match **`ubuntu-latest`**, not only darwin arm64 lockfile generation.

**Rejected alternatives:** Dependabot alerts-only (no **`dependabot.yml`**) — misses routine semver bumps.

**Do not suggest:** Removing **`github-actions`** ecosystem while workflows pin **`@v5`**/**`@v6`** — keep Actions bumps reviewable via PRs.

---

### 2026-05-04: Speed-to-lead cohort — FUB `created`, smart list snapshot, max age

**Decided:** Migration **[`0014_speed_leads_fub_created.sql`](../apps/api/migrations/0014_speed_leads_fub_created.sql)** adds **`leads.fub_created_at`** (Unix) and **`speed_leads_list_members`**. **`Db.upsertLeadFromPerson`**, **`upsertLeadProfile`**, and reconcile lead upserts set **`fub_created_at`** from FUB **`created`/`createdAt`** via **`COALESCE(leads.fub_created_at, …)`**. Manager **`speed_to_lead_seconds_avg`** and **`GET /api/manager/speed-to-lead-detail`** require **`fub_created_at`** and **`first_call_time`**, bucket **`fub_created_at`** in today’s **`APP_TZ`** window with lower bound **`max(day_start, now − SPEED_LEADS_MAX_AGE_DAYS)`** (default **3** days). When **`SPEED_LEADS_SMART_LIST_ID`** is set ([`wrangler.toml`](../apps/api/wrangler.toml) production **`277`**), both endpoints **`INNER JOIN`** **`speed_leads_list_members`** for that list id; **`syncSpeedLeadsList`** runs on the **minute** Worker cron, replaces membership from **`GET /people?listId=…&fields=id,created`**, and **`mergeSpeedLeadsFromSmartList`** upserts **`leads.fub_created_at`** so queue people appear before ISA webhooks. Speed **detail** lists leads **without** a first call yet (**Pending** / **`response_seconds` null**); **overview average** uses **`AVG(CASE WHEN first_call_time IS NOT NULL THEN … END)`** only. When the list id env is **unset**, there is **no** membership filter (local dev). **`leads.created_at`** stays first-ingest Unix for debugging.

**Reason:** Ingestion-time **`created_at`** misclassified long-weekend / cleanup leads as “born today”; smart list membership aligns KPIs with the ISA new-lead queue.

**Rejected alternatives:** Single timestamp column repurposed without migration (would confuse historical rows).

**Do not suggest:** Dropping **`SPEED_LEADS_SMART_LIST_ID`** in production without operator approval.

**Backfill:** Existing **`leads`** rows pick up **`fub_created_at`** on the next webhook **`getPerson`** path or **`reconcileTagEvents`** lead upsert (reconcile already requests **`created`** in **`FUB_FIELDS`**).

---

### 2026-05-04: Manager speed-to-lead detail endpoint caps at 500 rows

**Decided:** [`GET /api/manager/speed-to-lead-detail`](../apps/api/src/routes/manager.ts) returns the same **`leads`** cohort as **`speed_to_lead_seconds_avg`** (see ADR **Speed-to-lead cohort — FUB `created`, smart list snapshot, max age** above), ordered by **`fub_created_at`**, with **`LIMIT 501`** and **`truncated: true`** when more than 500 rows exist (response slices to 500).

**Reason:** Keeps Worker responses bounded for managers with large daily cohorts; UI shows an amber truncation notice.

**Rejected alternatives:** Unbounded full cohort — risk of oversized JSON and slow reads on busy days.

**Do not suggest:** Raising the cap without an explicit operator request or pagination design.

---

### 2026-05-04: Webhook handlers defer FUB fetch + D1 writes via `executionCtx.waitUntil`

**Decided:** All eight Worker webhook entrypoints (`peopleTagsCreated`, `peopleUpdated`, `callsCreated`, `emailsCreated`, `textMessagesCreated`, `appointmentsCreated`/`Updated`, `dealsCreated`/`Updated`, `peopleStageUpdated`) perform **`Db.logWebhook` first** inside **try/catch** (on failure log + treat as **non-duplicate** so background work still queues — matches audit remediation plan), return **200** with **`{ ok: true, queued: true }`**, and move **`settleAll` + FUB REST + downstream D1** into **`c.executionCtx.waitUntil(...)`** via **`deferWebhookWork`** in [`apps/api/src/webhooks/handlers.ts`](../apps/api/src/webhooks/handlers.ts). **`deferWebhookWork`** catches missing **`executionCtx`** (bare handler tests) and uses a floating promise so Vitest still observes async side effects.

**Reason:** Acknowledge webhooks immediately so FUB retry behavior stays bounded; **`webhook_log`** remains the dedupe gate when the insert succeeds.

**Rejected alternatives:** Cloudflare Queues (explicitly rejected by operator). Holding 200 until all **`getPerson`/`getCall`** completes (previous behavior).

**Mitigations already in place:** `sweepMonitoring` (minute), `sweepFunnelOutcomes` (hourly safety net), `runScheduledTeBackfill` (daily D1 TE gap fill), subtractive tag diff on `peopleUpdated`.

**Known residual gap:** **`callsCreated`** has **no** recovery cron — if the background **`ingestCall`** promise is dropped after the Worker responds **200**, that single event is **permanently lost** in D1 unless replayed manually; **do not** add an automated calls replay job unless operators report systematic drift.

**Do not suggest:** Moving **`logWebhook` after** the FUB fetch; removing try/catch around **`logWebhook`** without an ADR.

---

### 2026-05-03: Manager `hourly_stats` — webhook-side rollup + lead `created_at`

**Decided:** Populate **`hourly_stats`** incrementally from Workers webhooks (not a cron replay): **`callsCreated`** calls **`Db.incrementHourlyStatsFromOutboundCall`** when the call is outbound (`!isIncoming`) and **`userId`** is numeric — **`dials += 1`**, **`conversations += 1`** when **`durationSeconds ≥ 60`** (aligned with manager **`calls_fallback`**), **`talk_time_seconds += floor(duration)`**. **`openTransferEvent`** calls **`Db.incrementHourlyStatsTransfer`** after a successful **`transfer_events` INSERT** when **`isa_user_id`** is non-null — **`transfers += 1`**. Both use **`bucketKey(iso, "hour", APP_TZ)`** to match **`GET /api/manager/hourly`**. Errors are logged and swallowed at the webhook boundary (HTTP 200 preserved). **`upsertLeadFromPerson`** / **`upsertLeadProfile`** set **`leads.created_at`** on first insert only via **`COALESCE(leads.created_at, excluded.created_at)`** for manager speed-to-lead.

**Reason:** Pre-computed buckets avoid scanning **`calls`** / **`transfer_events`** on every manager poll once rows exist; **`APP_TZ`** keeps rollup and read paths consistent.

**Rejected alternatives:** Only cron backfill — adds lag and duplicate logic vs. live events. Writing **`hourly_stats`** inside **`upsertCall`** without the webhook guard — would double-count if other code paths call **`upsertCall`**.

**Do not suggest:** Removing try/catch around rollup calls on webhook paths.

---

### 2026-05-03: CI-green gate for Cloudflare deploy workflows (AUD-014)

**Decided:** **[`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml)** and **[`.github/workflows/deploy-fub-isa-web.yml`](.github/workflows/deploy-fub-isa-web.yml)** deploy only after the **`CI`** workflow completes successfully on a **`push`** to **`main`** (`workflow_run`, `workflows: ["CI"]`, `types: [completed]`), plus **`workflow_dispatch`** for manual releases. Each deploy job filters changed files (`git diff HEAD^ HEAD`) so SDK-only or docs-only pushes skip **`wrangler deploy`** while still satisfying “green CI first.” PR **`CI`** runs do not deploy (`head_branch` / `event` guards).

**Reason:** Avoid uploading Workers/Pages artifacts when the canonical **`CI`** workflow has already failed on **`main`**; keeps audit remediation AUD-014 explicit without removing the existing typecheck / Vitest / pytest steps inside deploy jobs.

**Rejected alternatives:** **`workflow_run` only** without path filters — would no-op deploy steps on unrelated pushes but still spin runners (mitigated by cheap skip steps); **`push` + required status checks** — duplicate policy vs. explicit **`workflow_run`** linkage auditors asked for.

**Do not suggest:** Re-adding unconditional **`on.push.paths`** deploy triggers without also tying them to green **`CI`** unless product explicitly accepts deploy-before-verify races.

---

### 2026-05-02: Docs-as-code onboarding hub (`docs/` + `CONTRIBUTING.md`)

**Decided:** Add human-facing documentation under [`docs/`](../docs/README.md): architecture overview, runbooks, roadmap (maintenance / debt / features), glossary + 3-day onboarding, and numbered ADRs [`docs/adr/0001`](../docs/adr/0001-polyglot-cloudflare-dashboard.md) through [`0005`](../docs/adr/0005-ci-deploy-and-d1-migrations.md) with **Status / Context / Decision / Consequences** plus pointers to dated entries in this file. Add root [`CONTRIBUTING.md`](../CONTRIBUTING.md) (branching, PR checklist, CI tables, link to runbooks). Extend root [`README.md`](../README.md) with a documentation table, key-contact placeholders (`<!-- TODO: VERIFY -->`), and correct the SDK marketing line to **sync `requests` by default**. Align [`DEPLOY.md`](../DEPLOY.md) prerequisites and root [`package.json`](../package.json) **`engines.node`** with **Node 24** / **npm 11** (matches [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).

**Reason:** Onboarding and audits need a stable, linkable doc tree; `memory-bank/` stays optimized for agent session state and long-form ADR narrative.

**Rejected alternatives:** Retiring `memory-bank/` in favor of `docs/` only — breaks `.cursorrules` mandatory read/update workflow. Leaving `engines` at `>=20` while CI pins 24 — reintroduces lockfile/npm drift already fixed once for Linux CI.

**Do not suggest:** Removing the documentation maintenance pact in [`docs/README.md`](../docs/README.md) or skipping doc updates on architectural PRs without an ADR follow-up.

---

### 2026-05-02 (PM): CI auto-deploys both Worker and Pages on push to `main`; fork-safe gate retained

**Decided:** Push to `main` on `johnbarry-tpg/follow-up-boss` (the operator's fork) drives two parallel GitHub Actions workflows that **deploy** to Cloudflare:
- [.github/workflows/deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml) (existing) deploys the **`fub-isa-api`** Worker after typecheck + Vitest API + Vitest web + pytest pass.
- [.github/workflows/deploy-fub-isa-web.yml](.github/workflows/deploy-fub-isa-web.yml) (new, this ADR) deploys the **`fub-isa-web`** Pages site after typecheck + Vitest web + `build:web`.

Both workflows retain the **`Require Cloudflare API token`** step that fails fast with a friendly `::error::` annotation when the secret is absent, so a fresh fork still gives a useful message instead of an opaque wrangler error. Repo secrets **`CLOUDFLARE_API_TOKEN`** + **`CLOUDFLARE_ACCOUNT_ID`** must be set on the fork (via `gh secret set ... ` reading from stdin to avoid argv/log echo). The two live-FUB-API test files [tests/test_corrected_apis.py](tests/test_corrected_apis.py) + [tests/test_people_unclaimed.py](tests/test_people_unclaimed.py) are marked **`pytestmark = pytest.mark.integration`** so the **`-m not integration and not slow`** default in [pyproject.toml](pyproject.toml) deselects them in CI.

**Reason:** Manual `npm run deploy:api` / `npm run deploy:web` had been the only path to production. Push-to-deploy gives faster feedback (every merge to `main` is verified via the same install + typecheck + tests + wrangler upload that an operator would otherwise run by hand), removes the chance of forgetting to deploy after a merge, and keeps the production state at all times equal to whatever last passed CI on `main`. The fork-safe gate is retained because forks (e.g. ephemeral contributor forks) cannot inherit secrets from upstream and we want the failure mode to be a clear annotation rather than a wrangler authentication stack trace.

**Rejected alternatives:** **(a)** Use a single workflow that deploys both Worker and Pages serially — couples the two deploy lifecycles unnecessarily and ties Pages deploy time to Worker test+deploy time; the parallel split lets a Worker-only change skip the web `build:web` (and vice versa) via path filters. **(b)** Add `CLOUDFLARE_API_TOKEN` as a GH organization secret — orgs aren't relevant for a personal fork, and per-repo scoping limits blast radius. **(c)** Use `cloudflare/wrangler-action` instead of `npm run deploy:*` — adds an action dependency, hides which wrangler version is actually used, and the `npm run` form already works and stays in sync with the local dev experience. **(d)** Auto-run `wrangler d1 migrations apply --remote` in the deploy workflow — risk of an unreviewed schema change going to production on a routine commit; keep operator-run for now (file a follow-up ADR if migration cadence changes).

**Do not suggest:** Removing the **`Require Cloudflare API token`** guard from either workflow (it's the contract for fork safety). Putting `CLOUDFLARE_API_TOKEN` in a `[vars]` block of `wrangler.toml` or in `.dev.vars` (only secrets, never vars; never committed). Re-introducing **`FOLLOW_UP_BOSS_API_KEY`** / **`X_SYSTEM`** / **`X_SYSTEM_KEY`** as GitHub secrets to "make pytest run the live tests in CI" — those tests are intentionally deselected via the `integration` marker so CI doesn't depend on a live FUB account; if you ever want to run them, do so locally with the dev `.env` or in a separate manually-triggered workflow that's gated behind `if: ${{ vars.RUN_INTEGRATION == 'true' }}`. Removing **`pytestmark = pytest.mark.integration`** from any of the live-FUB-API test files.

---

### 2026-05-02 (PM): CI runners pinned to Node 24 / npm 11; lockfile holds the missing `@emnapi/runtime` entry rather than regen

**Decided:** Both GitHub Actions workflows ([deploy-fub-isa-api.yml](.github/workflows/deploy-fub-isa-api.yml) and [ci.yml](.github/workflows/ci.yml)) pin **`node-version: "24"`** (which ships **`npm 11.x`**) on **`actions/setup-node@v5`** with **`actions/checkout@v5`** and **`actions/setup-python@v6`** (all native Node 24, removes the GitHub Actions Node 20 deprecation warning). The root [package-lock.json](package-lock.json) carries an explicit hand-injected **`node_modules/@emnapi/runtime: 1.10.0`** entry (transitive of **`@rolldown/binding-wasm32-wasi`** / peer of **`@napi-rs/wasm-runtime`** under **`vitest@^4`**). The opt-in env block **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true`** is removed.

**Reason:** npm 11's host-only resolver writes lockfiles that omit `node_modules/<pkg>` entries for transitive deps of optional packages that don't apply to the host. macOS arm64 dev boxes thus produce lockfiles that npm `ci` accepts on darwin but fails on Linux x64 with **`Missing: @emnapi/runtime@1.10.0 from lock file`**. We can't safely regen the lockfile from the dev machine (npm 11 strips the cross-platform Rolldown bindings we need at deploy time), so we hold the explicit entry in source control. Pinning CI's `node-version` to `"24"` aligns CI's npm with the npm 11 that wrote the rest of the lockfile.

**Rejected alternatives:** **(a)** Pin `node-version: "22"` and run `npm install -g npm@latest` before `npm ci` — extra step per job, no upside vs. just bumping `node-version`. **(b)** Run `npm install` in CI instead of `npm ci` — defeats determinism and removes the strict-lockfile guard that caught this in the first place. **(c)** Regen the lockfile in a Linux Docker container on every dev machine — Docker isn't always running and the pull cost on `node:24` over `linux/amd64` emulation on Apple Silicon is multi-minute (was hanging at >13 min in this session). **(d)** Add `@emnapi/runtime` as an explicit `optionalDependency` in `package.json` — pollutes the public dep graph with an internal Rolldown transitive.

**Do not suggest:** Removing the explicit `node_modules/@emnapi/runtime` entry from [package-lock.json](package-lock.json) without first regenerating the full lockfile from a Linux x64 host (Docker / GH Actions / Linux dev box) so all platform-specific Rolldown bindings stay intact. Downgrading `node-version` below `"24"` in either workflow without re-aligning the npm version. Re-introducing **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24`** — `actions/{checkout,setup-node}@v5` and `actions/setup-python@v6` are already on Node 24 natively.

---

### 2026-05-02 (PM): ISA pace chart — full condition rewrite (supersedes decision tree v2)

**Decided:** Replace `assignPerformanceCondition` end-to-end with an explicit decision tree per operator audit (`condition_assignment_full_rewrite_d593d99a` plan): (1) **Single-source slope range** — `range = scaleCeiling − scaleFloor` from `computePerformanceScale`. **Hybrid denominator removed**; `chartDomainFloor`/`chartDomainCeiling` parameters removed. (2) **Explicit gates** — `n=0` → `insufficient_data` ("No Data"); `n=1` → new `non_existence_new` ("Non-Existence (New)"); `range ≤ 0` → `emergency` (zero-range guard, fires before slope); latest median `≤ scaleFloor + 5%·range` → `non_existence` ("Non-Existence (Collapsed)"). (3) **Slope bands** (single-week, no steep-NE path): `< −0.10` Danger, `< −0.001` Emergency, `[−0.001, 0.001]` Emergency (flat), `(0.001, 0.10]` Normal, `> 0.10` Affluence. (4) **Power (4-week sustained-high)** — fires only when `n ≥ 8` and last 4 finite team-medians all `≥ scaleCeiling − 15%·range` and 3-vs-3 `|trendDelta| < 5%`. **Granularity gating removed** (Power may fire on hourly windows). **Affluence-vs-trend downgrade removed**. (5) **Power Change** — fires *only inside* the Power-eligible branch when a personnel entry has `trigger_power_change && prior_condition === "POWER"`; outside Power eligibility, personnel entries are ignored. (6) **`trendConfirms`** — when 6-bucket 3-vs-3 trend on team medians contradicts the single-week slope direction, the badge suffix gets a `⚠` glyph (operator monitor-next-week hint). (7) **Result shape** adds `reason: string` (audit) and `trendConfirms: boolean | null`; the `confidence === "new"` value is removed (replaced by the distinct `non_existence_new` condition).

**Reason:** Operators reported `non_existence` over-firing on stable, healthy teams. Audit identified two root causes: window-derived `dataSpan` collapsing to a near-zero floor when the team is consistent (false `Collapsed` triggers via inclusive `<=` against `histMinData + 0.05 × dataSpan`), and the steep-slope `≤ −0.15` band firing on noisy small windows. Single-source `range` from `computePerformanceScale` (recent-history universe) gives a stable, generous denominator; removing the steep-slope NE path keeps "very bad week" firmly in **Danger**, not **Non-Existence**.

**Rejected alternatives:** Hybrid `range = max(dataSpan, chartSpan, ε)` (the previous v2 design — caused the false-positive Collapsed problem under tight team consistency); 28-day daily Power streak (too strict for shorter windows operators monitor); Affluence-vs-grouped-Δ% downgrade (added cognitive load without changing the operator action).

**Supersedes:** **2026-05-02: ISA pace chart — trustworthy badges (decision tree v2)** in this file (the entry below) and the badge paragraph of **2026-05-03**.

**Do not suggest:** Restoring `computeHybridBadgeSlopeRange`, the steep-slope `non_existence` path, the 28-day Power streak, the granularity gating, or the Affluence-vs-trend downgrade without a new ADR. Deriving `historicalMin/Max` from a true all-time aggregate (rather than `scaleFloor/Ceiling`) is the documented next step if Collapsed still over-fires on tight windows — flagged as deferred follow-up.

---

### 2026-05-02: ISA pace chart — trustworthy badges (decision tree v2) **(superseded)**

> **Superseded** by **2026-05-02 (PM): ISA pace chart — full condition rewrite** above. Retained for historical context.

**Decided:** (1) **Hybrid slope denominator:** **`computeHybridBadgeSlopeRange`** → **`range = max(ε, dataSpan, chartSpan)`** where **`dataSpan`** is max−min of **finite** team medians on **[0, end)** (same trailing exclude as the chart) and **`chartSpan`** uses **`chartDomainFloor`/`chartDomainCeiling`** when passed, else **`scaleCeiling − scaleFloor`**. Relative slope = **(last − prior finite median) / range**. (2) **`relativeSlopeToCondition`** (inclusive steep/floor cuts): **≤ −0.15** Non-Existence, **≤ −0.10** Danger, **&lt; −0.001** Emergency, **≤ 0.001** Emergency (flat / tiny positive), **≤ 0.10** Normal, else Affluence. (3) **Non-Existence (Collapsed)** when medians have spread and last median ≤ **`histMinData + 0.05 × max(dataSpan, ε)`**. (4) **Affluence downgrade:** base Affluence + grouped **`deltaPct < −2`** → **Normal** + suffix **`(spike vs trend)`** (from **`computeGroupedSixBucketTrend`** on summed smoothed pace). (5) **Power:** only when **`granularity === 'day'`** (SPA passes pace granularity); **`POWER_STREAK_BUCKETS_DAILY = 28`** consecutive buckets each finite **≥ 0.85 × histRef** with **`histRef = max(scaleCeiling, chartDomainCeiling)`**; **`hour`** disables Power; requires ≥8 finite medians, **`deltaPct ≥ −2`**, no crisis headline (**danger** / **emergency** / **non_existence**). (6) **Y-axis** behavior from **2026-05-03** below (**ticks**, **`divisionLabel`**) unchanged.

**Reason:** Align badges with manager precedence: flat week-over-week must not read Normal; neither collapsed data-only range nor pixel stretch alone should dominate slope sensitivity; Power reflects month-long top-band behavior on daily lanes.

**Rejected alternatives:** Chart-domain-only denominator; four-bucket sustained-high tail; Power on hourly without an explicit multi-day bucket rule.

**Do not suggest:** Reverting hybrid **`range`**, **`granularity`** wiring for badges, or Affluence downgrade threshold without ADR.

---

### 2026-05-03: ISA pace chart — locked badge semantics + Y-axis tick honesty

**Decided:** (1) **Performance badge** — superseded by **2026-05-02: ISA pace chart — trustworthy badges (decision tree v2)** for slope denominator, **`relativeSlopeToCondition`** bands, collapsed Non-Existence, Affluence downgrade, and Power streak semantics. (2) **Y-axis:** SPA aligns **Recharts** **`YAxis`** **`ticks`** to **`computePerformanceScale`**’s **`unitPerDivision`** and **extends `yMax`** so the domain is an integer number of steps from **`yMin`** (handles exceptional-line clamp). **`divisionLabel`** includes **`events/day`**.

**Reason:** Operators reported mismatch between “1 div = …” and visible grid; Recharts default ticks did not match our 10-division scale math.

**Rejected alternatives:** Rewriting slope bands without a signed-off table — addressed by **2026-05-02** manager tree.

**Do not suggest:** Removing **`chartDomain*`** from hybrid **`chartSpan`** or dropping grouped Δ% without ADR.

---

### 2026-05-02: Receiving agent leaderboard — percentage display parity

**Decided:** [`AgentReceiveLeaderboard.tsx`](apps/web/src/components/AgentReceiveLeaderboard.tsx) **Share** and **Acceptance** cells use **one decimal** (`toFixed(1)`) with **`title`** **`toFixed(2)`** exact label, matching [`Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx) **% of target**.

**Reason:** Avoid rounding **99.6%** to **100%** (`Math.round`) at acceptance/share boundaries.

**Rejected alternatives:** Extract shared formatter package (unnecessary for two call sites).

---

### 2026-05-02: Chart fidelity audit (CV-PACE / CV-HM / CV-LB / CV-TT)

**Decided:** (1) **`assignPerformanceCondition`** accepts optional **`chartDomainFloor` / `chartDomainCeiling`**; relative slope uses that rendered Y range when passed so badge sensitivity matches **Recharts** `YAxis` domain (fixes zero-baseline stretch vs internal scale floor). (2) **`computeGroupedSixBucketTrend`** averages only **finite** values per older/newer half and requires **≥2 finite buckets per half**; missing buckets do **not** count as zero—otherwise segment/projection/`deltaPct` are suppressed. (3) Pace chart **Line**/**Area** series use **`linear`** interpolation (not **`monotone`**) to avoid spline overshoot. (4) Shared pace tooltip: sort **missing smoothed last** + one-line explanation. (5) Heatmap: on-screen note that **color scale max uses full 0–23**; column header **Σ 8–20** + title. (6) ISA leaderboard **% of target**: **one decimal** display + **`title` tooltip** with two decimals.

**Reason:** Align perception and badge math; prevent sparse-window grouped trend from inventing zeros; reduce misleading curve artifacts; clarify heatmap totals vs displayed hours.

**Rejected alternatives:** Moving all pace badge logic server-side (larger change); visible-only heatmap color scale without opt-in toggle (deferred).

**Do not suggest:** Reverting **`chartDomain*`** wiring for successful metric + threshold bands — operators otherwise misread badge vs chart pixels.

---

### 2026-05-02: Dashboard data visualization audit (DV-001–DV-012)

**Decided:** Ship UI-only fixes from the Hephaestus chart audit: remove dead **`TransferChart`** component file; rename funnel section title on [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx); pace chart — legend **off** by default with opt-in checkboxes for legend + **shared bucket tooltip**; per-ISA smoothed lines use **`colorForIsa`** with dash/opacity when chart-wide grouped trend is declining (`deltaPct < -2`), not red/green strokes; footnote that Recharts X-axis is **categorical** (equal spacing per bucket); funnel bars use **`max(4px, cohort%)`** width with tooltip stating exact cohort share; communication radial gauges show **“Above cap …”** when value exceeds target max; hourly heatmap uses **slate→sky** sequential fill instead of green-only; sparkline adds **`sr-only`** numeric summary; funnel warnings control uses **SVG** instead of emoji.

**Reason:** Reduce misleading encoding, clutter, and a11y noise without changing API contracts or statistical pipelines (`pace.ts`, funnel services unchanged).

**Rejected alternatives:** Recharts true time-scale refactor for pace (too large for this pass); server-side legend capping (API already respects `isaIds`).

**Do not suggest:** Removing the categorical-axis footnote — operators otherwise misread uneven calendar gaps.

---

### 2026-05-01: Pace chart — daily per-ISA lines plot zero as zero (display vs math split)

**Decided:** In [`computeIsaPace`](apps/api/src/services/pace.ts), maintain two normalized series per ISA: a **math** series (`count === 0 -> null`, unchanged) for OLS `trend`, `trendSlope`, and team **median / P25 / P75 / team trend**; and a **display** series for per-ISA **`raw`** and **`smoothed`**. On **`granularity === "day"`**, display uses real zeros for empty buckets so the chart shows a line on the floor. On **`granularity === "hour"`**, display equals math (gaps on zeros) so off-hours do not flatten the chart.

**Reason:** Operators read “no segment” as ambiguous; a visible **0** on the daily ISA Live Transfer Volume Pace chart matches the “zero successful that day” mental model without reintroducing the old bug where OLS and team percentiles collapsed toward zero when every idle bucket was numeric zero.

**Rejected alternatives:** Plotting zeros for hourly buckets (too noisy); moving team median to the display matrix (would collapse the P25–P75 band when most ISAs idle most days).

**Do not suggest:** Removing the math series — trend and team corridor must keep null-on-zero semantics.

---

### 2026-05-01: ISA Communication Volume — D1 + webhooks + end-anchored window

**Decided:** Add **`isa_outbound_messages`** (`email` \| `sms`, `fub_resource_id`, `isa_user_id`, `occurred_at`, `raw_json`) fed only by FUB webhooks **`emailsCreated`** and **`textMessagesCreated`** (outbound-only after `GET /events/{id}` / `GET /textMessages/{id}`). Calls stay in **`calls`**; dashboard counts outbound calls via **`json_extract(raw_json,'$.userId')`** joined to **`isas.active = 1`**, **`is_incoming = 0`**. **`GET /api/stats/communication-volume`** uses **`communicationWindowBounds(toIso, period, APP_TZ)`** — **day** = one local calendar day containing **`toIso`**; **week** = seven local days ending on that anchor — independent of dashboard **`from`**. Gauge caps from **`communicationTargets`** (daily; ×7 when `period=week`); **`0`** means use max visible count per metric.

**Reason:** Single D1 read path (no FUB fan-out on refresh); matches operator mental model “how did we do today/this week as-of range end”; aligns ISA validity with existing **`active = 1`** gate.

**Rejected alternatives:** Polling FUB per ISA on each dashboard load; treating communication window as full **`clampRange(from,to)`** (would duplicate KPI range and overload the monitoring row).

**Do not suggest:** Removing signature verification on the new webhook routes; counting inbound email/SMS as “sent”; using SQLite `strftime` for **`APP_TZ`** day boundaries — use Intl via [`bucketKey`](apps/api/src/lib/buckets.ts) / [`communication-window.ts`](apps/api/src/lib/communication-window.ts).

---

### 2026-05-01: AUD-014 — Inline tests on deploy ref vs `workflow_run`
**Decided:** Add **typecheck**, **API Vitest**, **web Vitest**, and **pytest** steps directly in [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) **before** `wrangler deploy`, instead of chaining deploy to a successful `workflow_run` of `ci.yml`.
**Reason:** Inline gates run on the **exact git ref** being deployed and avoid fork/base-ref quirks reported with `workflow_run` (where `github.ref` may track the default branch). Deploy still triggers only on `paths` matches + `main`.
**Rejected alternatives:** `workflow_run`-only coupling (subtle event/ref behavior); removing `ci.yml` (still valuable for PRs).
**Do not suggest:** Dropping pytest from the gate without an ADR — Python SDK shares the repo.

### 2026-05-01: AUD-008 — plugin-react 5 + Vitest log level (supersedes “defer” note)
**Decided:** Ship **`@vitejs/plugin-react` `^5.1.4`** and set Vite **`logLevel: "error"`** when **`process.env.VITEST`** is set in [`apps/web/vite.config.ts`](apps/web/vite.config.ts), so **`npm --workspace apps/web run test`** stderr stays clean while **`vite build`** behavior remains unchanged (build was already warning-free).
**Reason:** Vite **5.4** + non-Rolldown `@vitejs/plugin-react` still merges deprecated `esbuild` keys alongside built-in `oxc`; upgrading the plugin narrows the surface; suppressing **warn** during Vitest avoids masking real **`error`** logs.
**Rejected alternatives:** Global stderr suppression; jumping to Vite 6/7 in the same train (out of minimal-scope plan).
**Do not suggest:** Removing the Vitest log workaround without verifying Rolldown-only path or upgraded Vite.

### 2026-05-01: PyPI — round-2 SDK chores remain git-only
**Decided:** Changes in **`44d5da2`** (AUD-016/018/019) do **not** trigger a PyPI release this train.
**Reason:** Same cadence as round-1 remediation — operator rollout was git + Cloudflare first; PyPI needs version + CHANGELOG + publish checklist.
**Rejected alternatives:** Blocking dashboard/toolchain work on a Python upload.
**Do not suggest:** Publishing without a deliberate version bump in the same commit series.

### 2026-05-01: Round-2 audit — CI/deploy gates are optional until BUILD
**Decided:** The round-2 sweep recorded **AUD-014** (`deploy-fub-isa-api.yml` does not depend on **`ci.yml`**) as a **P3** ergonomics / safety gap, not an emergency revert of production. Fixing it requires a deliberate workflow edit — tracked in [audit-remediation-plan-2026-05-01-round2.md](audit-remediation-plan-2026-05-01-round2.md), not implied by adding **`ci.yml`** alone.
**Reason:** Operators may still want hotfix deploys when Actions is red for unrelated reasons; coupling deploy to CI is a product/process choice.
**Rejected alternatives:** Declaring production “unsafe” solely because workflows are decoupled — runtime gates (manual Wrangler, smoke) remain valid.
**Do not suggest:** Removing **`ci.yml`** or **`deploy-fub-isa-api.yml`** without an ADR — both workflows serve different intents.

### 2026-05-01: AUD-008 — Vite Vitest deprecation warnings deferred *(superseded — see “AUD-008 — plugin-react 5 + Vitest log level” above)*
**Decided:** Leave **`esbuild` / `oxc` deprecation warnings** emitted during **`npm --workspace apps/web run test`** unresolved until a coordinated **`vite`** + **`@vitejs/plugin-react`** toolchain bump on **`apps/web`** (see audit **AUD-008**).
**Reason:** Fixing warnings requires upgrading the bundler/plugin pair; out of scope for the remediated AUD rollout and carries frontend regression risk unrelated to correctness fixes.
**Rejected alternatives:** Pinning silent ignores in Vitest config without upgrading (masks future breakage); rewriting plugin internals locally.
**Do not suggest:** Removing Vitest warnings by suppressing stderr globally.

### 2026-05-01: PyPI publish deferred after SDK remediation batch
**Decided:** The **`follow-up-boss`** package changes (**AUD-002**, **003**, **006**, **011**) ship in git (`fa2ac5a`) without an immediate **PyPI** version bump or upload this session.
**Reason:** Operator asked for phased git/deploy rollout first; PyPI release cadence is a separate ship train (changelog, version, twine/trusted publishing).
**Rejected alternatives:** Blocking the dashboard remediation on a Python release.
**Do not suggest:** Publishing to PyPI without an explicit version bump + CHANGELOG entry in the same change set.

### 2026-05-01: Audit remediation — QA summary scoped to active ISAs
**Decided:** [`computeQaSummary`](apps/api/src/services/qa-summary.ts) **`INNER JOIN isas`** clauses now require **`active = 1`**, matching the 2026-04-27 KPI / leaderboard validity gate (inactive auto-upserts stay off QA rollup).
**Reason:** Audit **AUD-004** — prior join admitted any `isas` row tied to `te.isa_user_id`, diverging from receiving-agent leaderboard / pace semantics.
**Rejected alternatives:** Leaving QA inclusive of inactive roster rows (operators expect QA strip to match “real ISA” cohort).
**Do not suggest:** Dropping the active gate without an ADR — QA is an operator surface tied to curated ISA validity.

### 2026-05-01: Full codebase debug sweep — ledger + severity rubric
**Decided:** Completed a read-only phased sweep (Python SDK + TS Worker + web SPA + shared + migrations + scripts + CI). All substantive findings are recorded in [memory-bank/audit-2026-05-01.md](memory-bank/audit-2026-05-01.md) with IDs **AUD-001**–**AUD-011**, severities **P0–P3** (no P0/P1 this round). Application code was **not** edited during the sweep; remediation is deferred to a separate BUILD plan keyed off **AUD-*** entries.
**Reason:** Satisfy the Hephaestus workflow request for a single auditable trail before any fixes land; keep blast-radius and evidence (tests, line refs) attached to each finding.
**Rejected alternatives:** Ad-hoc fixes during the audit (would blur evidence); dumping findings only in chat (not durable for the team).
**Do not suggest:** Treating the absence of P0/P1 as proof of zero production risk — runtime-only gaps remain possible (`needs-runtime-repro` where noted).

### 2026-05-01: GitHub Actions `deploy-fub-isa-api` — Node 24 opt-in, Node 22 for project, token preflight
**Decided:** Workflow [`.github/workflows/deploy-fub-isa-api.yml`](.github/workflows/deploy-fub-isa-api.yml) sets top-level **`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true`** so `actions/checkout` / `actions/setup-node` use the platform’s Node 24 path for action JavaScript (per GitHub’s 2025-09-19 changelog). The job uses **`node-version: "22"`** for the repository’s `npm ci` + `wrangler deploy` (satisfies root `engines.node >= 20`). A **Require Cloudflare API token** step runs after `npm ci` and fails with an explicit `::error` if **`secrets.CLOUDFLARE_API_TOKEN`** is empty, because fork repositories do not inherit secrets from `upstream` and a missing token is the most common reason `wrangler deploy` returns **exit 1** in CI.
**Reason:** Remove the Node 20 deprecation warning noise; make the dominant failure mode self-explanatory in the Actions UI without logging secret material.
**Rejected alternatives:** Bumping only `node-version` without `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24` (leaves the checkout/setup-node action-runtime warning); silent reliance on Wrangler’s auth error alone (reads as a generic “deploy failed”); encoding the token in the repo (forbidden).
**Do not suggest:** Storing `CLOUDFLARE_API_TOKEN` in plaintext in the workflow; removing the preflight and “fixing” CI by disabling the job without documenting fork secrets.

### 2026-04-30: Transfer & handoff performance funnel replaces transfer quality funnel
**Decided:** A new combined funnel — [`computeTransferHandoffFunnel`](apps/api/src/services/transfer-handoff-funnel.ts) + [`TransferHandoffFunnel.tsx`](apps/web/src/components/TransferHandoffFunnel.tsx) — fully replaces the legacy 12-stage quality funnel. Cohort = first-occurrence in range of **`ISA_TRANSFER_SUCCESSFUL`** (`entry_kind=live`) **OR** **`ISA-HANDOFF`** (`entry_kind=handoff`) with the same active-ISA / re-attribution semantics as Pace, deduplicated per the configurable **`funnelEntryDedupRule`** (`live_wins` default | `handoff_wins` | `count_both`). Twelve stages: **(1)** entered, **(2)** received_by_agent, **(3)** accepted_by_agent, **(4)** qualifying_call, **(5)** appointment_set, **(6)** appointment_held, **(7)** opportunity, **(8)** in_contract, **(9)** inspection_complete, **(10)** closed_won, **(11)** commission_recognized, **(12)** reactivated. Each cohort person is evaluated against all 12 stages; the funnel guarantees `count[N+1] <= count[N]` (any violation surfaces as a `negative_funnel_step` warning).

**Ingestion pipeline:** new D1 migration [`0011_funnel_outcome_tables.sql`](apps/api/migrations/0011_funnel_outcome_tables.sql) introduces `fub_appointments`, `fub_deals`, `lead_stage_events`, `lead_assignments`, plus three manager-editable maps (`pipeline_stage_map`, `lead_stage_map`, `appointment_outcome_map`). FUB webhooks **`appointmentsCreated`/`Updated`**, **`dealsCreated`/`Updated`**, **`peopleStageUpdated`** are subscribed by [`register-webhooks.mjs`](apps/api/scripts/register-webhooks.mjs) and handled in [`handlers-outcomes.ts`](apps/api/src/webhooks/handlers-outcomes.ts); the existing `peopleUpdated` handler now also appends `lead_assignments` rows when `assignedUserId` changes. Hourly safety-net cron [`sweepFunnelOutcomes`](apps/api/src/cron/sweepFunnelOutcomes.ts) delta-pulls appointments/deals via FUB REST in case a webhook was lost.

**API surface:** `GET /api/stats/transfer-handoff-funnel` (entryKind toggle + isaIds), `GET /api/stats/transfer-handoff-funnel/cohort?stageKey=...` (drill-down rows), `GET /api/admin/transfer-handoff-funnel-diagnostics` (source-table counts + map coverage + webhook freshness), `GET /api/admin/funnel-warnings` (anomaly rules: `unmapped_pipeline_stage` / `unmapped_lead_stage` / `unmapped_appointment_outcome` / `cohort_without_assignment` / `negative_funnel_step` / `stale_webhook_pipeline` / `commission_without_close` / `close_without_in_contract`), and CRUD over the three maps via `GET /api/admin/funnel-maps` + three `PUT /api/admin/funnel-maps/{pipeline-stage|lead-stage|appointment-outcome}` endpoints. New settings on the dashboard: **`funnelEntryDedupRule`**, **`funnelHandoffAssignmentWindowMinutes`** (default 60), **`funnelHandoffRetentionMinutesForAccepted`** (default 60). The funnel echoes the resolved settings on its response so the UI tooltip can show exactly which dedup rule and windows were in effect.

**UI:** vertical SVG silhouette where each stage row is a centered bar of width proportional to `count / cohort_total`, split into per-ISA color segments via [`colorForIsa`](apps/web/src/components/paceChartColors.ts) and (when `entryKind=both`) further sub-divided into a darker live micro-band and a lighter handoff micro-band; entry-kind toggle (`Both / Live / Handoff`); warnings pill (red badge) opens a modal listing every anomaly; clicking any bar opens a side panel with the cohort persons that reached that stage, deep-linked to FUB. Replaces [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) (deleted).

**Decommissioned:** [`apps/api/src/services/quality-funnel.ts`](apps/api/src/services/quality-funnel.ts), `GET /api/stats/quality-funnel`, `apps/web/src/components/QualityFunnel.tsx`, `apps/web/src/lib/api.ts#qualityFunnel`, `QualityFunnelResponse` / `QualityStage` / `QualityFunnelDiagnostics` shared types, and `quality-funnel.test.ts`. `GET /api/admin/quality-funnel-diagnostics` no longer exists — migrate callers to `transfer-handoff-funnel-diagnostics`. The `quality_stages` D1 catalog table is intentionally left in place (harmless static data; dropping it would require a destructive migration).

**Reason:** The old funnel was narrowly scoped to ISA-side delivery (stage 1 = `ISA_TRANSFER_SUCCESSFUL`, stages 2–4 anchored to `transfer_events`, stages 5–12 hard-coded as “not tracked yet” placeholders). Operators needed visibility of **every** live transfer **and** handoff after it lands in a sales agent's pipeline, through to closing and commission, with anomaly detection so a misconfigured pipeline stage map can't silently disappear leads. Keeping the old funnel alongside would have duplicated ISA attribution logic, doubled the cognitive load, and confused operators about which one was canonical.

**Rejected alternatives:** Extending `computeQualityFunnel` to add stages 5–12 in place (would have re-used the same TE-anchor join that mismatches handoff cohorts; also forced the existing flat-bar table layout to grow without a redesign). Joining FUB Deals/Appointments at read time without ingesting into D1 (per-request FUB calls are too slow and rate-limit prone for a dashboard render path; webhook + cron backfill keeps p95 deterministic). Hard-coding the pipeline-stage / appointment-outcome → funnel-class mapping in TypeScript (every team has a different FUB pipeline; D1 mapping tables + manager UI is the only sustainable surface). Skipping handoff in the cohort and shipping a “transfers only” funnel (handoffs are the explicit other entry kind operators care about and the same downstream stages apply).

**Do not suggest:** Resurrecting `computeQualityFunnel` or `/api/stats/quality-funnel`; bypassing the dedup rule by counting both live and handoff entries by default (operators want a single canonical cohort per person — `count_both` is opt-in); reading FUB Deals/Appointments at request time instead of from D1 (`sweepFunnelOutcomes` + webhooks are the supported ingestion path); silently advancing a person to stage 7+ when the deal's `pipeline_stage_id` is not yet in `pipeline_stage_map` (must surface as `unmapped_pipeline_stage` warning); collapsing the per-ISA color segments into a single emerald bar when more than one ISA is in the cohort (the segmented bar is the contractual at-a-glance attribution view).

---

### 2026-04-30: Independent pace window, preset spans, condition model, `personnel_changes`
**Decided:** (1) **KPI range** ([`RangeControls`](apps/web/src/components/RangeControls.tsx) / `defaultRange`) and **pace-only window** (`paceWindow` in [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx)) are separate state; `GET /api/stats/pace` uses `paceWindow` + ISA chips from the KPI range. Two fetch effects so changing the pace preset does not refetch summary/leaderboard/etc. (2) View presets in [`paceViewPresets.ts`](apps/web/src/lib/paceViewPresets.ts) use **calendar-day spans**: individual **4×7**, department **8×7**, division **13×7**, chief_of_staff / chief_of_operations **26×7**, president **52×7**; all presets use **daily** granularity (no multi-week hourly pace requests). `maxWeeksForPreset` drives trim CTA / clamp instead of a fixed 13-week cap. (3) Section title + chart copy use **Transfer volume** / **Handoff volume** from the metric toggle. (4) [`assignPerformanceCondition`](packages/shared/src/performance-chart-math.ts) replaces `classifyPerformanceCondition` for badges: sufficiency gates on team median finite count, **relative slope** vs `computePerformanceScale` floor/ceiling range (flat → Emergency), grouped 6-bucket trend for **Power** (8+ points, last four bucket medians ≥ 0.85×ceiling, `|trend_frac| < 0.05`), trend overlay only when **n ≥ 6** completed medians. (5) [`PaceResponse`](packages/shared/src/types.ts) gains optional **`personnel_changes`** (see type); [`stats.ts`](apps/api/src/routes/stats.ts) returns **`personnel_changes: []`** until a roster/post signal exists. **Power Change** applies only when an entry has `trigger_power_change === true` and `prior_condition === "POWER"`.
**Reason:** Operators need the pace chart to read a role-sized history while KPIs stay on a shorter header range; condition math must match the documented gates; `personnel_changes` keeps the API schema-ready for a future assignment feed without inferring Power Change from the graph.
**Rejected alternatives:** Keeping a single `range` for pace + KPIs (preset changes incorrectly moved KPI windows); hourly buckets for 26–52 week windows (D1/API cost); inferring Power Change from OLS alone (spec requires an explicit transition signal).
**Do not suggest:** Removing `personnel_changes` from the pace JSON shape; re-coupling preset changes to `setRange`; restoring `classifyPerformanceCondition` for the pace badge.

### 2026-04-30: Pace chart metric (`successful` | `handoff`) + presentation-only view presets
**Decided:** [`GET /api/stats/pace`](apps/api/src/routes/stats.ts) accepts **`metric=successful|handoff`** (default **`successful`** via [`parsePaceChartMetric`](packages/shared/src/pace-metric.ts)); [`computeIsaPace`](apps/api/src/services/pace.ts) threads **`paceMetric`** into [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) using **`PACE_METRIC_TO_TAG`** (same first-occurrence + active-ISA + chip semantics as the heatmap). JSON echoes **`paceMetric`** and **`thresholdBandsApplicable`** (`true` only for **`successful`**). SPA: metric `<select>` + **view preset** dropdown ([`paceViewPresets.ts`](apps/web/src/lib/paceViewPresets.ts)) adjusts **pace-only** date span (stored in `localStorage`); **no org RBAC**. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) adds Recharts-only overlays: [`computePerformanceScale`](packages/shared/src/performance-chart-math.ts), grouped **6-bucket** visual trend + projection on **summed smoothed ISA pace**, **assignPerformanceCondition** badge (supersedes prior `classifyPerformanceCondition` for this chart), **dangerous graph** when [`consecutiveDeclinesAtEnd`](packages/shared/src/performance-chart-math.ts) on **team median** ≥ 3, preset-relative trim CTA via **`maxWeeksForPreset`**. Threshold bands + stretch/exceptional/target reference lines render only when **`thresholdBandsApplicable`**. ISA leaderboard remains **successful-only**; subtitle when chart metric is handoff.
**Reason:** Operators need handoff pace beside successful without implying dashboard settings targets apply to handoff counts; presets encode role-oriented **default windows** without a backend org model.
**Rejected alternatives:** Plotly.js (stay on Recharts); coupling leaderboard to handoff in this pass (optional follow-up); showing green/red threshold zones for handoff (misleading).
**Do not suggest:** New pace metrics without extending **`PACE_METRIC_TO_TAG`** + Vitest; silently treating handoff as “successful” for `% of target`.

### 2026-04-30: Quality funnel TE join uses `fub_person_id` only — cohort is the active-ISA gate
**Decided:** [`loadTransferEventsByPerson`](apps/api/src/services/quality-funnel.ts) loads `transfer_events` rows for cohort persons keyed only on `te.fub_person_id IN (cohort)`. The prior `INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1` is removed, and the `te.isa_user_id IN (filterIsaIds)` chip filter on the TE side is removed. The cohort produced by [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) (with `requireActiveIsa: true` and the `isaIds` chip filter applied through `buildFromClause`) is the **single** active-ISA + chip gate for the funnel. Stage 2 still requires `te.transferred_to_agent_id IS NOT NULL`; stage 3 still requires `te.status = 'resolved'` (and the optional `qa_status='approved'` gate); stage 4 still joins `calls` to the accepted TE id. Mirrors the 2026-04-30 receiving-agent leaderboard cohort fix (`buildCteFragment`), but on the TE-side join.
**Reason:** `te.isa_user_id` is the **literal** assignee at `openTransferEvent` time (`processPersonTagsChange` writes `creditIsaUserIdForTag(...)`). In production it routinely points at FUB's post-transfer receiving agent (auto-upserted as `active = 0` by `Db.upsertIsaFromPerson`), a sync placeholder, or a since-deactivated ISA. The cohort, by contrast, uses read-time `buildCteFragment` re-attribution to the active-ISA caller from `calls.raw_json.userId`. The old TE join therefore dropped legitimate transfers (cohort admits person → TE row's recorded ISA fails the active join → person disappears from stages 2–4). Symptom in production: **stage 1 high, stages 2–4 = 0**. The chip filter on TE was a parallel mismatch — chips select cohort persons by **re-attributed** ISA, but `te.isa_user_id IN (chips)` filtered by the at-write-time ISA, dropping rows when those differed. Diagnostic surface (`/api/admin/quality-funnel-diagnostics`) already breaks the loss into `persons_without_anchor_transfer` vs `anchor_monitoring_or_stale_no_agent`.
**Rejected alternatives:** Retain the `te.isa_user_id` active-ISA join and add receiving-agent-style fallback resolution tiers (`confirmed → snapshot → inferred`) on the funnel — would mask the bug without fixing the data path, and "Receiving agent assigned" stage 2 should mean an actual `transferred_to_agent_id`, not an inferred snapshot/lead-assignee fallback. Update `te.isa_user_id` retroactively to the re-attributed value — would require a write-side migration and a parallel cohort/TE consistency invariant we don't otherwise need (cohort re-attribution is a read-time concern). Keep the strict join and warn operators in the UI — already covered by the validation-panel caveat; doesn't actually surface the missing counts. Bypass the cohort gate and admit any TE row with a resolved agent id — would re-introduce non-ISA noise the 2026-04-27 active-roster fix removed.
**Do not suggest:** Re-adding `INNER JOIN isas src ON src.fub_user_id = te.isa_user_id AND src.active = 1` to `loadTransferEventsByPerson`; re-adding `te.isa_user_id IN (filterIsaIds)` chip filtering on the TE side of the funnel; introducing a separate `transfer_events.isa_user_id` re-attribution writer without an explicit ADR; relaxing the **cohort**'s `requireActiveIsa: true` (the cohort is now the only active-ISA gate for the whole funnel).

**Stages 5–12 roadmap (deferred build, do not implement without an explicit BUILD ask):** FUB exposes the data we'd need for stages 5–11 via webhooks documented in the [Webhooks Guide](https://docs.followupboss.com/reference/webhooks-guide) and REST resources already wrapped in the Python SDK ([`follow_up_boss/appointments.py`](follow_up_boss/appointments.py), [`follow_up_boss/appointment_outcomes.py`](follow_up_boss/appointment_outcomes.py), [`follow_up_boss/deals.py`](follow_up_boss/deals.py), [`follow_up_boss/pipelines.py`](follow_up_boss/pipelines.py), [`follow_up_boss/stages.py`](follow_up_boss/stages.py)):
- **Stage 5 Appointment set** + **Stage 6 Appointment held** ← `appointmentsCreated` / `appointmentsUpdated` (caveat: only fires for FUB-native appointments, not Google/Office calendar syncs); outcome on `appointmentOutcomeId`.
- **Stage 7 Opportunity created**, **8 In contract**, **10 Closed deal**, **11 Gross commission** ← `dealsCreated` / `dealsUpdated`; pipeline-stage transitions via `pipelineStageId`; commission via `commissionValue`.
- **Stage 9 Inspection complete** is **not** a first-class FUB signal — only available via a custom deal stage / custom field for teams that model it in their pipeline. Mark explicitly as configuration-dependent in any future BUILD plan.
- **Stage 12 Reactivated lead** ← `peopleStageUpdated` (lifecycle stage change).
Until that build ships, stages 5–12 stay at `status='pending'` in `quality_stages` with the migration-0010 hint copy ("not tracked yet — future FUB ingestion") and render as ghosted "Not tracked yet" rows in the funnel — never as 0%.

---

### 2026-04-30: Scheduled daily TE backfill cron (D1-only; gated vars)
**Decided:** Cloudflare **`scheduled`** runs [`runScheduledTeBackfill`](apps/api/src/cron/backfillTransferEventsScheduled.ts) only when `event.cron === CRON_TE_BACKFILL_DAILY` (`0 12 * * *` UTC), alongside the existing minute **`sweepMonitoring`** cron. The job calls [`backfillTransferEventsFromTagLog`](apps/api/src/services/backfill-transfer-events-from-log.ts) with a rolling `[now - TE_BACKFILL_WINDOW_DAYS, now)`, **`restrictToActiveIsaRoster: true`**, **`maxInserts`** from **`TE_BACKFILL_MAX_INSERTS_PER_RUN`**, and **no `isaIds`**. **`TE_BACKFILL_SCHEDULED_ENABLED`** must be `"true"`; default in [`wrangler.toml`](apps/api/wrangler.toml) is **`false`**. Skips when **`ENVIRONMENT=development`**. JSON **one-line `console.log`** per execution (`job: te_backfill_scheduled`). Does **not** use the HTTP admin backfill throttle and does **not** call FUB.
**Reason:** Automate QA-table parity with bounded D1 work; avoid coupling to `sweepMonitoring` (FUB-heavy) or the per-minute tick.
**Rejected alternatives:** Running backfill on `* * * * *` (unnecessary load); enabling by default before operator sign-off.
**Do not suggest:** Enabling without `wrangler tail` verification; unbounded inserts in one run.

### 2026-04-30: Materialize missing `transfer_events` from `tag_event_log` for QA parity
**Decided:** [`backfillTransferEventsFromTagLog`](apps/api/src/services/backfill-transfer-events-from-log.ts) lists first-in-range `ISA_TRANSFER_SUCCESSFUL` cohort rows that match [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) `taggedWithoutTransferEvent` semantics (same CTE + window + optional `isaIds`; default **`restrictToActiveIsaRoster: true`**), then **`INSERT`s** `transfer_events` with `status='stale'`, `monitor_until = first_at`, minimal `lead_snapshot_json` (`source: backfill_tag_event_log`). Exposed as **`POST /api/admin/backfill-transfer-events-from-log`** ([`admin.ts`](apps/api/src/routes/admin.ts)): JSON **`{ "apply": true }`** mutates; missing/`apply:false` = dry-run counts only; **`429`** when repeating applies inside the same throttle window as reconcile-tags (2 min per isolate). SPA (historical): an ISA Dashboard “Transfer detail” backfill button existed; **removed 2026-05-14** from [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) — operators use the admin HTTP route, scheduled cron, or direct API clients; [`api.backfillTransferEventsFromLog`](apps/web/src/lib/api.ts) remains. Test harness: [`test/support/reconcile-transfers-mock-env.ts`](apps/api/test/support/reconcile-transfers-mock-env.ts) exports **`makeEnv`**; D1 **`batch()`** mock runs **`all()`** so batched SELECTs return `results` (fixes reconcile/backfill Vitest).
**Reason:** KPI successful reads append-only `tag_event_log`; QA reads `transfer_events` opened mainly from live `peopleTagsCreated`. Historical reconcile/backfill fills the log without opening TE rows — managers need an explicit, idempotent path to align the QA table without pretending webhook timing invented rows.
**Rejected alternatives:** Synthetic API-only rows without TE primary keys (PATCH QA impossible); unconditional cron inserting TE for every historical tag (rate / semantics risk; deferred with reconcile cron rationale).
**Do not suggest:** Removing `tag_event_log` as KPI source; auto-running apply-mode backfill without operator intent.

### 2026-04-30: Hourly heatmap metric dropdown = per-KPI + `all` + legacy `touches`
**Decided:** The `/api/stats/hourly-heatmap` `metric=` param and the Hourly heatmap dropdown in [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) accept 9 values mapped 1:1 to `IsaTag` sets via **`METRIC_TO_TAGS`** in [`packages/shared/src/heatmap-metrics.ts`](packages/shared/src/heatmap-metrics.ts) (re-exported from the Worker [`heatmap.ts`](apps/api/src/services/heatmap.ts) for callers that already imported it there): seven **per-KPI** values (`successful`, `attempted_unavailable`, `unsuccessful`, `working`, `recycled`, `viewed`, `handoff` — each = one tag, slugs mirror [`KpiTooltipKey`](packages/shared/src/kpi-manager-tooltips.ts)), one **`all`** aggregate over every entry in `ISA_TAGS`, and the **legacy `touches`** aggregate over the 4 workflow tags (`ISA_HEATMAP_TOUCH_TAGS`). The SPA `<select>` structure (`HEATMAP_METRIC_SELECT_STRUCTURE`) is derived from the same KPI tooltip metadata so labels cannot drift from the strip. Route parsing uses `parseHeatmapMetric` (`Object.hasOwn` on `METRIC_TO_TAGS`; unknown/missing → `successful`). Shared [`HeatmapMetric`](packages/shared/src/types.ts) is the single source of truth for the union.
**Reason:** The prior binary `successful | touches` dropdown only exposed 1 KPI individually and lumped 4 workflow tags as a single aggregate; operators could not isolate `attempted_unavailable`, `unsuccessful`, `working`, `recycled`, `viewed`, or `handoff` hour-of-day patterns, and there was no way to see all seven KPIs stacked. Reusing `KpiTooltipKey` slugs keeps the heatmap and KPI strip vocabulary identical; keeping `touches` preserves existing bookmarked URLs.
**Rejected alternatives:** Multi-select metric chips (deferred — adds per-cell series stacking complexity and conflicts with the single `count` contract in [`HeatmapCell`](packages/shared/src/types.ts)); renaming `touches` to `workflow_touches` now (silently breaks linked URLs; no operational benefit); dropping `touches` in favor of `all` (those are different cohorts — `all` includes transfer outcomes, `touches` does not).
**Do not suggest:** Adding new `metric=` values without adding an entry to `METRIC_TO_TAGS`; changing the Worker fallback from `successful`; rendering the dropdown without the `<optgroup>` grouping that mirrors `KPI_TOOLTIP_GROUPS`.

---

### 2026-04-30: Receiving-agent leaderboard + reconciliation cohort = `buildCteFragment` for `ISA_TRANSFER_SUCCESSFUL`
**Decided:** [`computeReceivingAgentLeaderboard`](apps/api/src/services/receiving-agent-leaderboard.ts) loads its cohort with [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) (`tag: ISA_TRANSFER_SUCCESSFUL`, `joinIsaRoster: true`, `requireActiveIsa: true`, optional `isaIds`) instead of a hand-rolled `MIN(occurred_at)` CTE on raw `tag_event_log.isa_user_id`. [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) prefixes the same [`buildCteFragment`](apps/api/src/services/tag-events-log.ts) outcome re-attribution before `filtered_first`, with batched binds extended by the successful-tag placeholder (`ISA_TRANSFER_SUCCESSFUL`).
**Reason:** Raw log assignees often reflect FUB’s post-transfer user while KPI tiles use read-time re-attribution (`calls` → active ISA); joining raw ids to `isas.active = 1` dropped the whole cohort so the Receiving agents leaderboard showed empty despite nonzero **Transfer Successful**. TE attribution keys `(fub_person_id, isa_user_id)` must match the credited ISA.
**Rejected alternatives:** SPA-only messaging; dropping `requireActiveIsa` on the cohort without fixing credit (would not restore TE join alignment).
**Do not suggest:** Duplicating another raw first-occurrence CTE for successful-tag ISA totals alongside `buildCteFragment`.

### 2026-04-27: Real-ISA validity for KPI / chart / leaderboard / heatmap / funnel = `isas.active = 1` (supersedes 2026-04-28 roster-only contract)
**Decided:** First-occurrence and `transfer_events` queries that join `isas` for ISA attribution now require **`isas.active = 1`** in addition to the INNER JOIN. The shared first-occurrence helper [`buildFromClause`](apps/api/src/services/tag-events-log.ts) gains a `requireActiveIsa?: boolean` option (`joinIsaRoster && requireActiveIsa` appends `AND i.active = 1` to the WHERE clause); KPI / chart / leaderboard / heatmap / funnel callers — `computeSummaryCounts`, `computeIsaLeaderboardCounts`, `computeIsaPace`, `computeHourlyHeatmap`, `computeQualityFunnel`, `computeIsaOutcomes`, `countHandoffWithTransferEventConflicts` — pass `requireActiveIsa: true`. [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) renames its option to **`restrictToActiveIsaRoster`** (default true) and emits `AND i.active = 1` / `AND src.active = 1` on its tag-side JOIN, transfer-side JOIN, and EXISTS subquery. Source-side `INNER JOIN isas src ON src.fub_user_id = te.isa_user_id` clauses in [`agent-pace.ts`](apps/api/src/services/agent-pace.ts), [`receiving-agent-leaderboard.ts`](apps/api/src/services/receiving-agent-leaderboard.ts), and [`qa-summary.ts`](apps/api/src/services/qa-summary.ts) gain `AND src.active = 1` / `AND i.active = 1` so the agent leaderboard's source-side ISA scope matches. The ISA leaderboard route in [`apps/api/src/routes/stats.ts`](apps/api/src/routes/stats.ts) **zero-fills** the curated active roster (or `active-roster ∩ isaIds` when chips are selected): every `isas.active = 1` row renders as a leaderboard row even with no first-occurrence activity, with all numeric columns at zero, `pct_of_target = 0`, `trend_slope = null`, `trend_direction = null`, and `sparkline = []`. `computeIsaPace`'s force-include pass extends to seed all active-roster ISAs (intersected with `filterIsaIds` when supplied) so the chart legend matches the leaderboard rows exactly. The empty-state copy in [`apps/web/src/components/Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx) now points at **Manage ISAs** ("toggle Active on the ISAs you want to see here"). New / refreshed Vitest cases pin the contract: SQL-shape assertions on `i.active = 1` in `tag-event-log.test.ts`, a new `leaderboard-zero-fill.test.ts` covering the active-roster zero-fill / inactive-exclusion / chip-intersection paths, and the "inactive ISA when present on roster" tests in `heatmap.test.ts`, `quality-funnel.test.ts`, `reconcile-transfers.test.ts`, and `agent-pace.test.ts` are flipped to assert the OPPOSITE (inactive rows are excluded). 223 / 223 vitest cases pass; `tsc --noEmit` and `vite build` clean.

**Reason:** `Db.upsertIsaFromPerson` (`apps/api/src/services/d1.ts`) is called from `peopleUpdated` for **every** `person.assignedUserId`, inserting `active = 0`. After tag re-applies on a re-assigned lead, [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts) stamps `tag_event_log.isa_user_id` with `person.assignedUserId` (now an agent / sync user / placeholder), and the 2026-04-28 "roster, not active" join contract surfaced those rows as ISAs in tiles, pace, leaderboard, funnel, QA summary, agent pace, and reconciliation — exactly the corruption the ISA leaderboard validity audit was reporting (receiving agents and "Zillow Sync"-style buckets ranked alongside real ISAs). The curated `Manage ISAs` `active = 1` flag is the only human-maintained "is this row really an ISA?" signal in the system; gating KPI/chart/leaderboard joins on it closes the contamination at the data layer in one place. Zero-filling the leaderboard preserves the chosen UX ("All valid ISAs … empty rows render with 0/—") so a fresh range with no chip selection still renders the curated roster instead of an empty pane.

**Rejected alternatives:** Adding a separate `isas.is_isa` column (would force a roster migration with no operational benefit over reusing `active`); leaving the join as roster-only and filtering `isa_name` strings on the client (string heuristics are fragile against new agent / sync-bucket names and bypass the data-layer fix the audit asked for); keeping zero-fill on the frontend (would diverge from `computeIsaPace`'s chart legend and re-introduce the chart/leaderboard reconciliation gap); auto-flipping `isas.active = 1` on every `peopleUpdated` upsert (would re-clutter the chip picker and silently re-introduce contamination); deferring the change behind a feature flag (the corruption is visible to operators today and the rollback is one option flip).

**Operational follow-up:** Open **Manage ISAs** once after deploy and confirm `active = 1` on each real ISA. Auto-upserts (receiving agents, sync placeholders) stay `active = 0` and disappear from the dashboard automatically.

**Do not suggest:** Removing `requireActiveIsa: true` from any KPI / chart / leaderboard / heatmap / funnel caller; reading from `tag_events.occurred_at` (state) for date-range KPIs; bypassing `loadActiveLeaderboardRoster` to "just use the count rows" (the zero-fill is the chosen UX and the contract pinned by `leaderboard-zero-fill.test.ts`); auto-promoting `peopleUpdated.assignedUserId` upserts to `active = 1` on the webhook path; rolling back the `restrictToIsaRoster` → `restrictToActiveIsaRoster` rename without a new product decision; reintroducing the prior 2026-04-28 "roster, not active" contract.

---

### 2026-04-29: Quality funnel — cohort anchor uses nearest transfer_events within 7 days of tag first_at
**Decided:** Verified stages 2–4 in [`computeQualityFunnel`](apps/api/src/services/quality-funnel.ts) attach to the cohort row from stage 1 (`tag_event_log` first-occurrence `ISA_TRANSFER_SUCCESSFUL` in range) by selecting the [`transfer_events`](apps/api/migrations/0001_init.sql) row whose `transferred_at` is **closest** to that cohort `first_at`, requiring **|Δt| ≤ 7 days** and preferring an **exact** `transferred_at === first_at` match (`pickAnchoredTransferEvent`, `FUNNEL_TE_ANCHOR_MAX_MS`). Replace the prior join that required **the same local calendar day** for `first_at` and `transferred_at`, which dropped valid pairs when timestamps straddled midnight or when historical `MIN(occurred_at)` skewed from the live `openTransferEvent` time. Stage 2 label/catalog copy clarifies **“Receiving agent assigned”** (receiving agent recorded after resolution). Pending stages 5–12 use migration [`0010_quality_funnel_stage_copy.sql`](apps/api/migrations/0010_quality_funnel_stage_copy.sql) hints/sources emphasizing **not tracked yet**, not failed sync. Debug: **`GET /api/admin/quality-funnel-diagnostics`** (same `from`/`to`/`isaIds` as stats).
**Reason:** The calendar-day bridge explained production symptoms (e.g. nonzero stage 1 with zeros on 2–4) without any FUB CRM ingestion involvement; anchoring by bounded time distance matches how [`openTransferEvent`](apps/api/src/webhooks/handlers.ts) sets `transferred_at` from the tag webhook while tolerating backfill vs live skew within the window.
**Rejected alternatives:** Requiring `transfer_events.transferred_at` ∈ `[from,to)` independently of stage 1 (breaks cohort semantics); an unlimited nearest-neighbor without a bound (ambiguous on multi-transfer histories).
**Do not suggest:** Reverting to `(person_id, APP_TZ calendar day)` equality for funnel attribution without a new ADR.

### 2026-04-27: ISA workflow credit uses prior lead assignee when a tag is newly added (`peopleTagsCreated`)
**Decided:** When persisting `tag_events`, `tag_event_log`, and `transfer_events` from [`processPersonTagsChange`](apps/api/src/webhooks/handlers.ts), resolve `isa_user_id` with [`creditIsaUserIdForTag`](apps/api/src/lib/isa-attribution.ts): for tags in **`addedIsaTags`** (from [`diffNewIsaTags`](apps/api/src/lib/tag-diff.ts)), use **`previousAssignedUserId`** from [`Db.upsertLeadFromPerson`](apps/api/src/services/d1.ts) (the row’s `last_seen_assigned_user_id` **before** this webhook overwrote it), falling back to **`person.assignedUserId`**. For snapshot-only log rows (ISA tags present but not newly added in this delivery), keep **`person.assignedUserId`**.
**Reason:** FUB’s current assignee on `GET /people/{id}` often reflects a **post-transfer reassignment** to the receiving agent while ISA production KPIs must credit the **ISA who owned the lead when the tag applied**. Reading `last_seen_assigned_user_id` before overwrite preserves that assignee for newly added tags.
**Rejected alternatives:** Continuing to credit only `assignedUserId` (misattributes pace/leaderboard to recipients); inferring ISA from FUB tag actor fields without API support (docs do not expose tag-applier on `peopleTagsCreated`).
**Do not suggest:** Reverting to assignee-only credit for `addedIsaTags` without a new product decision. Historical rows written before this rule may still show old attribution until an optional re-attribute pass is run—see **Historical backfill deferred** below.

**Historical backfill deferred:** Recomputing `isa_user_id` on existing `tag_event_log` / `tag_events` from stored webhook JSON is **not** automated here. Run a dedicated script only if historical ISA pace charts must align with the new rule.

### 2026-04-28: KPI / chart / reconciliation scope = ISA roster in `isas`, not `isas.active`
**SUPERSEDED on 2026-04-27 by ["Real-ISA validity for KPI / chart / leaderboard / heatmap / funnel = `isas.active = 1`"](#2026-04-27-real-isa-validity-for-kpi--chart--leaderboard--heatmap--funnel--isasactive--1-supersedes-2026-04-28-roster-only-contract).** The roster-only join was removing the `active = 1` gate to stop dropping legitimate inactive-ISA tagged transfers, but the underlying contamination (auto-upserts of `peopleUpdated.assignedUserId` admitting receiving agents and sync placeholders into `isas`) made the looser join surface non-ISAs in tiles / chart / leaderboard / funnel / QA summary / agent pace / reconciliation. The new contract restores `active = 1` and treats the curated `Manage ISAs` flag as the validity gate; "inactive ISA real assignees" are now expected to be brought back via Manage ISAs rather than admitted by default. Original entry kept below for context.

**Decided:** First-occurrence and `transfer_events` queries that INNER JOIN `isas` for attribution use **`INNER JOIN isas … ON … fub_user_id`** **without** `AND … active = 1`. [apps/api/src/services/tag-events-log.ts](apps/api/src/services/tag-events-log.ts) exposes **`joinIsaRoster`** (replaces `joinActiveIsas`). [apps/api/src/services/reconcile-transfers.ts](apps/api/src/services/reconcile-transfers.ts) uses **`restrictToIsaRoster`** (replaces `activeIsasOnly`; default true). **`isas.active`** continues to mean **Manage ISAs / chip-picker visibility** ([apps/api/src/routes/isas.ts](apps/api/src/routes/isas.ts)); KPI totals include inactive roster rows when webhook attribution matches that user id.
**Reason:** [apps/api/src/services/d1.ts](apps/api/src/services/d1.ts) upserts assignees with `active = 0`; the previous `active = 1` join dropped real tagged transfers from tiles, pace, leaderboard, funnel, QA summary, agent pace, and reconciliation while transfer detail queries could still show `transfer_events`.
**Rejected alternatives:** Removing the INNER JOIN (would count orphan `isa_user_id` values not in `isas`); flipping every new ISA to `active = 1` on webhook (would clutter the chip picker).
**Do not suggest:** Reintroducing `i.active = 1` on KPI-path joins without a new explicit product decision.

### 2026-04-27: Canonical ISA tag strings, `ISA-HANDOFF`, and FUB query aliases
**Decided:** Hyphenated FUB workflow / completion tags use **ALL-CAPS** after the `ISA-` prefix: `ISA-VIEWED`, `ISA-WORKING`, `ISA-RECYCLE`, `ISA-HANDOFF` (and legacy `TRANSFERRED TO AGENT` → `ISA-HANDOFF` via `normalizeIsaTag` in [packages/shared/src/tags.ts](packages/shared/src/tags.ts)). Live transfer outcome tags remain `ISA_TRANSFER_*` with underscores. Ingestion normalizes to these strings before D1; `TAG_QUERY_ALIASES` unions FUB `GET /people?tags=...` for legacy spellings during reconcile. API consumers use `TAG_API_SLUGS` (e.g. `isa_handoff`) in JSON where a stable key is required. `ISA-HANDOFF` is included in touch-style metrics (e.g. heatmap “touches”); **pace** and **“successful” live transfer** rates stay on `ISA_TRANSFER_SUCCESSFUL` only, so handoffs are not double-counted as live-transfer pace. Migration `0009` rewrites `tag_events` / `tag_event_log`; lead `tag_state_json` may be migrated with `apps/api/scripts/migrate-isa-tag-json.mjs` where needed. Ghost lead repair after tag deletes normalizes stored JSON tag strings when matching removed canonical tags.
**Reason:** One spelling in D1 plus alias-tolerant FUB queries avoids false webhook diffs and makes KPI/leaderboard SQL predictable; the handoff tag represents a product completion path distinct from live `ISA_TRANSFER_*` outcomes.
**Rejected alternatives:** A second D1 column per “logical” tag; silently deleting D1 rows when a lead had both `ISA-HANDOFF` and a transfer tag (integrity is audit-only in validation, not hard-deleted in-app).
**Do not suggest:** Treating `ISA-HANDOFF` as part of the live-transfer **pace** series; or dropping `TAG_QUERY_ALIASES` while orgs may still have legacy FUB label text.

### 2026-04-27: SPA catch blocks use `getErrorMessage(unknown)` only
**Decided:** Every `apps/web` `catch` / `.catch` path that surfaces a string to the user (or to `setError`, context error state, or thrown re-wraps) must extract the message with `getErrorMessage(err)` from [apps/web/src/lib/errors.ts](apps/web/src/lib/errors.ts) — not `(err as Error).message` or ad-hoc casts.
**Reason:** Rejections may be strings, `Error` instances, or other values; the cast is both incorrect at type level and can yield empty or misleading UI text. One helper centralizes the behavior (`instanceof Error`, `typeof err === "string"`, `JSON.stringify` / `String` fallbacks) and matches the audit’s `api.ts` JSON error-body work.
**Rejected alternatives:** Per-component `String(err)` only (loses `Error.message` for real errors); leaving a mix of cast and helper (inconsistent operator experience).
**Do not suggest:** Reintroducing `(err as Error).message` in new or existing dashboard code without a concrete exception type guarantee.

### 2026-04-27: Dashboard transfer metrics enforce one filter contract end-to-end (`tag_event_log` + optional `isaIds`)
**Decided:** Treat first-occurrence `tag_event_log` as the canonical ISA-side date-range source in production and enforce one filter contract for all related APIs: optional `isaIds` narrows scope consistently across routes. Concretely: `reconcileTransfers(...)` filters both ISA-generated and agent-received sides with the same roster + optional `isaIds` rules (see 2026-04-28 roster decision); `/api/stats/reconciliation` and `/api/stats/quality-funnel` accept `isaIds`/`isaId`; `computeAgentPace` and `computeAgentAcceptanceRates` accept optional `isaIds`; and `/api/admin/validation` threads `isaIds` into its reconciliation snapshot. On the SPA side, reconciliation/funnel/validation calls forward the selected ISA chips. The first-occurrence bootstrap is live.
**Reason:** The audit found scope drift where visible ISA filters did not consistently apply across funnel/reconciliation/agent acceptance paths, which caused KPI/chart mismatches for the same date range. A single contract ("roster-backed denominators, optional explicit subset via chips") removes hidden denominator differences and makes reconciliation interpretable.
**Rejected alternatives:** Leaving reconciliation unfiltered while filtering leaderboard rows (creates confusing net mismatch deltas); treating `qaApprovedRequiredForFunnel` as a display-only flag without affecting stage counts (misleading acceptance/qualifying stages); keeping the backfill script dependent on an `ON CONFLICT` unique index that may not exist in all environments.
**Do not suggest:** Reintroducing route/component-specific ISA-filter behavior for reconciliation/funnel/validation; counting unresolved or non-QA-approved rows as accepted when `qaApprovedRequiredForFunnel=true`; or switching date-range KPI logic back to `tag_events.occurred_at`.

---

### 2026-04-26: Harden auth PBKDF2 record construction and settings scalar decoding
**Decided:** Keep the existing auth timing-mitigation behavior but make PBKDF2 record assembly explicit in `apps/api/src/lib/cookieAuth.ts` via a shared formatter (`formatPbkdf2Record`) used by both `hashPassword(...)` and the failed-login dummy hash constant. For settings decoding, `apps/api/src/services/settings.ts` now accepts legacy string-encoded scalars (`"75"`, `"true"`, `"false"`, `"1"`, `"0"`) while still defaulting invalid rows. Migration seed `apps/api/migrations/0006_settings.sql` now writes explicit JSON literals for scalar defaults (`json('60')`, `json('false')`).
**Reason:** The reported bug claims did not reproduce exactly, but they exposed brittle-looking code paths: template-literal readability in a security-sensitive branch and ambiguous scalar JSON typing in migration seeds. This hardening keeps behavior stable while reducing future regression risk and supporting legacy/manual rows.
**Rejected alternatives:** Leaving template-literal record assembly untouched and relying on runtime behavior only (harder to audit in a security-sensitive branch); strict-rejecting all string scalar rows in settings decode (would break compatibility with existing/manual data that can be safely coerced).
**Do not suggest:** Reintroducing `json_quote(...)` for scalar defaults in this migration; or bypassing the dummy-PBKDF2 path in `loginHandler` for unknown users (it is still required for timing-attack resistance).

---

### 2026-04-26: Transfer-detail CSV export uses a dedicated attachment endpoint (one row per transfer)
**Decided:** Implement export as `GET /api/stats/transfer-events/export.csv` in [apps/api/src/routes/stats.ts](apps/api/src/routes/stats.ts), reusing shared transfer-detail filtering and hydration (`from`, `to`, optional `status`, `isaIds`/`isaId`) while keeping existing `GET /api/stats/transfer-events` JSON semantics unchanged (`LIMIT 200`). CSV contract is one row per transfer with explicit transfer/lead/QA columns, `call_count`, and a single escaped `calls` rollup field (chronological call summaries). Response is returned as `text/csv` with `Content-Disposition: attachment; filename=...`. UI entrypoint is an `Export CSV` button in the dashboard Transfer detail section with a custom date-range modal; it applies currently selected ISA chips.
**Reason:** Product request required immediate, one-click downloads for a custom export window. Reusing in-memory table rows would silently truncate exports at the table limit and tie export scope to what is already loaded in React. A dedicated endpoint keeps table performance/stability intact, supports custom ranges cleanly, and produces a durable CSV contract for external analysis.
**Rejected alternatives:** Client-only CSV generation from `details` state (bounded by table fetch shape and `LIMIT 200`); overloading `/transfer-events` to return either JSON or CSV based on a flag/content-negotiation (higher regression risk on a hot dashboard path); one-row-per-call export format (explicitly rejected for this request).
**Do not suggest:** Removing `LIMIT 200` from `GET /api/stats/transfer-events` to satisfy export use-cases; introducing unescaped CSV concatenation for call summaries; coupling export scope to the visible dashboard table range only (the export modal owns range selection by design).

---

### 2026-04-27: In-Worker "Reconcile with FUB" also appends `tag_event_log` and repairs ghost lead baselines
**Decided:** The synchronous `reconcileTagEvents` service (`POST /api/admin/reconcile-tags`) is the single operator lever for "match D1 to FUB for ISA tag membership." After migration 0008, that lever must not leave the append-only `tag_event_log` behind, or date-range KPIs (first-occurrence CTE) would still miss rows while `tag_events` looked correct. The worker now: (1) snapshots `tag_event_log` pairs and `tag_events.occurred_at` alongside the existing D1 state; (2) inserts `tag_event_log` with `source = 'backfill_tag_events'` and `event_id = NULL` when FUB still shows the tag but the log has no row for that `(tag, fub_person_id)` — including the case where `tag_events` pre-dated 0008, using the state row's `occurred_at` for the log timestamp; (3) de-dupes in memory by `(tag, fub_person_id)` before insert (the partial `uq_tel_event_id` only covers non-NULL `event_id`); (4) after ghost deletes, runs a dedicated pass that either sets `leads.tag_state_json` to the current FUB `person.tags` (lead still in paginate union) or removes only the ghosted tag strings (lead in no list). **Does not** open `transfer_events` / monitoring for backfilled `ISA_TRANSFER_SUCCESSFUL` — that remains webhook-time only to avoid false monitors. `backfill-tag-event-log.mjs` step 1 (replay `webhook_log`) is unchanged and not inlined into the worker.
**Reason:** Operators read one button; the audit identified split-brain between state table and KPI table. Reusing `tag_events.occurred_at` for the legacy log gap avoids double-counting "today" in `MIN(occurred_at) GROUP BY` with a new proxy timestamp. Ghost lead repair closes the edge case where `applyLeadUpserts` never ran (person not in any tag result) and `tag_state_json` still listed removed ISA tags.
**Rejected alternatives:** Telling users to run `backfill-tag-event-log.mjs` after every manual reconcile (operational burden; the worker can cover step-2-shaped gaps); reusing `Db.appendTagEventLog` without a pre-check (NULL `event_id` duplicates are possible in SQLite; the in-memory set matches the script's step-2 pre-load); always overwriting `leads.tag_state_json` on reconcile (breaks the live `peopleTagsCreated` / `peopleUpdated` race contract — repair is scoped to ghost-affected person ids only).
**Do not suggest:** Calling `openTransferEvent` from reconcile for every historical `ISA_TRANSFER_SUCCESSFUL` (would flood monitoring and distort QA); or dropping the ghost lead repair pass in favor of "webhooks will fix it" (fails for leads that never get another `peopleUpdated`).

### 2026-04-27: Remove non-functional dashboard "Metric tag" control
**Decided:** Drop the `Metric tag` `<select>` and `RangeState.tag` from the SPA range controls, and remove the unused `api.transfers` helper from `apps/web/src/lib/api.ts`. Do **not** wire `range.tag` into pace/summary/leaderboard — those surfaces intentionally follow the 2026-04-26 canonical-definition decision (`ISA_TRANSFER_SUCCESSFUL` for ISA-side success metrics; heatmap already has its own `metric` toggle for successful vs touches).
**Reason:** The control updated React state only; no `useEffect` dependency or API call consumed it, so it misled operators. Backend `GET /api/stats/transfers?tag=...` remains available for scripts or a future chart; route-level tests in `apps/api/test/stats-transfers.test.ts` document and lock `tag` echo + invalid-tag fallback + `isaId` filtering.
**Rejected alternatives:** Wiring the dropdown into all KPI fetches (would contradict the single canonical ISA success definition and duplicate what `/transfers` already does for arbitrary tag buckets); leaving the dead UI "for later" (continues to imply a broken product).
**Do not suggest:** Re-adding a global dashboard tag filter without an explicit product decision that revisits `memory-bank/decisions.md` "ISA Dashboard audit — canonical successful live transfer definition".

### 2026-04-27: Full-audit follow-up (settings sanitize, reconcile throttle, SPA error UX)
**Decided:** (1) `loadSettings` applies `sanitizeThresholds` / `sanitizeRollingWindows` after merging D1 JSON so malformed or mis-ordered numbers cannot reach chart math (warn + fall back to defaults for the whole `thresholds` row if ordering invariants break). (2) `POST /api/admin/reconcile-tags` enforces a best-effort 2-minute minimum interval per Worker isolate (HTTP 429 + `retryAfterSeconds`) to prevent accidental FUB/D1 loops. (3) Web `fetch` helpers read JSON `error` / `message` on non-2xx responses; several panels clear stale state on refetch. (4) `colorForIsa` lives in `paceChartColors.ts` so the main bundle does not statically import `TransferPaceChart` + Recharts.
**Reason:** Close audit findings without changing product semantics; keep operator safety and bundle split aligned with the existing same-origin + cookie-auth design.
**Rejected alternatives:** D1-backed global reconcile mutex (heavier); silently coercing invalid threshold numbers without logging.
**Do not suggest:** Removing the reconcile throttle without replacing it with another abuse guard; re-inlining `colorForIsa` into `TransferPaceChart` only (would re-merge chunks).

### 2026-04-25: Project codename Hephaestus
**Decided:** This repository is identified everywhere as **Hephaestus** (docs, rules, memory-bank, package metadata description).
**Reason:** Single internal name for the project while keeping the PyPI distribution name `follow-up-boss` unchanged.
**Rejected alternatives:** Renaming the PyPI package to match the codename (would break installs and imports).
**Do not suggest:** Dropping the codename from new docs or referring to the repo only by the folder name when a human-facing label is appropriate.

---

### 2026-04-25: README and Cursor rules match Python client reality
**Decided:** README states clearly that **theperrygroup/follow-up-boss** is the canonical remote for *this* codebase (not a parallel “effort elsewhere”). `.cursorrules` and `memory-bank/techContext.md` describe the Python `follow_up_boss` / `tests` layout and stack, not Node/Express/Prisma.
**Reason:** Avoid misleading contributors and assistants about repo identity and technology.
**Rejected alternatives:** Leaving a Node-oriented `.cursorrules` “for future app work” (would contradict the actual repository contents).
**Do not suggest:** Reintroducing an Express/`src/` stack description for this repo without an explicit project scope change.

---

### 2026-04-25: Memory-bank canonical remote references corrected
**Decided:** Memory-bank files must use **theperrygroup/follow-up-boss** as the canonical GitHub remote; **Hephaestus** remains an internal codename only.
**Reason:** Contradictory remote names in internal docs cause contributor confusion and conflict with actual git configuration.
**Rejected alternatives:** Keeping a codename-based remote alias in memory-bank while using `theperrygroup/follow-up-boss` in README and package metadata.
**Do not suggest:** Treating the internal codename as a separate repository remote unless the repository is explicitly renamed.

---

### 2026-04-25: Personal private `origin` plus org `upstream`
**Decided:** This checkout uses **`origin` → johnbarry-tpg/follow-up-boss** (private, full history pushed) and **`upstream` → theperrygroup/follow-up-boss** for optional fetch/merge or cross-repo PRs. README and `pyproject.toml` continue to link **theperrygroup/follow-up-boss** unless a deliberate publication change is requested.
**Reason:** Satisfies a personal private GitHub home for day-to-day pushes while preserving a clear path to stay aligned with the organization repository.
**Rejected alternatives:** Replacing all README/pyproject URLs with the personal repo without an explicit product decision (would confuse PyPI users if the “official” repo stays under the org).
**Do not suggest:** Removing `upstream` or force-pushing to it from this workspace without explicit instruction.

---

### 2026-04-25: Polyglot monorepo for Python SDK + ISA Dashboard
**Decided:** The ISA Live Transfer Dashboard (TypeScript / Cloudflare Worker + Pages + D1) lives **inside** `johnbarry-tpg/follow-up-boss` under `apps/api`, `apps/web`, and `packages/shared`. Python SDK keeps the existing `follow_up_boss/` and `tests/` layout. Root manages the JS/TS workspace via npm workspaces and `tsconfig.base.json`. Python tooling is unaffected.
**Reason:** Single source of truth for everything that talks to FUB; the dashboard re-uses domain knowledge from the SDK and shares an issue tracker / PR review surface. A separate repo would have made it harder to evolve them in lockstep.
**Rejected alternatives:** Keeping the dashboard in a sibling repo (extra context-switching, duplicated env / docs); flattening the dashboard into the package (would pollute the PyPI distribution).
**Do not suggest:** Re-applying the Python `.cursorrules` to TypeScript files under `apps/`, or treating `apps/` and `packages/` as Python sources.

---

### 2026-04-25: FUB webhook signing follows FUB's official scheme
**Decided:** The Worker verifies inbound FUB webhooks with `HMAC-SHA256(key = X-System-Key, message = base64(rawBody))` and reads the `FUB-Signature` header — the exact algorithm documented at https://docs.followupboss.com/reference/webhooks-guide. The previously-planned `FOLLOW_UP_BOSS_WEBHOOK_SECRET` env var is deprecated and unused; it remains optional in the type only for backwards-compat.
**Reason:** FUB does not expose a per-subscription HMAC secret. Reusing the X-System-Key (which is already required for outbound calls) means signature verification "just works" for real deliveries, with no FUB-side configuration step.
**Rejected alternatives:** Continuing to ship a hand-rolled `FOLLOW_UP_BOSS_WEBHOOK_SECRET` (would have failed every real signature check); reading `X-FUB-Signature` (FUB sends `FUB-Signature`, no `X-` prefix); HMACing the raw body (FUB HMACs `base64(body)`).
**Do not suggest:** Reintroducing a separate webhook secret, signing the raw body without base64-encoding first, or relying on the legacy `X-FUB-Signature` header name.

---

### 2026-04-25: Cloudflare Access deferred for v1 dashboard
**Decided:** Ship v1 of the dashboard public on `*.workers.dev` / `*.pages.dev` with `accessGuard` self-disabling when `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are empty. Worker still runs with `ENVIRONMENT=production` so FUB webhook signature verification is enforced. A `console.warn` at boot makes the no-Access state obvious in `wrangler tail`.
**Reason:** Unblocks first real deploy and end-to-end verification without prerequisite Zero Trust setup. The Access middleware is in place, so the lockdown is a config flip — not a refactor.
**Rejected alternatives:** Holding the deploy until Access is configured (delays validation of the whole pipeline); dropping the Access middleware entirely (would have to be rebuilt later); also disabling signature verification (would let anyone spoof FUB webhooks).
**Do not suggest:** Removing the `accessGuard` or the boot warning, or letting `ENVIRONMENT=development` ship to production.

---

### 2026-04-25: Cross-zone Pages → Worker uses CORS, not `_redirects`
**Decided:** The Pages app calls the Worker directly via CORS, with `apps/web/.env.production` baking `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` and the Worker's CORS middleware allowing `*` while the public origin is intentionally permissive. `apps/web/public/_redirects` is preserved as a no-op for future use behind a custom domain.
**Reason:** Cloudflare Pages `_redirects` with status `200` only routes within the same zone; it cannot proxy `*.pages.dev → *.workers.dev`. Empirically confirmed during deploy: `/api/...` returned the SPA shell instead of JSON.
**Rejected alternatives:** Continuing to fight `_redirects` (impossible by design); putting Pages and Worker behind a Worker route on a custom domain (correct long-term answer; deferred until we own a domain to point at this).
**Do not suggest:** Re-enabling `credentials: "include"` while `Access-Control-Allow-Origin: *` is in use, or putting `_redirects` back as the cross-origin path.

---

### 2026-04-25: Separate operational status from human QA review status
**Decided:** Keep `transfer_events.status` strictly for monitoring lifecycle (`monitoring` / `resolved` / `stale`) and add a separate durable QA field (`qa_status` with `pending` / `approved` / `rejected`, plus `qa_status_at`) for human call-audit labeling and downstream reporting.
**Reason:** One column cannot safely represent both automation lifecycle state and human quality disposition without ambiguity, reporting errors, and brittle UI behavior.
**Rejected alternatives:** Reusing `transfer_events.status` for QA labels (breaks sweep logic and existing status filters); storing QA only in front-end state (not durable for audit/reporting).
**Do not suggest:** Overloading lifecycle `status` with QA outcomes or adding a manual save workflow for QA selection.

---

### 2026-04-26: Preserve `leads.tag_state_json` outside the `peopleTagsCreated` path
**Decided:** Split the lead upsert into two methods on `Db` (`apps/api/src/services/d1.ts`): `upsertLeadFromPerson(person)` is the only caller allowed to mutate `tag_state_json` and is used exclusively from `processPersonTagsChange` (the `peopleTagsCreated` handler); a new sibling `upsertLeadProfile(person)` refreshes phone / email / source / `last_seen_assigned_user_id` only and is used by the `peopleUpdated` handler (`maybeResolveTransfer` for both the monitoring and no-monitoring branches) and by the `sweepMonitoring` cron. New rows are still seeded with the literal `'[]'` empty tag list on insert; the conflict UPDATE clause for `upsertLeadProfile` does not list `tag_state_json` at all.
**Reason:** FUB does not guarantee delivery order between `peopleTagsCreated` and `peopleUpdated` (or between either and the next sweep tick). The previous single-method upsert overwrote `tag_state_json` with FUB's then-current tag list on every call, so any non-tag webhook (or sweep cycle) that landed before the matching `peopleTagsCreated` would push the diff baseline forward and cause `diffNewIsaTags` to return empty — silently dropping the `tag_events` insert and (for `ISA_TRANSFER_SUCCESSFUL`) the `transfer_events` monitoring start.
**Rejected alternatives:** Adding a boolean opts flag (e.g. `{ syncTagState }`) to the existing method (subtle conditional behavior; default would either keep the bug or quietly change the sole tag-aware caller); moving the diff into `peopleUpdated` as a fallback (adds dedupe complexity that D1 cannot do atomically without a carefully designed unique constraint on `tag_events` — see the separate decision on accepting that residual risk); writing `tag_state_json = COALESCE(...)` in the existing path (still fragile under cross-handler races).
**Do not suggest:** Reintroducing `tag_state_json = excluded.tag_state_json` in `upsertLeadProfile`'s conflict UPDATE; calling `upsertLeadFromPerson` from `peopleUpdated`, the cron sweep, or any other path that did not just observe a tag-creation event; collapsing the two methods back into one without an alternative cross-handler tag-state guard.

---

### 2026-04-26: No `peopleUpdated` tag-diff fallback (accepted residual risk)
**Decided:** Do not run `diffNewIsaTags` from the `peopleUpdated` webhook as a defensive fallback for the case where FUB might fail to emit `peopleTagsCreated` for an ISA tag. Continue to rely on `peopleTagsCreated` as the sole authoritative tag-event source.
**Reason:** All observed FUB traffic during smoke testing fired `peopleTagsCreated` reliably (579 entries in `webhook_log` during the audit window), and the bug fix above (preserving `tag_state_json` outside that path) is sufficient to keep the diff baseline stable across out-of-order deliveries. Adding a second tag-diff site would require dedupe protection on both `tag_events` and `transfer_events` to avoid duplicate inserts when both webhooks land with non-empty diffs, and D1 cannot do a transactional check-then-insert across statements; any safe implementation needs a deliberately designed compound unique index that accommodates legitimate re-tagging.
**Rejected alternatives:** Running `processPersonTagsChange` from `peopleUpdated` immediately (creates duplicate `tag_events` / `transfer_events` rows on simultaneous deliveries); adding a coarse `(fub_person_id, tag, day)` unique constraint without further design (would block legitimate same-day re-applies that the analytics depend on).
**Revisit when:** `webhook_log` shows `peopleUpdated` events for an ISA-tagged person without a matching `peopleTagsCreated` for the same tag in a sustained way, OR the FUB API contract changes to make `peopleTagsCreated` non-authoritative.
**Do not suggest:** Wiring `processPersonTagsChange` (or any tag-diff logic) into the `peopleUpdated` handler without first landing a vetted dedupe key.

---

### 2026-04-26: `eventId`-based dedupe is the canonical webhook-replay defense
**Decided:** Continue to rely solely on the existing `webhook_log (event, event_id)` partial-unique index (`uq_webhook_log_event_id`, defined in `0001_init.sql` and short-circuited at the top of each handler via `Db.logWebhook`) for FUB webhook replay protection. No additional dedupe layer (e.g. body hashing, time-bucketed compound keys) will be added.
**Reason:** Every FUB delivery observed against the live Worker has carried a non-null `eventId`, so the existing partial-unique index plus the early `Db.logWebhook` short-circuit already protect against the realistic replay path. Commit `567616d` additionally tightened the downstream traceability story by fixing `processPersonTagsChange` to record the real `body.eventId` in `tag_events.raw_json` (it had previously stored `occurredAt` under the `eventId` key), so the in-app trail and the dedupe key now agree.
**Rejected alternatives:** Hashing the full body as a fallback dedupe key for null-`eventId` deliveries (no observed traffic; adds storage and CPU cost); using a `(event, person_id, occurred_at)` tuple as a secondary key (false positives on legitimate re-applies, especially at coarse occurred_at resolution).
**Revisit when:** FUB starts delivering webhooks with a missing or empty `eventId`, OR `webhook_log` shows duplicate-row accidents that slip past the existing partial-unique index.
**Do not suggest:** Removing the `event_id`-based duplicate check at the top of `Db.logWebhook`, dropping `uq_webhook_log_event_id`, or adding a hand-rolled body-hash dedupe column without a concrete failure mode justifying it.

---

### 2026-04-26: Empty `webhook_log` rows for `callsCreated` is the expected baseline
**Decided:** Treat the absence of `callsCreated` rows in `webhook_log` as expected when no inbound calls have happened in the window. Verification of the `callsCreated` subscription's *health* must come from the FUB owner-API listing (`GET /v1/webhooks` keyed by event/url), not from row counts in our database.
**Reason:** During the audit, `webhook_log` had 0 `callsCreated` rows for the smoke window even though the subscription was live and correctly registered (verified via the owner API as id `252` pointing at `/webhooks/callsCreated` on the live Worker). Inferring "subscription is broken" from "0 rows" would be a category error: an inactive call queue produces zero deliveries by design.
**Rejected alternatives:** Adding a synthetic heartbeat call from the Worker to FUB to keep the row count non-zero (pollutes real call analytics); building a dashboard alert that fires on "no `callsCreated` in N hours" (high false-positive rate during quiet periods).
**Revisit when:** A real call is placed in FUB (e.g. via the dialer) and no matching `callsCreated` row appears in `webhook_log` within minutes — that *would* indicate a subscription or signature regression and should be investigated.
**Do not suggest:** Treating `SELECT COUNT(*) FROM webhook_log WHERE event = 'callsCreated'` as a liveness probe, or removing the `callsCreated` subscription because the count is zero.

---

### 2026-04-26: Pages custom domain `isa-web.theperry.group` is live; Cloudflare Access is declined (not deferred)
**Decided:** `https://isa-web.theperry.group` is attached as a Pages custom domain on the `fub-isa-web` project (alongside `fub-isa-web.pages.dev`, which remains live as a fallback) and is the **primary** dashboard URL going forward. Cloudflare Access / Zero Trust **will not be used** for this deployment — the previous "deferred for v1" stance is now formally declined. The Worker is **unchanged**: it stays at `https://fub-isa-api.tpg-cloudflare.workers.dev` with `[vars] CF_ACCESS_TEAM_DOMAIN = ""` / `CF_ACCESS_AUD = ""` and the `accessGuard` middleware retained in code as a future kill-switch (it short-circuits to `next()` when either var is empty). `apps/web/.env.production` keeps `VITE_API_BASE_URL=https://fub-isa-api.tpg-cloudflare.workers.dev` so the SPA on either Pages origin reaches the Worker via CORS; `PUBLIC_WEB_ORIGIN="*"` already allows the new origin without code changes.
**Reason:** End-user access via a branded hostname is the goal; the team accepts that `/api/*` is publicly reachable read API. `/webhooks/*` continues to be HMAC-verified (`HMAC-SHA256(X-System-Key, base64(rawBody))`, `FUB-Signature` header — see 2026-04-25 entry), so webhook spoofing is blocked even without Access. Keeping `accessGuard` and the boot-time `console.warn` means turning Access on later is a config flip, not a refactor. Re-running `register:webhooks` is unnecessary because the Worker hostname did not change (FUB subscription ids `250` / `251` / `252` keep delivering correctly).
**Revisit when:** v1 is working and stable in production — then optionally run `npm run register:webhooks` with the same `*.workers.dev` `WORKER_URL` as in `DEPLOY.md` as an idempotent FUB subscription health check (backlog checkbox in `memory-bank/progress.md`).
**Rejected alternatives:** Putting `/api/*` behind Cloudflare Access (the previous "deferred" stance, declined now); adding a hand-rolled token gate in front of `/api/*` (extra surface area for no concrete current threat); migrating the Worker hostname to `theperry.group` at the same time (out of scope here — left as an optional follow-up that would unlock `_redirects` same-origin proxying and let `PUBLIC_WEB_ORIGIN` be pinned to a single origin); tightening CORS to a single origin now (`apps/api/src/lib/cors.ts` only supports one allowed origin and would reject the still-live `*.pages.dev` fallback).
**Do not suggest:** Re-introducing `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` setup steps as required deploy work; `wrangler secret put CF_ACCESS_*` (secrets override the empty `[vars]` and would re-enable the gate without an Access application existing); removing `accessGuard`, the boot warning, or the production signature check; updating `apps/web/public/_redirects` to point at the Worker (still cross-zone — would not proxy); editing `apps/web/.env.production` to use a `theperry.group` API host (the Worker is not on `theperry.group` yet); pretending `/api/*` returns `401`/`access_required` when `CF_ACCESS_*` are unset — the code does the opposite.

---

### 2026-04-26: v2 password reset deferred; Send Email binding chosen over Resend; CLI-only admin escape hatch
**Decided:** Ship the v1 signed-cookie auth as-is for now. Provision users by editing the `AUTH_USERS_JSON` Worker secret with PBKDF2 hashes minted via `apps/api/scripts/hash-password.mjs`. **Do not** build a self-service password reset flow yet. The full v2 plan is committed to [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md) — that file is the canonical spec to follow when v2 work starts. When v2 is built, the email channel will be the **Cloudflare Email Routing Send Email binding** (`[[send_email]] allowed_destination_addresses = [...]`), not Resend or another third-party transactional provider. The "admin escape hatch" for password recovery / new-user provisioning is a **CLI script** (`apps/api/scripts/admin-reset.mjs` + sibling `admin-add-user.mjs`) that goes straight to D1 via `wrangler d1 execute --remote --file=...`; **no privileged HTTP endpoint** is added to the Worker.
**Reason for the v1-first stance:** v1 already locks the dashboard for two known users with strong PBKDF2 hashing, signed cookies, and same-origin routing. Adding self-service reset on top before either user has actually used v1 would be premature optimization — there is no observed pain to fix yet, and the v2 design changes the user-storage model (Worker secret → D1 table) which is a real migration that should not be rushed.
**Reason for Send Email binding over Resend:** Cloudflare's `[[send_email]]` binding requires every destination address to be a verified Email Routing destination on this account (anti-relay protection). For a fixed two-user list (or a small in-org list on `theperry.group`), the per-address one-time click-to-confirm verification cost is trivial, and the alternative — Resend — adds a third-party dependency, an API key to keep in `RESEND_API_KEY`, and a vendor relationship that does not buy us anything until we need to email someone outside `theperry.group`. Plan to swap to Resend (free 3000/month) only when we hit a concrete need to email an unverified recipient; the cutover is one file behind a `sendResetEmail()` helper.
**Reason for CLI escape hatch over privileged HTTP endpoint:** the trust model that gates the CLI (wrangler auth on `tpg-cloudflare` plus shell access to this repo) is already exactly the trust model of whoever should be allowed to reset passwords. A privileged endpoint would add a new attack surface, a new secret (`ADMIN_API_KEY`) to leak, and a new auth path to debug, in exchange for marginal mobile-friendliness that does not offset those costs at the two-user scale. The CLI also keeps working when the Worker itself is in a bad state, which is precisely when an escape hatch matters most.
**Rejected alternatives:** Building v2 now alongside v1 (no observed need; would slow v1 verification); using Resend from day one (commits to a third-party vendor for a flow we may never strain); shipping a privileged `POST /api/admin/reset` endpoint instead of a CLI (extra surface area, extra secret, marginal benefit at the two-user scale); skipping the escape hatch entirely and trusting the email path (the email path is itself unverified until at least one successful reset has happened, so the bootstrap case must have a non-email recovery option).
**Revisit when:** v1 has been in production long enough for real lockout pain to surface; OR a third user is added who is not on `theperry.group`; OR Cloudflare Email Routing has an outage that materially blocks ops; OR an audit/compliance requirement asks for a documented self-service reset flow.
**Do not suggest:** Starting v2 implementation work without re-reading [memory-bank/v2-password-reset-plan.md](memory-bank/v2-password-reset-plan.md) first; replacing the Send Email binding with Resend pre-emptively before a concrete recipient-verification problem surfaces; building a privileged HTTP admin reset endpoint instead of (or alongside) the CLI; skipping the `password_version` cookie claim (it is the only mechanism that invalidates pre-reset sessions); allowing the v2 work to remove `accessGuard` or its self-disable shape (the 2026-04-26 "Cloudflare Access declined" entry still holds and must coexist with v2).

---

### 2026-04-26: `tag_events` is FUB-aligned via `UNIQUE(tag, fub_person_id)` + reconcile script
**Decided:** `tag_events` is a deduplicated, FUB-aligned table: at most one row per `(tag, fub_person_id)`, and the set of rows for any ISA tag exactly matches what `GET /people?tags=X` returns from FUB. Three pieces enforce this together: (1) migration `0005_tag_events_unique.sql` first collapses any pre-existing duplicate `(tag, fub_person_id)` rows by keeping the highest `id` per group, then creates `idx_tag_events_tag_person` as a `UNIQUE INDEX` so duplicates become impossible at the storage layer; (2) `Db.insertTagEvent` (apps/api/src/services/d1.ts) uses `INSERT … ON CONFLICT(tag, fub_person_id) DO UPDATE SET occurred_at = excluded.occurred_at, isa_user_id = excluded.isa_user_id, raw_json = excluded.raw_json WHERE excluded.occurred_at > tag_events.occurred_at` so concurrent webhook deliveries cannot create dupes and a re-fire upgrades `occurred_at` monotonically forward but a backfill's `lastActivity` proxy can never overwrite a real webhook `eventCreated`; (3) `apps/api/scripts/backfill-tag-events.mjs` (npm script `backfill:tags`) is a true reconcile — it inserts the `(tag, fub_person_id)` pairs FUB reports but D1 lacks (`ON CONFLICT DO NOTHING`) AND deletes "ghost" rows where D1 has the pair but FUB no longer reports the lead under that tag (typical cause: tag was applied → captured by webhook → later removed in FUB; we don't subscribe to `peopleTagsRemoved`). The script defaults to dry-run; `--apply` mutates remote D1, `--apply --local` mutates the local dev DB. The same script also seeds `leads.tag_state_json` only when the row is new or still at the `'[]'` default (never clobbers a webhook-populated baseline) and upserts unseen `isas.fub_user_id` so leaderboard JOINs are not orphaned. `tag_events.raw_json` carries `{ backfill: true, backfill_source: "lastActivity"|"updated"|"created"|"now", … }` for backfill rows so future runs can revisit the proxy choice without losing audit history.
**Reason:** FUB's REST API does not expose per-tag application timestamps and does not record tag-add authorship across re-assignments — the dashboard's `tag_events` had to be built up forward-only from `peopleTagsCreated` webhooks, which left the table empty for any tag history older than the webhook subscription registration date (2026-04-25/26). Race conditions between concurrent webhook deliveries also produced occasional duplicate `(tag, fub_person_id)` rows on test traffic (eg. lead 301635 had three `(tag, person)` pairs duplicated via two close-spaced `peopleTagsCreated` deliveries that both read the same empty `tag_state_json` baseline before either committed its lead upsert), and at least one "ghost" row showed up when an `ISA-Viewed` tag was captured by webhook then removed in FUB before the first reconcile ran. The combination of dedupe migration, `UNIQUE INDEX`, conflict-aware insert, and reconcile script makes "match FUB exactly" a guarantee instead of an aspiration: after the first reconcile run on 2026-04-26 the per-tag totals matched FUB exactly (1339 ISA-Working, 592 ISA-Recycle, 455 ISA-Viewed, 33 ISA_TRANSFER_SUCCESSFUL, 12 ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE, 24 ISA_TRANSFER_UNSUCCESSFUL — `rows == COUNT(DISTINCT fub_person_id)` for every tag), and the script is now safe to run periodically as a self-healing reconciliation. Per-ISA attribution on backfilled rows uses the lead's *current* `assignedUserId` because FUB has no historical-assignment endpoint; this is a known caveat that primarily shows up as an ISA whose leads have all been re-assigned away (eg. Desiree Barbarona had zero `tag_events` rows attributed to her after the first reconcile because every lead she had ever tagged had since been re-assigned to other agents).
**Rejected alternatives:** Adding a `source` column to `tag_events` plus a partial unique index `WHERE source = 'backfill'` for idempotency (the user explicitly preferred putting the audit marker in `raw_json` rather than a column; a single full unique index is also strictly stronger because it dedupes webhook-vs-webhook race conditions, not just backfill re-runs); leaving `insertTagEvent` as a plain `INSERT` and relying on the application-level pre-flight read from the script alone (does not protect the live webhook handler against concurrent deliveries, which is what produced the original duplicates); making the script append-only "backfill" instead of bidirectional reconcile (cannot remove ghosts, so `tag_events` would slowly drift away from FUB whenever a tag is removed in FUB while we don't subscribe to `peopleTagsRemoved`); using `person.updated` or `person.created` as the sole `occurred_at` proxy (drift forward on every unrelated update, or drift back to lead-creation date for tags applied much later); inserting per-row with `wrangler d1 execute --command` (4000+ shell invocations vs one `--file` upload). Re-running the original "additive backfill" implementation against a clean DB (would not handle the ghost-removal case and would require a manual followup to delete each removed-tag row).
**Revisit when:** FUB starts emitting a usable `peopleTagsRemoved` webhook (would let us drop the periodic reconcile in favor of real-time ghost cleanup); FUB exposes per-tag application timestamps or historical assignment data (would let backfilled rows replace the `lastActivity` proxy with a real `appliedAt` and the current `assignedUserId` with the historical one); `tag_events` row counts diverge from FUB after a `--dry-run` reconcile (would indicate either a new webhook bug, a missed FUB delivery, or a tag-state-baseline regression in the worker).
**Do not suggest:** Dropping `idx_tag_events_tag_person` or replacing it with a non-unique index (would silently re-allow duplicates from concurrent webhooks); changing `insertTagEvent` back to a plain `INSERT` without an `ON CONFLICT` clause (loses idempotency under load); switching the reconcile script to append-only (re-introduces ghost drift); writing a `peopleTagsCreated`-style synthetic event from the cron sweep instead of using the script (the sweep's job is monitoring resolution, not historical reconciliation, and it does not have the FUB pagination it would need); using `wrangler d1 execute --command` per row in any new bulk operation (the SQL-file approach is the canonical batch path); committing `apps/api/scripts/*.generated.sql` (already excluded by `.gitignore` because it contains lead PII).

---

### 2026-04-26: Real-time tag-removal handling via `peopleUpdated` (subtractive-only) + dashboard reconcile button
**Decided:** Tag *removals* — which FUB does not announce via a dedicated webhook (the supported people events are `peopleCreated`, `peopleUpdated`, `peopleDeleted`, `peopleTagsCreated`, `peopleStageUpdated`, `peopleRelationshipCreated/Updated/Deleted`; FUB documents that tag changes including removals propagate via `peopleUpdated`) — are now propagated in real time by a **subtractive-only** diff inside `handlePeopleUpdated` (`apps/api/src/webhooks/handlers.ts`). After the existing `upsertLeadProfile(person)` call, the handler reads the lead's stored tag baseline via `Db.readStoredTags(personId)` and computes `removed = stored \ currentSet`. If `removed` is empty (which is the common case, including the race where `peopleTagsCreated` has already grown `currentTags` past `stored`), the handler does nothing. Otherwise it calls a new `Db.applyTagRemovals({ fubPersonId, removedIsaTags, newStoredTags })` that runs a single D1 batch: `UPDATE leads SET tag_state_json = ? WHERE fub_person_id = ?` plus one `DELETE FROM tag_events WHERE tag = ? AND fub_person_id = ?` per removed ISA tag. This handler **never adds** to `tag_state_json` — adds remain the sole responsibility of `processPersonTagsChange` via `peopleTagsCreated`, preserving the 2026-04-26 race-protection invariant. As an in-Worker complement, the manual reconcile is now exposed as **`POST /api/admin/reconcile-tags`** (`apps/api/src/routes/admin.ts`) backed by **`reconcileTagEvents(env)`** in `apps/api/src/services/reconcile.ts` — a port of `apps/api/scripts/backfill-tag-events.mjs` that uses `FubClient.paginatePeopleByTag(tag, fields)` to walk `/people?tags=X`, then writes ≤50-statement D1 batches for ISA upserts, lead upserts (same `tag_state_json = CASE WHEN existing IS NULL OR '[]' OR '' THEN excluded ELSE existing END` clause), tag-event inserts (`ON CONFLICT(tag, fub_person_id) DO NOTHING`), and ghost deletes. The dashboard surfaces this through a new **`<ReconcileButton />`** component (`apps/web/src/components/ReconcileButton.tsx`) wired into the header next to "Manage ISAs"; it calls `api.reconcileTags()` and renders the typed `ReconcileResult` (current shape: `durationMs`, `fubApiCalls`, `isasUpserted`, `leadsInserted`, `leadsTagStateSeeded`, `leadsTagStatePreserved`, `leadsTagStateGhostsRepaired`, `tagEventsCandidates`, `tagEventsAlreadyPresent`, `tagEventsInserted`, `tagEventsGhostsDeleted`, `tagEventLogAppended`, `ghostsByTag`, `proxyHistogram`) in a modal panel. The route inherits the existing `cookieGuard` mounted on `/api/*` so only authenticated dashboard operators can trigger it. 22 new vitest cases (`handlers-tags-removed.test.ts` + `reconcile.test.ts`) bring the suite to 74 tests, covering the subtractive-only diff (single removal, non-ISA removal, no-op, race-with-`peopleTagsCreated`, multi-removal, never-adds invariant, missing baseline, undefined `person.tags`), the D1 batch shape, and the reconcile orchestration (insert-missing, ghost-deletion, no-op-when-in-sync, idempotency on second back-to-back run, proxy-histogram).
**Reason:** Two gaps remained after the 2026-04-26 `tag_events` alignment work: tag *removals* drifted in real time (the CLI reconcile ran them out, but only when an operator remembered to re-run it), and the only way to trigger a reconcile was a developer with shell access running `npm run backfill:tags --apply`. Real-time removals via `peopleUpdated` close the drift window for the common case (a tag is removed in FUB → the corresponding `tag_events` row disappears within seconds without manual intervention), and the dashboard button gives non-developer operators an idempotent "match FUB now" lever without burning the ~28 FUB API calls per hour that an always-on cron would cost when nothing has changed. Subtractive-only is a deliberate choice: any "additive" diff inside `peopleUpdated` would race `peopleTagsCreated` for the add-credit (the 2026-04-26 entry above explains why we explicitly declined that path). The reconcile service shares `FubClient.paginatePeopleByTag(tag, fields)` with the CLI (added in this same change) so the two code paths produce identical reconcile inputs and divergence between them would be a bug in one place, not a missing parity check. The button's modal panel mirrors the CLI's stdout report so the operator sees the same numbers.
**Rejected alternatives:** Adding a hand-rolled `peopleTagsRemoved` webhook (FUB does not publish one; the docs explicitly route removals through `peopleUpdated`); making `applyTagRemovalDiff` symmetric so it can also add tags (would race `peopleTagsCreated` for the add-credit and re-introduce the duplicate-event problem migration `0005` was added to prevent); running `applyTagRemovalDiff` *before* `upsertLeadProfile` (would `UPDATE` a lead row that may not exist yet — the upsert is responsible for guaranteeing row presence with the `'[]'` default); turning the reconcile into an async job that returns 202 + a job id (the run is bounded ~30s and idempotent, so a synchronous endpoint is simpler and the "browser timeout, click again" failure mode is benign); routing the SPA's button at the CLI script directly (the script needs `wrangler` shell access, which the SPA does not have); auto-running the reconcile on a `* */1 * * *` cron (would burn ~28 FUB API calls/hour even when nothing has changed, and the 100% `signature_ok` rate makes the drift case rare in practice — left as an opt-in follow-up that would call `reconcileTagEvents(env)` from `scheduled` with a `ctx.waitUntil` and an hour-of-day gate); adding a `POST /api/admin/reconcile-tags` route *before* the `cookieGuard` middleware (would expose a 30-second FUB-burning endpoint to anyone who can find the URL); rebuilding the cookie-auth middleware on the admin route (it already inherits the `/api/*` guard, so re-mounting would just be redundant); exposing `reconcileTagEvents` as a long-poll SSE stream with progress events (the run is already bounded; the result panel renders fine after the synchronous result lands and the elapsed-time counter on the button gives the operator live feedback); reconstructing historical `transfer_events` rows for the 33 `ISA_TRANSFER_SUCCESSFUL` events as part of this change (the dashboard's "Successful transfers by ISA" chart sources `tag_events`, which is now FUB-aligned, so the count is correct; the "Transfer detail" QA table is monitoring-state, not historical archive, so reconstructing it would mean synthesizing `monitor_until` / `transferred_to_agent_id` / `qa_status='pending'` for events whose monitoring window has long since lapsed — semantically odd and deliberately deferred).
**Revisit when:** FUB starts emitting a usable `peopleTagsRemoved` webhook (would let `applyTagRemovalDiff` move from inferring removals via diff to consuming them directly, with marginally less worst-case latency on bulk removals); the `signature_ok` rate on `peopleUpdated` ever drops below 100% in a sustained way (would mean the real-time removal channel is degrading and the auto-reconcile cron should be turned on as a safety net); operators start clicking "Reconcile with FUB" more than once a day (signal that real-time channels are missing something or that the cron should run); the ghost-delete count from a fresh reconcile run is consistently > 0 (signal that tag removals are happening on leads we are not seeing `peopleUpdated` events for — possibly a FUB-side bulk-edit path that does not emit per-lead webhooks).
**Do not suggest:** Adding tags to `tag_state_json` from `handlePeopleUpdated` or `applyTagRemovalDiff` under any circumstance (breaks the race protection that `processPersonTagsChange` depends on; the unit tests explicitly assert the never-adds invariant); calling `applyTagRemovalDiff` before `upsertLeadProfile` (the upsert is what guarantees the lead row exists); mounting `adminRoute` outside the `cookieGuard` block in `apps/api/src/index.ts`; replacing `paginatePeopleByTag`'s default `fields` parameter with the FUB default payload (the trimmed projection is what keeps the run inside the 30-second Worker CPU budget at ~25 pages × 6 ISA tags); changing `reconcileTagEvents` to an `async`-deferred path via `ctx.waitUntil` without also returning a job id and a polling endpoint (the SPA renders the result panel from the synchronous response — switching it to fire-and-forget would silently strand the panel); running reconcile from `scheduled` without first turning the result into a `console.log` summary (the manual button's panel is the operator-visible history; cron runs need their own visibility surface); committing `apps/api/scripts/backfill-tag-events.generated.sql` (PII; already excluded by `.gitignore`); deduping `reconcileTagEvents` and the CLI script into one shared module before there is observed drift between them (the CLI uses `wrangler d1 execute` shell commands and `node:fs`; the Worker uses `env.DB.batch` and Web Crypto; the surface area for accidental coupling outweighs the deduplication benefit at this size).

---

### 2026-04-26: ISA Dashboard audit — canonical "successful live transfer" definition + single-pipeline pace/trend computation
**Decided:** A "successful live transfer" is canonical = a row in `tag_events` with `tag = 'ISA_TRANSFER_SUCCESSFUL'`. Every ISA-side metric on the dashboard (the pace chart, the ISA leaderboard's `successful` total + `transfers_per_day` + `pct_of_target` + sparkline + trend, the hourly heatmap when `metric=successful`, and the quality funnel's `transfer_made` stage) reads from this same source via the new shared service `apps/api/src/services/pace.ts::computeIsaPace`. Agent-side metrics use a deliberately *different* source — `transfer_events` rows whose `status = 'resolved'` and `transferred_to_agent_id IS NOT NULL` — because that is the receiving-side ground truth (what FUB confirmed actually landed with an agent during the monitor window). The two sources will never line up exactly, so the gap is surfaced explicitly via `apps/api/src/services/reconcile-transfers.ts::reconcileTransfers` and `GET /api/stats/reconciliation`, which decomposes the delta into `inFlightMonitoring`, `staleUnreceived`, `taggedWithoutTransferEvent`, and `receivedWithoutTag`. Pace, OLS trend, and trailing rolling mean for both sides are computed by exactly one helper (`computeIsaPace` for ISA, `apps/api/src/services/agent-pace.ts::computeAgentPace` for agent) so the chart, the leaderboard sparkline, the leaderboard arrow, and the validation panel cannot disagree. The chart's per-bucket counts use DST-safe `bucketKey(occurred_at, granularity, APP_TZ)` (default `America/Denver`) and convert to a "transfers per day" rate via `packages/shared/src/normalization.ts::countsToDailyPace` so hour/day/week/month views are directly comparable on the same axis.
**Reason:** The dashboard had two latent definitions before this audit — `tag_events` for ISA performance and `transfer_events` for agent monitoring — and several places (the original `TransferChart`, the leaderboard's per-day math, and the future quality funnel) had each been computing their own pace/trend numbers. That made it possible for the chart, the leaderboard, and a tooltip to disagree by 1–2 transfers on the same range without anyone noticing. Picking *one* canonical source per side, then surfacing the cross-side gap as a first-class reconciliation report, is the only honest way to keep both views internally consistent without picking a winner. Centralizing the rate/trend math in `services/pace.ts` and `services/agent-pace.ts` collapses every "is this number drifting from the chart?" question into a single audit point. The 7+ shared helpers (`bucketKey`, `enumerateBuckets`, `countsToDailyPace`, `rollingMean`, `olsTrend`, `percentileAcross`, `classifyTrend`, `trendSeries`) are unit-tested separately in `apps/api/test/{series,normalization,buckets,reconcile-transfers,quality-funnel,heatmap,settings,validation}.test.ts` (138 cases passing), so a regression in any one of them surfaces in CI before it can land in production.
**Rejected alternatives:** Treating `transfer_events` resolved rows as the canonical "successful transfer" for *both* the ISA and the Agent leaderboard (would silently demote ISA performance whenever a transfer's monitor window aged past `monitor_until` without an agent — that is a receiving-side data quality issue, not an ISA performance issue, and it should not show up in the ISA chart); silently reconciling the two sources by picking the larger of the two counts (would invent transfers that did not happen on the smaller side); inferring "successful" from `calls.duration_seconds >= settings.minCallDurationSeconds` alone (calls are not always linked to transfer events, and a long call without a tag is not, by definition, a successful ISA transfer); letting each chart compute its own pace/trend (would re-introduce the drift problem this entry is meant to fix); using browser-local time for bucketing so the SPA does not need a timezone service (would corrupt every hour-of-day-aware view for ISAs working in different TZs and break cross-DST aggregation); using the `Granularity = "hour" | "day"` literal in user-facing rate copy (it would confuse a manager seeing "hourly transfers" when the chart is actually plotting "daily pace, hour-by-hour").
**Revisit when:** FUB starts emitting per-agent acceptance lifecycle events that let us reconcile the two sides programmatically (would let `reconcileTransfers` collapse `taggedWithoutTransferEvent` and `receivedWithoutTag` into a single concrete root cause); the `inFlightMonitoring` bucket grows large enough on a healthy day that the chart's gap-rendering produces visibly misleading dashboards (we would then change the chart's "no observation" rendering rule from gap-only to a low-opacity provisional bar); the dashboard adds a worked-time data feed (would let the leaderboard's `transfers_per_hour` swap from calendar-day division to actual logged-hour division without a tooltip caveat).
**Do not suggest:** Recomputing daily pace, smoothed pace, or OLS trend in any new chart, route, or component without going through `computeIsaPace` / `computeAgentPace`; using `transfer_events` resolved counts as the ISA-side canonical metric (it is the agent-side metric, by design); silently fixing reconciliation deltas by picking the larger source; bucketing on the frontend in browser-local time; using `RangeState.granularity` to mean "the rate unit shown on the Y axis" (it only changes the X-axis aggregation; the Y axis is always transfers/day after `countsToDailyPace`); collapsing the `series.ts` rolling-mean / OLS / percentile helpers into `pace.ts` (they are also used by the heatmap, the quality funnel, and the agent-pace service, and the unit-test surface is the audit lever for the whole pipeline).

---

### 2026-04-26: Shared dashboard settings layer (`/api/settings` + `useSettings`)
**Decided:** All thresholds, smoothing windows, and the qualifying-call duration that the dashboard reads live in one place: a new D1 table `settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT, updated_by TEXT)` (migration `0006_settings.sql`), persisted as JSON-per-key, with defaults coming from `packages/shared/src/dashboard-config.ts::DEFAULT_DASHBOARD_SETTINGS`. The Worker exposes `GET /api/settings` (reads + merges defaults via `apps/api/src/services/settings.ts::loadSettings`) and `PUT /api/settings` (validates a partial patch against `SETTINGS_KEYS`, persists each touched key as its own row, returns the resolved object). The SPA wraps the dashboard in a `SettingsProvider` (`apps/web/src/lib/settings.tsx`) and exposes the resolved object through a `useSettings()` hook; a new admin-facing modal (`apps/web/src/components/SettingsModal.tsx`, opened from the dashboard header) edits the same shape. Every chart, leaderboard, and audit panel reads through the same `loadSettings(env)` (server) or `useSettings()` (client) call, so an admin saving new thresholds immediately re-colors the pace bands, recalculates `pct_of_target` on the leaderboard, re-runs the `qualifying_call` stage of the funnel against the new `minCallDurationSeconds`, and refreshes the validation panel's "active settings snapshot" — without a deploy. The schema is intentionally narrow: `thresholds` (4 fields), `rollingAverageWindows` (4 fields), `minCallDurationSeconds`, `qaApprovedRequiredForFunnel`. Unknown keys in the table are silently ignored on read; unknown keys in a `PUT` body return `400 no_known_keys_in_body`.
**Reason:** Before this audit the chart's red/yellow/green bands, the leaderboard's "% of target" math, and the call-duration threshold for the future quality funnel were each hard-coded in different files (the Recharts component, the leaderboard utility, and a future quality service). Even agreeing on a number meant editing 3+ files and redeploying. Pulling them into one D1 table guarantees that the band, the percentage, and the funnel cannot disagree about what "target" means on the same range. JSON-per-key on D1 is cheap, audit-friendly (`updated_by` + `updated_at`), and survives schema additions without migrations — adding a new tuning knob is `SETTINGS_KEYS.push("...")`, a default in `dashboard-config.ts`, and a `validateSettingValue` branch, never a new column. Pre-merging defaults into `loadSettings` removes "is the row missing because nobody saved it yet, or because the schema changed?" ambiguity from every chart route.
**Rejected alternatives:** A single `value_json` row containing every setting (would force any concurrent writes to do read-modify-write on the whole blob; per-key rows let two admins touch unrelated knobs without races); an env var per setting (would force a Worker redeploy for any tuning change; ops nightmare for two-person operation); a Cloudflare KV-backed settings store (would be eventually consistent against the same Worker that just wrote the value, breaking the SPA's "save → refetch → see new threshold" UX); a separate "v1 thresholds" + "v2 thresholds" table for migration (the validator clamps incoming values against `MIN/TARGET/STRETCH/EXCEPTIONAL` ordering invariants — `minDailyTransfers <= targetDailyTransfers <= stretchDailyTransfers <= exceptionalDailyTransfers` — so any future widening can ride on the same shape); allowing the SPA to write settings without going through the Worker (would couple the SPA bundle to D1 credentials); leaving the `qaApprovedRequiredForFunnel` switch hardcoded to `true` (would silently penalize transfers that have not yet been QA-reviewed; setting the default to `false` and letting an admin opt in is the safer baseline).
**Revisit when:** Three or more admins start touching settings concurrently and their saves interleave (would push us toward optimistic concurrency via `updated_at` etag); a setting needs per-ISA or per-agent overrides (would split the table into a `(scope_kind, scope_id, key)` shape); the SPA needs to expose any of these settings to non-admin users (would require a real RBAC layer, which the Worker currently lacks); the validator's `1..365` rolling-window cap or `0..86400` min-call-duration cap proves too tight for a real ops scenario.
**Do not suggest:** Reading thresholds or rolling-window sizes from any source other than `loadSettings(env)` (server) or `useSettings()` (client); mutating the `settings` table directly from the SPA; writing settings through any API path other than `PUT /api/settings` (the validator is the contract); adding a setting whose default is computed from another setting at read time without explicitly documenting the dependency in `DEFAULT_DASHBOARD_SETTINGS` and `SETTINGS_KEYS` (silent dependencies are how settings layers turn into ad-hoc rule engines); storing arbitrary feature flags in this table (`SETTINGS_KEYS` is intentionally allowlisted to keep the surface auditable).

---

### 2026-04-26: Transfer quality funnel scaffolded honestly (4 verified, 8 pending)
**Decided:** Ship the transfer-quality funnel today as a 12-stage catalog with 4 stages backed by live D1 counts and 8 stages explicitly marked "Pending FUB ingestion". The catalog lives in a new D1 table `quality_stages (ord, key, label, status, hint, source)` seeded by migration `0007_quality_stage_catalog.sql`; `status` is either `verified` (a verified stage gets a real count, conversion rate from previous, and per-day OLS trend) or `pending` (renders a placeholder `count = null` + the catalog `hint` + a `Pending FUB ingestion` badge in the UI). The verified stages form a strict pipeline: (1) `transfer_made` = `tag_events.tag = 'ISA_TRANSFER_SUCCESSFUL'` rows; (2) `connected_to_agent` = same `(person, day-in-APP_TZ)` joined to `transfer_events.transferred_to_agent_id IS NOT NULL`; (3) `accepted_by_agent` = same plus `transfer_events.status = 'resolved'`; (4) `qualifying_call` = stage-3 rows whose linked `calls.duration_seconds >= settings.minCallDurationSeconds`. Counts are monotonically non-increasing through the pipeline. The 8 pending stages — appointment_set, opportunity_created, listing_appointment, buyer_consultation, contract_signed, listing_taken, closed_buy_side, closed_list_side (or whatever the seed file sets) — each carry a concrete `hint` describing the FUB signal that would make them verifiable, and a `source` describing the rough integration shape (e.g. `fub.appointments`, `fub.deals`). The funnel surface is exposed via `GET /api/stats/quality-funnel` (`apps/api/src/services/quality-funnel.ts::computeQualityFunnel`) and rendered by `apps/web/src/components/QualityFunnel.tsx`. The validation panel surfaces the funnel's `watch` status with the joining caveat (cross-midnight `(person, day)` attribution) so a manager understands the assumption.
**Reason:** Management asked for a 5-stage funnel (transfer made → accepted → appointment set → opportunity created → closed deal). Stages 3-5 require ingesting FUB appointments, deals, and lifecycle events — none of which the Worker subscribes to today. The honest answer was either (a) ship the funnel with fake numbers for stages 3-5, (b) refuse to ship a funnel until the FUB integrations land, or (c) ship the verified slice with explicit "Pending FUB ingestion" placeholders. Option (a) is dishonest, option (b) loses the value of the verified slice (which already tells management whether ISAs are getting transfers connected, accepted, and into a qualifying conversation), and option (c) keeps both promises: the funnel is real where the data is real, and the gaps are visibly labeled so nobody mistakes a pending stage for a "0% conversion". Storing the catalog in D1 (instead of hardcoding it in the worker) lets the team add or rename stages — including promoting a stage from `pending` → `verified` once the FUB ingestion lands — without a code change for the catalog itself; the *count formula* for a newly-verified stage still requires a Worker change in `computeQualityFunnel`. The 4 verified stages were chosen because they are the ones for which `tag_events`, `transfer_events`, and `calls` already give us a defensible attribution path; we deliberately do **not** stretch any of those tables to count something they were not designed to track (e.g. inferring an "appointment set" from a follow-on tag) because that would silently invalidate the funnel.
**Rejected alternatives:** Skipping the funnel entirely until all 5 management stages have FUB feeds (gives up the verifiable slice today); shipping all 5 stages with real numbers and inferring stages 3-5 from heuristic tag combinations (would silently invent a metric that is not actually FUB-validated; the dashboard would tell management "53% closed-deal rate" when no contract row was ever joined); shipping all 5 stages with `null`s and no badge (looks like a bug); hardcoding the catalog inside `computeQualityFunnel` (would require a code change + deploy to add a stage); using the `quality_stages` row's `source` as a typed enum in code (kept it as a free-text description so future ingestion plans can be added without changing the worker).
**Revisit when:** FUB appointments are ingested into D1 → promote `appointment_set` to `verified` and add a count formula in `computeQualityFunnel` (single PR); FUB deals are ingested → promote `opportunity_created` and `closed_deal`; FUB starts publishing a webhook for "agent accepted/declined" lifecycle events that supersede our monitor-window inference → simplify stage 3's `(person, day)` join.
**Do not suggest:** Inferring any pending-stage count from a heuristic over `tag_events`, `transfer_events`, or `calls` without first turning that signal into a real ingestion (FUB → D1) backed by a webhook or scheduled sync; collapsing the catalog into a hardcoded TypeScript array (defeats the migration-friendly promotion path); promoting a `pending` stage to `verified` without also adding the count formula in `computeQualityFunnel` (would render `Pending FUB ingestion` for a `verified` stage, which is internally inconsistent); changing the `(person, day-in-APP_TZ)` join key to `(person, transfer_event_id)` without first fixing the cross-midnight attribution caveat documented in the validation panel; surfacing `null` counts as `0` in the SPA (the funnel UI must keep the visible "Pending FUB ingestion" badge — that is the honesty contract).

---

### 2026-04-26: `tag_events` is state, `tag_event_log` is event history, dashboard date-range KPIs read the log
**Decided:** Split the responsibility for "what tags does a lead currently have" from "when was a tag *first* applied" into two physically distinct tables. `tag_events` (UNIQUE on `(tag, fub_person_id)`, see the 2026-04-26 alignment decision above) keeps doing what it does today — it is the FUB-aligned current-state table that reconcile, the reconcile button, `applyTagRemovalDiff`, and any current-state UI consume. A new append-only **`tag_event_log`** table (migration `0008_tag_event_log.sql`, schema `(id, tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json)` plus `idx_tel_tag_person_time`, `idx_tel_tag_time`, `idx_tel_isa_time`, and a partial `UNIQUE INDEX uq_tel_event_id ON tag_event_log (tag, fub_person_id, event_id) WHERE event_id IS NOT NULL`) is the **sole source** for any KPI that filters on a date range. `processPersonTagsChange` in `apps/api/src/webhooks/handlers.ts` now calls `Db.appendTagEventLog` (`INSERT … ON CONFLICT DO NOTHING` on the partial unique) for **every** ISA tag in the incoming `peopleTagsCreated` webhook — not just `addedIsaTags` from `diffNewIsaTags`. The diff is a `tag_events`-table optimization; the log wants the truth that "a webhook for this (tag, lead) just landed". Every dashboard endpoint that previously filtered `tag_events.occurred_at` now goes through `apps/api/src/services/tag-events-log.ts` (`computeSummaryCounts`, `computeIsaLeaderboardCounts`, `selectFirstOccurrenceRows`, `countFirstOccurrences`, `firstOccurrenceCte`), which builds a CTE of `MIN(occurred_at) per (tag, fub_person_id)` and then filters on `first_at`. Touched routes: `/api/stats/summary`, `/api/stats/leaderboard`, `/api/stats/transfers`, plus the services `pace.ts`, `heatmap.ts`, and `reconcile-transfers.ts`. A one-time backfill script `apps/api/scripts/backfill-tag-event-log.mjs` (npm script `backfill:tag-event-log`) ingests `webhook_log` rows where `event = 'peopleTagsCreated'` (preferred — gives true historical timestamps for the last `WEBHOOK_LOG_RETENTION_DAYS`, currently 30) and falls back to `tag_events` for `(tag, person)` pairs not represented in the webhook backfill (best-effort historical floor; `event_id = NULL` so the partial unique doesn't apply). Idempotent on re-run. The SPA shows a small `history-bootstrapped` badge on `<KpiStrip />` tiles and above the `<Leaderboard />` table when the active range's `fromIso` predates the 30-day webhook log retention window, so the user knows that prefix of the count is approximate.
**Reason:** The user reported 39 working / 16 recycled / 10 viewed for "today" on a Sunday with the business closed. Diagnosis: `tag_events` is a state table (one row per `(tag, person)` per migration 0005), but the dashboard counted rows in it by `occurred_at` as if it were an event log. The path that pushed `occurred_at` to today on a closed Sunday was: FUB action plan / drip stage removed an ISA tag → `peopleUpdated` → `applyTagRemovalDiff` → `Db.applyTagRemovals` deleted the `tag_events` row → the same automation re-added the tag → `peopleTagsCreated` → `processPersonTagsChange` → `diffNewIsaTags` saw it as new → `Db.insertTagEvent` wrote a fresh row with today's `occurred_at`. This was *not* reconcile drift (`backfill-tag-events.mjs` and `reconcileTagEvents` both use `ON CONFLICT DO NOTHING`, so neither can push `occurred_at` forward) and *not* a webhook bug (the webhook payload was correct; the dashboard was misinterpreting state as history). The user explicitly requested a "first-time application per (tag, lead) in range — re-applies after a remove are NOT counted" semantic, which `tag_events` cannot represent because it stores at most one row per pair. Adding a column to `tag_events` would have either re-introduced re-apply ambiguity or broken the existing `UNIQUE INDEX (tag, fub_person_id)` invariant that `applyTagRemovalDiff` and `reconcileTagEvents` rely on. Splitting the responsibility makes "match FUB now" (state) and "what happened in this range" (history) two clean queries against two purpose-built tables instead of one overloaded one. The partial unique on `(tag, fub_person_id, event_id) WHERE event_id IS NOT NULL` makes the log idempotent against webhook retries without blocking legitimate same-(tag, person) events that lack an eventId (eg. backfill rows). The history-bootstrapped badge is the honesty contract for users: counts older than the webhook log retention are imported from `tag_events.occurred_at` (the most-recent observation, not the true first), so we surface the boundary instead of pretending those numbers are provably first-ever.
**Rejected alternatives:** Adding a `first_occurred_at` column to `tag_events` and never updating it via `ON CONFLICT` (would still get truncated by `applyTagRemovalDiff`'s `DELETE FROM tag_events WHERE tag = ? AND fub_person_id = ?` — the user explicitly wants re-applies after a remove to NOT count, and the only honest way to enforce that is to keep the original event row even after the remove); making `applyTagRemovalDiff` a soft-delete instead of a hard delete (would re-introduce ambiguity in the FUB-aligned `tag_events` reconcile and require every reconcile-side query to filter by a `deleted_at IS NULL` predicate); inferring "first-application" from `webhook_log` directly at query time on every dashboard request (would scan a JSON-text column without indexes; the log table is the materialized form of that scan); only writing `addedIsaTags` from the diff to the log (would inherit the same blind spot the diff has — if `tag_state_json` is stale relative to FUB, the diff is empty and the log misses the event; the log must observe what FUB sent us, not what we already think we know); one-row-per-tag-per-day deduplication in the log (would collapse legitimate same-day re-applies that the analytics depend on for hourly heatmap accuracy); writing the log from `peopleUpdated` as well as `peopleTagsCreated` (would duplicate every event because `peopleUpdated` carries the same `currentTags` snapshot — the log is keyed off `peopleTagsCreated` deliveries which are the canonical "tag was applied" channel per the 2026-04-26 "no `peopleUpdated` tag-diff fallback" decision); reusing the existing `webhook_log` table directly as the log (would force every KPI query through a JSON-text scan and force `MIN(occurred_at)` to walk the whole table — the materialized log is the operational solution to that scan).
**Revisit when:** FUB starts emitting per-tag application timestamps in the `/people/{id}` payload (would let backfilled rows replace the `tag_events.occurred_at` floor with a real `appliedAt` and remove the history-bootstrapped badge for ranges that pre-date the 30-day webhook log retention); the partial unique index ever rejects a legitimate event because of a real eventId collision (would indicate FUB started reusing eventIds across distinct deliveries); `WEBHOOK_LOG_RETENTION_DAYS` is widened or narrowed (would require updating the `HISTORY_RETENTION_DAYS` constant in `apps/web/src/components/KpiStrip.tsx` to keep the badge boundary honest); operators want to compare "any application in range" vs "first application in range" side-by-side (would add a separate query helper to `tag-events-log.ts` that does `COUNT(DISTINCT (tag, fub_person_id))` over `WHERE occurred_at IN range` instead of `MIN(occurred_at)`); the `tag_event_log` row count grows beyond what the existing indexes can serve under the dashboard's worst-case range (currently the largest range is "all time" — at the current ingestion rate this is bounded by the 30-day webhook log retention plus a roughly fixed `tag_events` snapshot, so growth is roughly linear with cumulative tag activity).
**Do not suggest:** Reading any date-range KPI from `tag_events.occurred_at` again — every chart, leaderboard column, heatmap, pace pipeline, and reconcile-transfer ISA total now reads through `tag-events-log.ts`'s first-occurrence helpers; reverting the unconditional log append in `processPersonTagsChange` (the diff-gated write was the bug); writing to `tag_event_log` from `peopleUpdated` or any handler other than `peopleTagsCreated` (would either double-count or silently dedupe legitimate re-applies); soft-deleting from `tag_event_log` when `applyTagRemovalDiff` runs (the log is append-only on purpose — removing entries would re-create the inflation problem this entry was added to fix); merging `tag_event_log` and `tag_events` back into one table (defeats the state-vs-history split and the 0008 migration becomes a no-op); silently rendering `null` counts when a range pre-dates the webhook log retention (the `<KpiStrip />` and `<Leaderboard />` history-bootstrapped badge is the honesty contract — surface the bootstrap status, do not hide it); promoting the backfill from `tag_events` to use a `source = 'webhook'` row (the `source` column is the audit lever that lets a future migration re-derive provenance — backfill rows must continue to write `'backfill_webhook_log'` or `'backfill_tag_events'`); using the partial unique on `(tag, fub_person_id, event_id)` as the KPI dedupe key (it only fires when `event_id IS NOT NULL`; the dashboard's first-occurrence semantic does the real dedupe via `MIN(occurred_at) GROUP BY (tag, fub_person_id)`).

---

### 2026-04-26: Worker-side signed-cookie auth chosen over Cloudflare Access (Plan B)
**Decided:** Lock down `/api/*` with a custom Worker-side signed-cookie scheme implemented in `apps/api/src/lib/cookieAuth.ts` and gated by a new `cookieGuard` middleware mounted on `app.use("/api/*", ...)` in `apps/api/src/index.ts`. Passwords are stored as `pbkdf2$100000$<salt-hex>$<hash-hex>` (PBKDF2-SHA-256, 100k iterations, 16-byte salt, 32-byte derived key) inside the `AUTH_USERS_JSON` Worker secret as a small JSON array; the cookie is `auth=<base64url-payload>.<hex-hmac-sha256>` signed with `AUTH_COOKIE_SECRET` (also a Worker secret). The cookie is HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age=7d. Public auth routes are `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (registered before `cookieGuard`); the login handler always runs PBKDF2 against either the real or a dummy hash to neutralize email-enumeration timing leaks. A `[[routes]]` block in `apps/api/wrangler.toml` (`isa-web.theperry.group/api/*`) puts the Worker on the Pages custom-domain origin so the SPA calls `/api/*` same-origin without any CORS or cross-origin cookie semantics. `apps/web/.env.production` is set to `VITE_API_BASE_URL=` (empty) and the SPA wraps the dashboard in a new `<AuthGate>` (in `apps/web/src/components/AuthGate.tsx`) that renders `<Login>` when `GET /api/auth/me` returns 401. A `node apps/api/scripts/hash-password.mjs '<password>'` CLI mints PBKDF2 hashes locally for splicing into `AUTH_USERS_JSON`.
**Reason:** Three concrete constraints made Cloudflare Access (Zero Trust) the wrong tool for this deployment: (1) the same Cloudflare account hosts another Pages project the user does not want a Zero Trust posture leaking into, (2) Zero Trust enrollment requires a credit card on file even on the free 50-seat tier, and (3) the access list is just two operators — no SSO/MFA/identity-provider story is needed. A worker-side scheme keeps the lockdown entirely inside this project's Worker + Pages footprint, requires zero account-level changes, and uses only the platform's Web Crypto API (no new npm dependencies). PBKDF2-SHA-256 at 100k iterations + a per-user 16-byte random salt is sufficient for a two-user list and runs in ~80–100 ms on Workers — slow enough to deter brute force, fast enough not to need `ctx.waitUntil`. HMAC-SHA-256 on a base64url-encoded `{ email, exp }` payload gives a stateless cookie that the Worker can re-validate on every request without a DB lookup. Same-origin via `[[routes]]` removes the CORS-and-credentials trap that a cross-origin auth cookie would otherwise create. The 18 `cookieAuth.test.ts` cases (PBKDF2 round-trip + verify, MAC tamper, payload tamper, expiry, malformed values, `findUser` case-insensitivity, cookie-header parsing) lock the contract in place.
**Rejected alternatives:** Cloudflare Access / Zero Trust (declined for the reasons above and per the parallel 2026-04-26 entry above; the `accessGuard` middleware is retained in code as a future kill-switch, not removed); Firebase Authentication (overkill for a two-user list, adds a third-party identity provider, and pulls a heavy SDK into the SPA); a hand-rolled bearer token in `localStorage` (vulnerable to XSS exfiltration, no CSRF advantage over a SameSite=Lax HttpOnly cookie); Argon2id (no Workers-native binding; would require an WASM dep and longer cold starts for marginal gain at 100k PBKDF2); JWT with `jose` (extra dep + algorithm-confusion footguns for a flow that does not need claims beyond `email` and `exp`); putting the Worker on a `*.theperry.group` API hostname like `isa-api.theperry.group` (would still leave `*.pages.dev` cross-origin and re-introduce the CORS-credentials problem; same-origin via `[[routes]]` on the Pages domain is strictly simpler).
**Do not suggest:** Removing `accessGuard`, its boot warning, or its self-disable shape (this entry coexists with the 2026-04-26 "Cloudflare Access declined" entry — both must remain true); replacing PBKDF2 with bcrypt/scrypt/argon2 without a concrete failure mode (no Workers-native primitive); switching the cookie to `SameSite=None` to support `*.pages.dev` direct calls to `*.workers.dev` (would force CORS Allow-Credentials with explicit Allow-Origin echo and undo the same-origin simplicity); writing user records or password hashes into git or `wrangler.toml [vars]` (must live only in the `AUTH_USERS_JSON` Worker secret); committing `AUTH_COOKIE_SECRET` anywhere (Worker secret only); adding `localStorage`-based auth state to the SPA; weakening the dummy-hash branch in `loginHandler` (the equal-time PBKDF2 path is the email-enumeration defense); reordering `app.use("/api/*", cookieGuard)` ahead of the `/api/auth/{login,logout,me}` route registrations (they must remain publicly reachable).
