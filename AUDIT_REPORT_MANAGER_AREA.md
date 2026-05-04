# Hephaestus / FUB-ISA operational health audit

**Scope:** `apps/api`, `apps/web`, `packages/shared`, migrations, deploy docs, webhook registration script, and root env examples as requested.  
**Method:** Static code and config review (2026-05-04). No application source files were modified for this audit.  
**Evidence:** File paths use repo-relative paths; line numbers refer to the state of the tree at audit time.

---

## Layer 1 — Secrets & environment configuration

### `env.ts` vs documentation

| Binding / secret | In `apps/api/src/env.ts` | `DEPLOY.md` | Root `.env.example` | `apps/web/.env.example` |
|------------------|-------------------------|-------------|---------------------|-------------------------|
| `FOLLOW_UP_BOSS_API_KEY` | Yes (lines 13–14) | §4 | Yes | No (web does not need it) |
| `FOLLOW_UP_BOSS_X_SYSTEM_KEY` | Yes (lines 14–15) | §4 (as step 4; signing) | As `X_SYSTEM_KEY` alias | No |
| `FUB_BASE_URL`, `FUB_X_SYSTEM` | Yes (lines 5–6) | Implicit via wrangler `[vars]` | Partial (`X_SYSTEM`) | No |
| `MONITOR_WINDOW_MINUTES`, `WEBHOOK_LOG_RETENTION_DAYS`, `APP_TZ`, `ENVIRONMENT`, `PUBLIC_WEB_ORIGIN` | Yes (lines 7–11) | `APP_TZ` / cron vars elsewhere; not all listed in one secrets table | **Missing** | No |
| `TE_BACKFILL_*` | Yes (lines 37–41) | § scheduled TE backfill table | **Missing** | No |
| `AUTH_COOKIE_SECRET`, `AUTH_USERS_JSON` | Yes (lines 49–56) | §6, §9 (behavior + threat model) | **Missing** | No |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | Yes (lines 30–31) | §9 | **Missing** | No |
| AI / Gateway (`ANTHROPIC_*`, `OPENAI_*`, etc.) | Yes (lines 22–28) | §4 | Partial (some keys) | No |
| `FOLLOW_UP_BOSS_WEBHOOK_SECRET` | Optional (lines 15–20, deprecated) | Correctly states no separate webhook secret | N/A | N/A |

**Gaps**

1. **Root `.env.example`** documents FUB keys and Cloudflare deploy tokens but does **not** list Worker runtime secrets (`AUTH_COOKIE_SECRET`, `AUTH_USERS_JSON`), `[vars]`-style settings (`APP_TZ`, `MONITOR_WINDOW_MINUTES`, `WEBHOOK_LOG_RETENTION_DAYS`, `TE_BACKFILL_*`), or Access kill-switch vars. Operators relying only on `.env.example` may omit critical production configuration.
2. **`AUTH_USERS_JSON` format** is documented in `apps/api/src/env.ts` (lines 50–55), `.cursorrules`, and `DEPLOY.md` §6/§9 at the behavioral level; the **exact JSON shape** `[{ "email", "passwordHash" }]` and **hash format** (`pbkdf2$…`) are clearest in `env.ts` and `cookieAuth.ts`, not in `.env.example`.
3. **`AUTH_COOKIE_SECRET` rotation** is not spelled out as a procedure in `DEPLOY.md` (e.g. “put new secret → all existing cookies invalid → users re-login”). Behavior follows from HMAC verification in `cookieAuth.ts` (`verifyCookie`, lines 169–206).
4. **`FOLLOW_UP_BOSS_OWNER_API_KEY`** is used by `apps/api/scripts/register-webhooks.mjs` (lines 38–39) and mentioned in `DEPLOY.md` §11 troubleshooting; it is **not** part of `Env` in `env.ts` (script-only).

### `wrangler.toml` `[vars]` vs secrets

- **`apps/api/wrangler.toml`** (lines 18–31): Non-secret vars include `FUB_BASE_URL`, `FUB_X_SYSTEM`, monitoring/log/tz/environment, optional TE backfill tuning, Access placeholders, `TE_BACKFILL_SCHEDULED_ENABLED = "false"`.
- **Secrets** (`wrangler secret put`): Documented in `DEPLOY.md` §4 for FUB API keys; AI keys optional; production auth secrets described in §6/§9. Nothing in `[vars]` contradicts `env.ts`.

### Webhook signing

- **No separate `WEBHOOK_SECRET`**: Verification uses `FOLLOW_UP_BOSS_X_SYSTEM_KEY` and `FUB-Signature` (`apps/api/src/webhooks/verify.ts`, lines 53–75). Matches `DEPLOY.md` and `.env.example` notes.

### `APP_TZ` consistency

- Declared in `wrangler.toml` line 23 (`America/Denver`) and `env.ts` line 9.
- Used in services/routes: `apps/api/src/lib/buckets.ts` (comment line 38), `services/pace.ts` (line 64), `services/heatmap.ts` (line 66), `services/agent-pace.ts` (line 40), `services/communication-volume.ts` (line 18), `routes/stats.ts` (line 347), `routes/manager.ts` (multiple; e.g. lines 71, 161, 286, 393, 503, 661).
- **Inconsistency:** Several modules default to **`"UTC"`** when `APP_TZ` is missing (`pace.ts`, `heatmap.ts`, `agent-pace.ts`, `communication-volume.ts`, `stats.ts`), while **`manager.ts` and `d1.ts`** default to **`"America/Denver"`** (e.g. `manager.ts` line 71; `d1.ts` grep hits ~585, 606). In production, `wrangler.toml` always sets `APP_TZ`, so behavior aligns; a broken or empty binding would diverge between manager and ISA stats paths.

**Layer 1 summary:** Documentation is strong in `DEPLOY.md` for deploy flow and auth threat model; **`.env.example` is incomplete** relative to `env.ts` and Worker vars. **`APP_TZ` fallbacks differ by module** if unset.

---

## Layer 2 — Database schema integrity

### Migrations sequence

- Files under `apps/api/migrations/`: `0001` … `0013_manager_dashboard.sql` (13 files). Naming follows Wrangler’s numeric ledger convention.
- **Static verification only:** This audit did not execute `wrangler d1 migrations apply` against live or local D1. **No evidence** of sequence breakage in filenames or obvious duplicate version numbers.

### Schema vs code (`Db` / raw SQL)

- **`dashboard_counters`** is created in `0013_manager_dashboard.sql` (lines 33–37) but has **no writers** in `apps/api/src` (grep finds only migration + memory-bank). **Gap:** dead schema surface until implemented.
- **`hourly_stats`** is written from webhook paths (`d1.ts` increment helpers, used from `handlers.ts` / outcomes as documented elsewhere). Aligns with `0013`.
- Other core tables (`isas`, `leads`, `tag_events`, `tag_event_log`, `transfer_events`, `calls`, `webhook_log`, funnel tables, `isa_outbound_messages`, etc.) have corresponding migrations through `0012`/`0011`/`0013`.

### Foreign keys

- Migrations use `PRAGMA foreign_keys = ON` (e.g. `0001_init.sql` line 5, `0013_manager_dashboard.sql` line 4).
- **D1 / SQLite:** FK enforcement depends on engine behavior; Cloudflare documents D1 as SQLite-compatible. **Risk:** treat FKs as **documentation + migration discipline**, not a guarantee of runtime enforcement in every edge case—consistent with SQLite practice.

### Indexes vs query patterns

- `0001_init.sql` defines indexes on `tag_events`, `transfer_events`, `calls`, `webhook_log` (including partial unique `uq_webhook_log_event_id`, lines 92–93).
- Later migrations add indexes for funnel/outbound/manager tables (see `0011`, `0012`, `0013`).
- **Full column-by-column audit of every `WHERE` in `d1.ts` was not performed**; no obvious “table scan only” smoking gun was required for this report. **Residual risk:** hot paths under new manager queries should be profiled under production data volume.

### `isas.active`

- KPI/chart paths use `requireActiveIsa` / `isas.active = 1` via `tag-events-log.ts` (e.g. lines 143, 181–182, 362).
- **Manager leaderboard** explicitly joins `isas i … AND i.active = 1` (`routes/manager.ts`, lines 173–174).
- **Manager `/overview` transfer count** uses `transfer_events` **without** ISA/active filter (lines 108–113)—by design for raw counts but **not** the same cohort as ISA KPI “successful” counts.

### Nullable columns / `SELECT *`

- Worker code generally selects explicit columns in route/service queries; `Db` methods use typed `first()`/`all()` with explicit SQL. **No systematic `SELECT *` anti-pattern** was flagged in reviewed routes.

**Layer 2 summary:** Migration chain appears coherent; **`dashboard_counters` is unused**; **manager overview transfers** are not filtered by `active` ISA (may or may not be intended).

---

## Layer 3 — Webhook pipeline health

### Events registered vs handled

`apps/api/scripts/register-webhooks.mjs` `TARGET_EVENTS` (lines 50–61) matches `apps/api/src/index.ts` POST routes (lines 61–70):

| FUB event | Worker path | Handler module |
|-----------|-------------|----------------|
| `peopleTagsCreated` | `/webhooks/peopleTagsCreated` | `webhooks/handlers.ts` |
| `peopleUpdated` | `/webhooks/peopleUpdated` | `handlers.ts` |
| `callsCreated` | `/webhooks/callsCreated` | `handlers.ts` |
| `emailsCreated` | `/webhooks/emailsCreated` | `handlers-comms.ts` |
| `textMessagesCreated` | `/webhooks/textMessagesCreated` | `handlers-comms.ts` |
| `appointmentsCreated` / `Updated` | matching paths | `handlers-outcomes.ts` |
| `dealsCreated` / `Updated` | matching paths | `handlers-outcomes.ts` |
| `peopleStageUpdated` | `/webhooks/peopleStageUpdated` | `handlers-outcomes.ts` |

**No subscribed events without handlers** in the script vs router pairing.

### Signature verification

- `readSignedPayload` (`handlers.ts`, lines 42–73): In **`production`**, invalid signature → **401** (`invalid_signature`). Development bypass when `ENVIRONMENT !== "production"` (same pattern duplicated in `handlers-outcomes.ts`, lines 39–71).
- Matches `.cursorrules` / `DEPLOY.md`.

### Deduplication & `webhook_log`

- `Db.logWebhook` (`services/d1.ts`, lines 11–35): If `event_id` present, **SELECT** existing `(event, event_id)`; **unique partial index** on `webhook_log` (`0001_init.sql`, lines 92–93).
- **Gap:** If FUB sends **`eventId` absent or null**, dedup relies only on insert behavior—**retries could duplicate processing** (no unique key on nullable `event_id` path). Production payloads typically include `eventId`; risk is **medium-low**.

### HTTP status vs “always 200”

- Invalid JSON / event mismatch: **400** (`handlers.ts`, lines 62–70).
- Invalid signature (prod): **401**.
- Successful parse after dedup: **200** `{ ok: true, deduplicated: true }`.
- After processing: **200** with `settleAll` counts; **per-id failures do not change HTTP status** (failed counted in JSON)—matches operational desire to avoid FUB retry storms for partial failures.
- **If `logWebhook` INSERT throws** before processing, the handler can **500** (not reviewed with a thrown-path test, but no inner try/catch around `logWebhook` in `handlePeopleTagsCreated`, lines 84–89).

### Synchronous FUB API before response (**material finding**)

- **`peopleTagsCreated` → `processPersonTagsChange`** (`handlers.ts`, lines 97–99, 104–112): **`await fub.getPerson(fubPersonId)`** runs **before** the webhook HTTP response completes.
- **`peopleUpdated` → `maybeResolveTransfer`**: Always fetches person when monitoring rows exist (lines 237–249); optional fetch when no monitor (with `.catch(() => null)` only in no-monitor branch).
- **`callsCreated` → `ingestCall`**: **`await fub.getCall(callId)`** (lines 357–358, 369).
- **`handlers-comms.ts`**: **`getEvent` / `getTextMessage`** inside ingest (lines 55–72, 75–92).
- **`handlers-outcomes.ts`**: **`getAppointment` / `getDeal`** per resource (e.g. `ingestAppointment`, lines 101–107); **`peopleStageUpdated`** may call **`getPerson`** (lines 290–297).

**Implication:** Webhook latency and reliability are **coupled to FUB API availability** and rate limits. This contradicts the audit criterion “no synchronous FUB before respond” for several high-volume events.

### Idempotent D1 writes (examples)

- **`isa_outbound_messages`:** `ON CONFLICT(channel, fub_resource_id) DO UPDATE` (`d1.ts`, lines 633–640).
- **`tag_event_log`:** Partial unique index on `(tag, fub_person_id, event_id)` where `event_id` not null (documented in `handlers.ts` comments, lines 128–133).
- **`calls`:** Primary key `fub_call_id` (`0001_init.sql`, line 64).

**Layer 3 summary:** Registration and handlers align; **signature verification is correct**; **dedup is strong when `eventId` is present**; **multiple handlers block on outbound FUB REST calls** before returning 200.

---

## Layer 4 — API endpoint inventory

### Routes mounted from `index.ts`

**Public (no `cookieGuard`):**

| Method | Path | Notes |
|--------|------|--------|
| GET | `/` | Service metadata (`index.ts`, lines 43–49) |
| GET | `/healthz` | D1 ping (`index.ts`, lines 52–58) |
| POST | `/webhooks/*` | Eight webhook paths (`index.ts`, lines 61–70) |
| POST | `/api/auth/login` | Before guard (`index.ts`, line 72) |
| POST | `/api/auth/logout` | Line 73 |
| GET | `/api/auth/me` | Line 74 |

**Under `/api/*` after `accessGuard` + `cookieGuard`** (when production + secrets set): routes mounted at lines 112–117:

- `/api/stats/*` → `routes/stats.ts`
- `/api/isas/*` → `routes/isas.ts`
- `/api/events/*` → `routes/events.ts`
- `/api/ai/*` → `routes/ai.ts`
- `/api/admin/*` → `routes/admin.ts`
- `/api/settings/*` → `routes/settings.ts`
- `/api/manager/*` → `routes/manager.ts`

### HTTP verbs (representative grep from `routes/`)

- **`stats.ts`:** GET summary, leaderboard, communication-volume, isa-outcomes, qa-summary, transfer-events, export CSV, transfers, pace, hourly-heatmap, transfer-handoff-funnel (+ cohort), reconciliation, tags; PATCH transfer QA (`grep` matches ~288–1056 region).
- **`admin.ts`:** POST reconcile-tags, backfill-transfer-events-from-log; GET validation, diagnostics, funnel-warnings, funnel-maps; PUT funnel-map slices (`grep` matches ~41–375).
- **`isas.ts`:** GET `/`, PUT `/:id`, POST `/sync`.
- **`events.ts`:** GET `/recent` with capped `limit` (≤200, `events.ts` line 8).
- **`settings.ts`:** GET `/`, PUT `/`.
- **`ai.ts`:** GET `/health`, POST `/edge/chat`, POST `/gateway/chat`.
- **`manager.ts`:** GET overview, leaderboard, funnel, channels, hourly, sources; POST `infer-appointments`.

### Parameterization & bounds

- Routes overwhelmingly use **bound parameters** via `DB.prepare().bind()`.
- **Limits:** e.g. `transfer-events` list capped at **200** (`stats.ts`, line 697); export CSV uses same loader without numeric limit in signature—**bounded by date range + data volume** (potential large responses for wide ranges).
- **Range clamping:** `clampRange` used in stats filters (`stats.ts`, line 81).

### Orphan / unused HTTP surfaces

- **`GET /api/stats/tags`** (`stats.ts`, lines 744–746): **No** references in `apps/web` (grep for `/stats/tags` / `api.tags`). **Orphan** relative to current SPA (may still be useful for tooling).
- **`GET /api/stats/transfers`:** Still defined (`stats.ts` ~288+); **frontend `api.ts` has no `transfers` client** (removed per project history). **Orphan** for dashboard UI.
- **`GET /api/stats/isa-outcomes`:** Implemented (`stats.ts` ~630+); **no** `apps/web` consumer found. **Orphan** for SPA.
- **`/api/ai/*`:** **No** `apps/web` usage found. **Orphan** for current dashboard (intentional experimental surface).

### Frontend vs backend mismatches

- No **`fetch` paths** in `apps/web/src` were found that reference non-existent routes; **`api.ts`** aligns with mounted routers for dashboard features.

**Layer 4 summary:** Inventory is consistent; several **read-only stats/AI routes have no SPA caller**.

---

## Layer 5 — Authentication & authorization

### `cookieGuard` placement

- `app.use("/api/*", …)` applies **`accessGuard`** then **`cookieGuard`** (`index.ts`, lines 78–111).
- Auth routes are registered **before** these middlewares (lines 72–74), so login/logout/me stay reachable.

### `cookieGuard` behavior (`cookieAuth.ts`, lines 269–287)

- **Non-production (`ENVIRONMENT !== "production"`):** Guard **passes through**—no cookie required (line 271–273).
- **Production without `AUTH_COOKIE_SECRET` or `AUTH_USERS_JSON`:** Guard **self-disables** (lines 275–279)—`/api/*` **wide open** except webhook/auth routes; boot warning in `index.ts` (lines 89–96).

### Login / logout

- **Login:** `loginHandler` sets HttpOnly `Secure` `SameSite=Lax` cookie (`cookieAuth.ts`, lines 250–254, 324–326); returns JSON `{ email }`.
- **Logout:** `clearAuthCookie` with `Max-Age=0` (`cookieAuth.ts`, lines 257–261, 330–332)—**destructive** as expected.

### Sensitive data without auth

- **`/` and `/healthz`:** Public—acceptable (health check; minimal metadata).
- **Webhooks:** Public URLs—**signature** is the control.
- **Production with auth disabled:** Entire `/api/*` surface—including admin reconcile, settings, funnel maps—is **same privilege as any anonymous caller**.

### Admin-only vs “any logged-in user”

- **No role model** in `AUTH_USERS_JSON` (`cookieAuth.ts` `findUser`, lines 213–236): **every authenticated user** may call **`/api/admin/*`**, **`PUT /api/settings`**, **`POST /api/isas/sync`**, manager inference, etc.

**Layer 5 summary:** Cookie auth matches documented kill-switch design; **no RBAC**—single shared dashboard operator tier.

---

## Layer 6 — Frontend data pipeline

### Dashboard widgets (`Dashboard.tsx`) → API → data lineage (abbrev.)

| Widget / area | API (`apps/web/src/lib/api.ts`) | Primary D1 / logic | Webhook / source |
|---------------|----------------------------------|--------------------|------------------|
| KPI strip | `api.summary` → `/api/stats/summary` | `tag_event_log` via `tag-events-log.ts` | `peopleTagsCreated` (+ log append rules) |
| ISA leaderboard | `api.leaderboard` | `tag_event_log` + roster | Same |
| Agent leaderboard | Embedded in leaderboard response | `transfer_events`, `tag_event_log`, TE resolution | Tags + `peopleUpdated` resolution |
| Transfer table / QA | `api.transferEvents`, `api.updateTransferQaStatus`, `api.qaSummary` | `transfer_events`, calls | `peopleTagsCreated`, monitoring sweep |
| Pace chart | `api.pace` | `tag_event_log`, settings | Tags |
| Hourly heatmap | `api.hourlyHeatmap` | `tag_event_log` | Tags |
| Transfer/handoff funnel | `api.transferHandoffFunnel`, cohort, diagnostics, warnings | funnel tables + maps | Multiple (`appointments*`, `deals*`, `peopleStageUpdated`, tags, calls) |
| Communication volume | `api.communicationVolume` | `isa_outbound_messages`, calls | `emailsCreated`, `textMessagesCreated`, calls |
| Reconciliation / validation | `api.reconciliation`, `api.validation` | Mixed TE + log | N/A (derived) |
| Live feed | `api.recentEvents` | `tag_events` / joins | Tags |

### Cookies

- **`FETCH_OPTS`** sets `credentials: "include"` (`api.ts`, lines 29–32, 58–71).

### Errors & loading

- **`Dashboard.tsx`:** `loading`, `paceLoading`, `error` state (lines 99–101, and effects in file); uses `getErrorMessage` (`Dashboard.tsx`, line 18).
- **Widgets:** Many components implement local loading/error (e.g. `HourlyHeatmap.tsx`, `IsaCommunicationVolume.tsx`). **401:** Typically surfaces as thrown `Error` from `api.ts`; **`AuthGate`** handles session (`AuthGate.tsx` + `api.auth.me`).
- **Partial failure:** Batch dashboard fetch may show **mixed** “some sections loaded”—behavior depends per widget; not uniformly centralized.

**Layer 6 summary:** Pipeline mapping is coherent; **`credentials: 'include'`** is correct; **error UX varies by widget**.

---

## Layer 7 — Cron jobs & background tasks

### `wrangler.toml` (`[triggers] crons`, line 43)

- **`* * * * *`** — every minute: **`sweepMonitoring`** always (`index.ts`, lines 132–136); **`sweepFunnelOutcomes`** when `scheduledTime` UTC minute === **7** (lines 138–148).
- **`0 12 * * *` UTC** — **`runScheduledTeBackfill`** (`index.ts`, lines 123–129); constant in `cron/backfillTransferEventsScheduled.ts` line 5 must stay aligned.

### Overlap / serialization

- **No distributed lock** between cron invocations. Cloudflare typically avoids duplicate scheduled runs per slot, but **minute cron + long `waitUntil`** could overlap under anomaly—**not guarded** in code.

### `TE_BACKFILL_SCHEDULED_ENABLED`

- Default **`"false"`** in `wrangler.toml` line 29.
- Backfill skips unless **`"true"`** (`backfillTransferEventsScheduled.ts`, lines 48–56).
- **Whether to enable:** Operational choice—enabling improves TE parity vs KPI without FUB quota (`DEPLOY.md` § scheduled TE backfill). **No code defect** in keeping `false` until verified.

### Idempotency

- **`sweepMonitoring`:** Re-fetches person state; resolves or advances checks—generally safe to repeat.
- **`sweepFunnelOutcomes`:** Bounded delta sync—designed to catch up (`index.ts` comment lines 138–142).
- **`runScheduledTeBackfill`:** Uses `backfillTransferEventsFromTagLog` with insert caps—**idempotent-oriented** (dry-run path documented elsewhere).

**Layer 7 summary:** Cron wiring matches implementation; **TE backfill intentionally off by default**; **no explicit mutex** for overlapping executions.

---

## Layer 8 — Charts, visuals & derived metrics

### API vs UI math

- **ISA pace / badges:** Shared **`packages/shared/src/performance-chart-math.ts`** consumed by API validation copy and web chart—**aligned by design**.
- **Heatmap:** Server buckets in `APP_TZ`; UI displays subset 8–20 (`HourlyHeatmap.tsx`, lines 17–24)—documented in component comments.
- **Manager `connect_rate_percent`:** `(conversations / dials) * 100` with conversations = outbound calls duration ≥ 60 (`manager.ts`, lines 99–106, 149–150). **Different cohort** than ISA “successful transfer” KPIs—**not a bug** but managers must not compare raw numbers 1:1 without reading definitions.

### Magic numbers

- Manager queries embed thresholds (**60** seconds for conversation, work hours **8–18**, etc.—e.g. `manager.ts` lines 102–103, `workHourBuckets` lines 58–61). Some overlap with settings elsewhere (`minCallDurationSeconds` for funnel)—**partial duplication** risk if product wants single tunable source.

### Recharts `ResponsiveContainer`

- **`TransferPaceChart.tsx`:** Uses `ResponsiveContainer` (lines 256, 438 per grep).
- **`ManagerDashboard.tsx`:** Uses `ResponsiveContainer` for charts (grep hits ~689+).
- **`TransferHandoffFunnel.tsx`, `Leaderboard.tsx`, `TrendSparkline.tsx`:** **Custom SVG / polyline**—**no** `ResponsiveContainer` (acceptable by design; sparkline uses fixed width/height defaults).

**Layer 8 summary:** Core ISA visuals match shared math; **manager metrics use separate SQL definitions**; **not all visuals use Recharts**—only those that use Recharts use `ResponsiveContainer` where applicable.

---

## Layer 9 — Deployment & build integrity

| Check | Result |
|-------|--------|
| `npm run typecheck` (root) | **Passed** (2026-05-04) |
| `npm run build:web` | **Passed** (Vite build; chunk size warning only) |
| `apps/api` “build” script | **No separate production build**—`typecheck` + `wrangler deploy` bundle `src/index.ts` |
| Cross-imports `apps/web` ↔ `apps/api` | **None**; shared code via `@fub-isa/shared` |
| `_redirects` | Proxies `/api/*`, `/webhooks/*`, `/healthz` to Workers URL; SPA fallback `/*` → `/index.html` (`apps/web/public/_redirects`)—matches `DEPLOY.md` §8 |

**Layer 9 summary:** **No issues found** for TypeScript/build/monorepo boundaries at audit time.

---

## Layer 10 — Risk register

| Risk | Severity | Location | Mitigation |
|------|----------|----------|------------|
| Webhook handlers **await FUB REST** (`getPerson`, `getCall`, `getEvent`, etc.) before HTTP 200—latency, timeouts, rate limits | **High** (operational) | `handlers.ts` `processPersonTagsChange` (~112), `ingestCall` (~369); `handlers-comms.ts` (~57–77); `handlers-outcomes.ts` (`ingestAppointment`, `ingestDeal`, `peopleStageUpdated`) | Queue + async worker pattern; or tolerate slower webhooks and monitor FUB SLOs |
| **`eventId` missing** → weaker webhook dedup | **Medium** | `d1.ts` `logWebhook` (~17–24); `webhook_log` uniqueness only when `event_id` NOT NULL (`0001_init.sql` ~92–93) | Confirm FUB always sends `eventId`; add secondary dedup if needed |
| **`logWebhook` failure** → possible **500** before per-resource `settleAll` | **Medium** | All handlers call `logWebhook` without local try/catch | Wrap logging in try/catch + metrics; treat log as best-effort |
| **Production auth kill-switch** → `/api/*` public | **High** (if accidental) | `cookieAuth.ts` `cookieGuard` (~275–279); `index.ts` warnings (~89–96) | Always set `AUTH_*` secrets in prod; monitor boot logs |
| **No RBAC** — any logged-in user is “admin” | **Medium** (org policy) | All `/api/admin/*`, settings, sync | Add roles in future auth revision (`v2-password-reset-plan.md` deferred) |
| **`dashboard_counters` table unused** | **Low** | `0013_manager_dashboard.sql` (~33–37) | Implement writers or drop in a future migration |
| **`APP_TZ` fallback mismatch** (`UTC` vs `America/Denver`) if misconfigured | **Low** | `pace.ts`, `heatmap.ts`, vs `manager.ts` | Keep `APP_TZ` in `[vars]`; unify fallback constants |
| **Manager overview `transfers` count** ≠ ISA KPI “successful” semantics | **Low** (interpretation) | `manager.ts` (~108–113) | Document in UI/help copy |
| Cron jobs **without mutex** | **Low** | `index.ts` `scheduled` | Accept platform semantics; add guard if double-runs observed |
| **Orphan HTTP routes** (`/api/stats/tags`, `/api/stats/transfers`, `/api/stats/isa-outcomes`, `/api/ai/*`) | **Low** (attack surface / confusion) | `stats.ts`, `ai.ts` | Remove or gate if unused; or document as internal-only |

---

## Appendix — Files explicitly reviewed

- `apps/api/src/**/*.ts` (all 45 TS files enumerated via workspace glob)
- `apps/web/src/**/*.tsx`, `*.ts` (components, pages, hooks, lib—including `api.ts`, `AuthGate`, major dashboard pages)
- `packages/shared/src/**/*`
- `apps/api/migrations/*.sql` (all 13 files)
- `apps/api/wrangler.toml`
- `apps/web/package.json`, `apps/api/package.json`
- `apps/web/public/_redirects`
- `apps/api/scripts/register-webhooks.mjs`
- `DEPLOY.md`, `.cursorrules`, `.env.example`, `apps/web/.env.example`

---

*End of audit report.*
