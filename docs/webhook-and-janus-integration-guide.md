# Webhook and Janus integration guide

**Codename:** Hephaestus  
**Audience:** Engineers, operators, and the Janus extension team integrating with the ISA Live Transfer Dashboard.

This document is the **canonical integration reference** for the two inbound data channels on the Cloudflare Worker:

1. **Follow Up Boss (FUB) webhooks** — platform-signed events at `/webhooks/*` that drive the ISA dashboard (tags, transfers, funnel, comms volume).
2. **Janus extension sync** — per-ISA Bearer-authenticated session snapshots at `POST /api/janus/sync` (extension **v1.12.1**, frozen contract).

For operator-only steps (Manage Janus UI, issuing keys), see [Manage Janus — operator user guide](manage-janus-user-guide.md). For deploy commands and secrets, see [DEPLOY.md](../DEPLOY.md).

---

## Table of contents

1. [System overview](#1-system-overview)
2. [Production URLs](#2-production-urls)
3. [Part A — Follow Up Boss webhooks](#part-a--follow-up-boss-webhooks)
4. [Part B — Janus extension sync](#part-b--janus-extension-sync)
5. [Auth and security comparison](#5-auth-and-security-comparison)
6. [Deployment and verification checklist](#6-deployment-and-verification-checklist)
7. [Troubleshooting](#7-troubleshooting)
8. [Related documentation](#8-related-documentation)

---

## 1. System overview

The Hephaestus Worker (`fub-isa-api`) is the single runtime that accepts both integration types. They are **independent**: FUB never calls Janus routes, and the Janus extension does not use FUB webhook signing.

```mermaid
flowchart LR
  subgraph fub [Follow Up Boss]
    FUBAPI[FUB REST API]
    FUBWH[FUB Webhook delivery]
  end
  subgraph janus [Janus Chrome extension]
    JEXT[MV3 service worker]
  end
  subgraph cf [Cloudflare Worker]
    WH["/webhooks/*\nHMAC verify"]
    SYNC["POST /api/janus/sync\nBearer verify"]
    API["/api/*\nCookie auth"]
    D1[(D1)]
  end
  subgraph spa [ISA dashboard SPA]
    WEB[Pages + React]
  end
  FUBWH -->|POST signed JSON| WH
  JEXT -->|POST snapshot JSON| SYNC
  WH --> D1
  SYNC --> D1
  WEB -->|credentials include| API
  API --> D1
  WH -.->|optional GET person/event| FUBAPI
```

| Channel | Path prefix | Who calls it | Auth | Primary D1 outcome |
|---------|-------------|--------------|------|------------------|
| FUB webhooks | `/webhooks/{event}` | FUB servers | `FUB-Signature` (HMAC) | Leads, tags, transfers, funnel, outbound comms |
| Janus sync | `/api/janus/sync` | Chrome extension per ISA | `Authorization: Bearer` | Session metrics snapshots |
| Dashboard API | `/api/*` | Browser (SPA) | HttpOnly `auth` cookie | Reads stats, admin Janus agents |

**Naming note:** In Janus extension Settings, the field **Dashboard Webhook URL** points at `POST /api/janus/sync`. That is **not** a FUB webhook and is **not** signed with `FUB-Signature`. It is the Janus **sync ingest URL**.

---

## 2. Production URLs

| Surface | URL | Used for |
|---------|-----|----------|
| Worker (direct) | `https://fub-isa-api.tpg-cloudflare.workers.dev` | **FUB webhook registration** (§7 in DEPLOY.md), health checks |
| SPA + same-origin API | `https://isa-web.theperry.group` | Dashboard login, `/api/*`, Janus sync via `/api/janus/sync` |
| Pages preview | `https://fub-isa-web.pages.dev` | Preview SPA; `_redirects` proxies `/api/*` to Worker |

**FUB subscriptions** must target the **Worker hostname** (`WORKER_URL`), not the Pages hostname. Example:

`https://fub-isa-api.tpg-cloudflare.workers.dev/webhooks/peopleTagsCreated`

**Janus sync** should use the **same-origin** URL on the SPA host (recommended):

`https://isa-web.theperry.group/api/janus/sync`

Fallback (direct Worker): `https://fub-isa-api.tpg-cloudflare.workers.dev/api/janus/sync`

---

## Part A — Follow Up Boss webhooks

### A.1 Purpose

FUB pushes resource-change notifications to the Worker. Handlers parse each payload, optionally fetch full resources from the FUB REST API, and upsert rows in D1. That data powers:

- Live activity feed, ISA pace charts, transfer events
- Manager dashboard hourly stats and KPIs
- Transfer / handoff funnel (appointments, deals, stage changes)
- ISA communication volume (outbound email/SMS counts)
- Lead and tag attribution for active ISAs

Janus session metrics **do not** replace FUB webhooks; they are additive.

### A.2 Register subscriptions

Registration is **operator/script-only**. FUB’s `/webhooks` API requires an **account-owner** API key.

From `apps/api`:

```bash
cd apps/api
WORKER_URL=https://fub-isa-api.tpg-cloudflare.workers.dev npm run register:webhooks
```

The script [`apps/api/scripts/register-webhooks.mjs`](../apps/api/scripts/register-webhooks.mjs):

- Reads `FOLLOW_UP_BOSS_OWNER_API_KEY` (preferred) or `FOLLOW_UP_BOSS_API_KEY`, plus `FOLLOW_UP_BOSS_X_SYSTEM_KEY`, from `.dev.vars` / `.env` / shell.
- For each event below, ensures exactly one subscription URL under `WORKER_URL`; deletes stale duplicates.

**Required environment (script):**

| Variable | Purpose |
|----------|---------|
| `WORKER_URL` | Base Worker URL (no trailing path) |
| `FOLLOW_UP_BOSS_OWNER_API_KEY` | Owner key for `/webhooks` admin (recommended) |
| `FOLLOW_UP_BOSS_X_SYSTEM_KEY` | Signing key (same as Worker secret) |
| `FOLLOW_UP_BOSS_X_SYSTEM` | Optional; defaults in script if unset |

Runtime Worker calls use a **sub-user** API key (`FOLLOW_UP_BOSS_API_KEY` secret). Do not commit keys.

### A.3 Subscribed events

| FUB `event` | Worker route | Handler module | Main effect |
|-------------|--------------|----------------|-------------|
| `peopleTagsCreated` | `POST /webhooks/peopleTagsCreated` | `handlers.ts` | ISA tag adds/removes, `tag_events`, `tag_event_log`, transfer detection |
| `peopleUpdated` | `POST /webhooks/peopleUpdated` | `handlers.ts` | Lead upsert, assignment changes, `lead_assignments` |
| `callsCreated` | `POST /webhooks/callsCreated` | `handlers.ts` | Outbound call stats, first-call timing, hourly buckets |
| `emailsCreated` | `POST /webhooks/emailsCreated` | `handlers-comms.ts` | `isa_outbound_messages` (email) |
| `textMessagesCreated` | `POST /webhooks/textMessagesCreated` | `handlers-comms.ts` | `isa_outbound_messages` (SMS) |
| `appointmentsCreated` | `POST /webhooks/appointmentsCreated` | `handlers-outcomes.ts` | Funnel / appointment ingest |
| `appointmentsUpdated` | `POST /webhooks/appointmentsUpdated` | `handlers-outcomes.ts` | Funnel / appointment updates |
| `dealsCreated` | `POST /webhooks/dealsCreated` | `handlers-outcomes.ts` | Deal funnel ingest |
| `dealsUpdated` | `POST /webhooks/dealsUpdated` | `handlers-outcomes.ts` | Deal funnel updates |
| `peopleStageUpdated` | `POST /webhooks/peopleStageUpdated` | `handlers-outcomes.ts` | Stage history for funnel |

**Migrations:** Core tables from `0001` onward; communication volume needs `0012`; funnel outcomes need `0011`. Apply with `npm run migrate:remote` before relying on new event types (see [DEPLOY.md](../DEPLOY.md)).

### A.4 Signature verification

FUB signs the **raw JSON body** per [FUB webhooks guide](https://docs.followupboss.com/reference/webhooks-guide):

```
digest = HMAC-SHA256(key = X-System-Key, message = base64(rawBody))
FUB-Signature: <lowercase hex digest>
```

Implementation: [`apps/api/src/webhooks/verify.ts`](../apps/api/src/webhooks/verify.ts).

| Rule | Behavior |
|------|----------|
| Signing material | Worker secret `FOLLOW_UP_BOSS_X_SYSTEM_KEY` — **not** a separate `FOLLOW_UP_BOSS_WEBHOOK_SECRET` |
| Production | `ENVIRONMENT=production` → invalid/missing signature → **401** `invalid_signature` |
| Local dev | `ENVIRONMENT=development` in `apps/api/.dev.vars` → signature check **skipped** (still logged) |
| Cookie auth | **Not** applied to `/webhooks/*` |

ADR: [0002-fub-webhook-signing.md](adr/0002-fub-webhook-signing.md).

### A.5 Request and response contract

**Request:** `POST` with JSON body. Handlers accept signature headers:

- `FUB-Signature` (canonical)
- `fub-signature`, `X-FUB-Signature`, `x-fub-signature` (fallbacks)

Typical FUB payload fields used by handlers:

- `event` — must match route expectation or **400** `event_mismatch`
- `eventId` — deduplication key in webhook log
- `eventCreated` — ISO timestamp for processing order
- `resourceIds` — array of person/appointment/deal IDs to fan out

**Success responses (returned quickly; work often deferred):**

| Response | Meaning |
|----------|---------|
| `{ "ok": true, "queued": true }` | Accepted; per-resource work runs in `waitUntil` |
| `{ "ok": true, "deduplicated": true }` | Duplicate `eventId` already logged |

**Error responses:**

| Status | `error` | Cause |
|--------|---------|-------|
| 401 | `invalid_signature` | Production + bad/missing HMAC |
| 400 | `invalid_json` | Body not JSON |
| 400 | `event_mismatch` | `event` field ≠ route |

Heavy per-ID work uses `Promise.allSettled` (or limited concurrency via `WEBHOOK_SETTLE_CONCURRENCY`) so one bad resource does not fail the batch.

### A.6 Local testing

1. `wrangler dev` with `ENVIRONMENT=development`.
2. POST sample payloads to `http://127.0.0.1:8787/webhooks/...` without a signature.
3. Use [`apps/api/scripts/smoke-funnel-webhooks.mjs`](../apps/api/scripts/smoke-funnel-webhooks.mjs) for funnel routes against a deployed Worker (with valid signature in production).

### A.7 Safety nets (cron)

Webhook delivery can be missed. Scheduled jobs partially backfill:

| Cron | Job | Role |
|------|-----|------|
| Hourly | `sweepFunnelOutcomes` | Delta list against FUB appointments/deals |
| Daily (noon UTC) | `runJanusRetention` | Prune Janus **audit/history** only (30 days) |
| Other | `sweepMonitoring`, speed-leads sync, TE backfill | Operational; see DEPLOY.md §12 |

---

## Part B — Janus extension sync

### B.1 Purpose and scope (shipped vs planned)

**Shipped (this guide):** Extension **v1.12.1** posts **session metric snapshots** about once per minute while an ISA session is active. Data lands in D1 tables from migration [`0020_janus_ingest.sql`](../apps/api/migrations/0020_janus_ingest.sql).

**Not shipped on the Worker:** Disposition enforcement endpoints described in [readme-janus-extension.md](readme-janus-extension.md) (`/api/janus/disposition`, `/session`, `/compliance-check`, etc.) are a **future** spec. Do not implement clients against those paths unless they appear in `apps/api/src/janus/router.ts`.

### B.2 Credential model

| Credential | Scope | How issued |
|------------|-------|------------|
| **Dashboard Webhook URL** | Team-wide sync endpoint | Copy from Manage Janus setup card or §2 above |
| **Dashboard Sync Key** | One ISA | Create or rotate on [Manage Janus](manage-janus-user-guide.md) (`/manage-janus`) |

Keys are stored as **SHA-256 hex hashes** in `janus_agent_keys`. Plaintext format: `janus_<random>` (prefix = first 12 chars for display). Plaintext is returned **only** on create/rotate.

**No ISA self-service:** ISAs must not use the dashboard to mint keys.

### B.3 Mount order and auth (critical)

In [`apps/api/src/index.ts`](../apps/api/src/index.ts):

1. `app.route("/api/janus", janusRouter)` is registered **before** `app.use("/api/*", cookieGuard)`.
2. `POST /api/janus/sync` uses **Bearer only** (Chrome MV3 cannot send HttpOnly cookies cross-origin).
3. `/api/janus/agents*` re-applies `cookieGuard` inside the Janus router.
4. `GET /api/agents/*` read routes mount **after** global `cookieGuard`.

Decision log: [memory-bank/decisions.md](../memory-bank/decisions.md) (2026-05-20 Janus ingest).

### B.3.1 Janus extension v1.14.0 (receiver unchanged)

The Worker wire contract is unchanged from v1.13.0. Janus v1.14.0 only adds client-side UX that reads fields we already return.

| Topic | Hephaestus behavior |
|-------|---------------------|
| **200 body** | `{ "ok": true, "agentId": "<string>", "syncTimestamp": <number> }` — camelCase, matches Janus v1.14 Verify UI |
| **Verify Connection probe** | Accepted: `status: "not_started"`, all-zero counters, `log: []` (Vitest-locked) |
| **Verify storage** | **Stored** in `janus_snapshots_latest`, `janus_snapshots_history`, and `last_seen_at` (heartbeat). Idempotent on `(agent_id, syncTimestamp)`. May appear in Manage Janus “Syncing today” with **0 dials** until a real session syncs |
| **Verify vs active session** | A Verify click **overwrites** `latest` with zeros if sent during an active session; use Verify during setup, or wait ~1 min for the next real snapshot |
| **400 errors** | `{ "ok": false, "error": "validation_failed", "details": ["…"] }` — short, field-specific strings (operator-visible in Janus) |
| **401 errors** | `{ "ok": false, "error": "unauthorized" }` — no `details`. After **3 consecutive 401s** Janus shows a sticky “paste new key” toast (~3 min at 1/min cadence); deliver rotated keys promptly |
| **Retries (client)** | Janus: 4 attempts, 1s / 4s / 16s backoff on 5xx / 408 / 429 only (receiver unchanged) |

No separate `POST /api/janus/ping` — Verify uses the same `/sync` path.

### B.4 Sync endpoint — `POST /api/janus/sync`

**URL:** See [§2 Production URLs](#2-production-urls) (prefer same-origin on `isa-web.theperry.group`).

**Headers:**

```http
Content-Type: application/json
Authorization: Bearer janus_<plaintext-from-create-or-rotate>
```

**Body:** JSON matching `JanusSyncPayload` in [`packages/shared/src/janus.ts`](../packages/shared/src/janus.ts). Example fixture: [`apps/api/src/janus/__fixtures__/sample-payload.json`](../apps/api/src/janus/__fixtures__/sample-payload.json).

**Success — HTTP 200:**

```json
{
  "ok": true,
  "agentId": "agent_…",
  "syncTimestamp": 1747776123456
}
```

**Validation failure — HTTP 400:**

```json
{
  "ok": false,
  "error": "validation_failed",
  "details": ["…"]
}
```

**Unauthorized — HTTP 401** (generic, no leak of prefix match):

```json
{
  "ok": false,
  "error": "unauthorized"
}
```

**Limits:**

- Max body **32 KiB** before parse.
- `log` array max **15** entries (extension-enforced; server validates).

**Server behavior:**

1. Bearer middleware resolves active agent + key hash (timing-safe).
2. Validate frozen v1.12.1 schema ([`validate.ts`](../apps/api/src/janus/validate.ts)).
3. **Synchronously** upsert `janus_snapshots_latest` (SPA polls see new data immediately).
4. **After response** (`waitUntil`): insert history row (`INSERT OR IGNORE` on `(agent_id, sync_timestamp)`), touch `last_seen_at`, append `janus_sync_log`.

**Retries:** Safe to retry the same `syncTimestamp` — history insert is idempotent; latest row is upserted.

### B.5 Payload schema (frozen v1.12.1)

Top-level fields (all required unless noted):

| Field | Type | Notes |
|-------|------|-------|
| `subdomain` | string | FUB org hint; **not** used for auth |
| `syncTimestamp` | integer | Unix **ms**; extension clock |
| `status` | enum | `not_started` \| `active` \| `paused` |
| `elapsedMs` | int ≥ 0 | Session elapsed |
| `totalTouched` | int ≥ 0 | Leads touched |
| `dials` | int ≥ 0 | Aggregated dial count |
| `transfers` | int ≥ 0 | `transferOk + handoff` |
| `recycled`, `agentBusy`, `transferFailed` | int ≥ 0 | Mirrors lead buckets |
| `connectRate`, `transferRate` | int 0–100 | Percent integers |
| `dialsPerHour` | number | Non-negative |
| `leads` | object | Seven non-negative ints: `viewed`, `working`, `recycled`, `transferOk`, `agentBusy`, `transferFailed`, `handoff` |
| `log` | array ≤ 15 | Newest-first activity rows |

Each `log[]` entry:

| Field | Type | Notes |
|-------|------|-------|
| `time` | int ms | |
| `leadName` | string | May be `"Unknown"` |
| `leadId` | string | FUB person id as string |
| `action` | enum | `Viewed`, `Working`, `Recycle`, `Transfer OK`, `Agent Busy`, `Failed`, `Handoff` |
| `rawTag` | string | Canonical FUB tag, e.g. `ISA-WORKING` |

Tag semantics align with [`packages/shared`](../packages/shared) ISA tag constants and [ISA tags user guide](readme-isa-tags.md).

### B.6 Admin API (cookie auth)

All require a valid dashboard `auth` cookie (same as other `/api/*` routes). Callable from the SPA or `curl` with `-b 'auth=…'`.

| Method | Path | Action |
|--------|------|--------|
| `GET` | `/api/janus/agents` | List agents (`tokenPrefix` only) + `dialsToday` |
| `POST` | `/api/janus/agents` | Body `{ "name": "…", "subdomain?": "…" }` → `{ plaintextToken, agent, instructions }` |
| `POST` | `/api/janus/agents/:id/rotate` | Revoke old keys; new `plaintextToken` once |
| `POST` | `/api/janus/agents/:id/revoke` | Agent `revoked`; all keys dead |

**Create example:**

```bash
curl -sS -X POST \
  -H 'Content-Type: application/json' \
  -b 'auth=<cookie>' \
  -d '{"name":"Jane Doe","subdomain":"theperry2"}' \
  https://isa-web.theperry.group/api/janus/agents
```

There is **no** un-revoke API; create a new agent if someone returns.

### B.7 Read API (cookie auth)

Mounted at `/api/agents` (not under `/api/janus`):

| Method | Path | Returns |
|--------|------|---------|
| `GET` | `/api/agents/live` | Active agents with a snapshot **today (UTC)**; sorted by `dials` desc |
| `GET` | `/api/agents/:agentId` | Latest snapshot + last **30** history rows |

Used by Manage Janus (“Syncing today”, detail panel) and future dashboard tiles.

### B.8 D1 tables (migration 0020)

| Table | Role |
|-------|------|
| `janus_agents` | One row per ISA (`active` / `revoked`) |
| `janus_agent_keys` | Hashed Bearer keys + 12-char prefix |
| `janus_snapshots_latest` | Current metrics per agent |
| `janus_snapshots_history` | Idempotent history by `(agent_id, sync_timestamp)` |
| `janus_sync_log` | Audit (success/failure); pruned after 30 days |

Retention cron **does not** delete agents, keys, or `latest` — only log + history.

### B.9 Extension integration checklist

1. **Operator:** Deploy Worker + apply migration `0020`; issue URL + per-ISA key ([operator guide](manage-janus-user-guide.md)).
2. **Extension Settings:** Paste **Dashboard Webhook URL** and **Dashboard Sync Key**.
3. **`host_permissions`:** Manifest must allow HTTPS to production dashboard hosts (not only `127.0.0.1:8787`). Without this, sync fails in production while local dev works.
4. **CORS:** Worker `corsMiddleware` allows `Authorization` and `Content-Type`; with `PUBLIC_WEB_ORIGIN="*"`, extension preflight from `chrome-extension://` succeeds. If origins are narrowed later, Janus routes may need an explicit CORS exception (see router TSDoc).
5. **Cadence:** Post roughly **once per minute** while session active; include full snapshot each time.
6. **Clock:** Use Unix ms for `syncTimestamp` and log `time` fields consistently.

### B.10 Janus vs FUB webhook (operator confusion)

| Question | FUB webhooks | Janus sync |
|----------|--------------|------------|
| Who configures URL in FUB admin? | Operator via `register-webhooks` | **Nobody** — not a FUB webhook |
| URL lives in | FUB → Worker `/webhooks/…` | Janus Settings → `/api/janus/sync` |
| Auth | `FUB-Signature` | `Bearer` sync key |
| Drives | Dashboard KPIs, live feed, funnel | Session metrics / Janus roster |
| ISA action | Work leads in FUB (tags, calls) | Run Janus + FUB side by side |

---

## 5. Auth and security comparison

| Path | Auth | Production gate | Cookie? |
|------|------|-----------------|---------|
| `/webhooks/*` | HMAC `FUB-Signature` | Required when `ENVIRONMENT=production` | No |
| `POST /api/janus/sync` | Bearer per-ISA key | Always | No |
| `/api/janus/agents*` | Dashboard cookie | When `AUTH_*` secrets set | Yes |
| `/api/agents/*` | Dashboard cookie | When `AUTH_*` secrets set | Yes |
| Other `/api/*` | Dashboard cookie | When `AUTH_*` secrets set | Yes |

Cloudflare Access is **off** by design; webhook HMAC + cookie auth carry production security. See DEPLOY.md §9.

---

## 6. Deployment and verification checklist

### FUB webhooks

- [ ] Worker deployed with `FOLLOW_UP_BOSS_X_SYSTEM_KEY` matching FUB account
- [ ] `ENVIRONMENT=production` on remote Worker
- [ ] D1 migrations through latest (including `0011`, `0012` as needed)
- [ ] `WORKER_URL=… npm run register:webhooks` — all nine events show `OK` or `NEW`
- [ ] `GET https://…/healthz` → `{ "ok": true }`
- [ ] Trigger tag/call in FUB; confirm Live activity / D1 rows
- [ ] `wrangler tail` shows `peopleTagsCreated processed` / similar without signature errors

### Janus

- [ ] Migration `0020_janus_ingest.sql` applied (`npm run migrate:remote`)
- [ ] Worker with Janus routes deployed
- [ ] Operator created agent + saved sync key ([manage-janus-user-guide](manage-janus-user-guide.md))
- [ ] Extension updated `host_permissions` for production host
- [ ] `POST /api/janus/sync` with Bearer → **200** `{ ok, agentId, syncTimestamp }`
- [ ] Manage Janus **Last seen** / **Syncing today** updates after Refresh
- [ ] Rotate test: old key → **401**; new key → **200**

### Dashboard SPA

- [ ] Pages deploy with empty `VITE_API_BASE_URL` for same-origin `/api/*`
- [ ] Login works; `/manage-janus` loads for operators

---

## 7. Troubleshooting

### FUB webhooks

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| FUB delivery failures / 401 | Wrong `FOLLOW_UP_BOSS_X_SYSTEM_KEY` on Worker | Align secret with FUB account system key |
| 401 only in production | Signature bypass only in development | Test with valid HMAC or use dev env |
| `403` on register script | Non-owner API key | Set `FOLLOW_UP_BOSS_OWNER_API_KEY` |
| Events never arrive | Subscriptions point at wrong host | Re-run register with correct `WORKER_URL` |
| Partial processing | FUB rate limits / handler errors | Check `wrangler tail`; tune `WEBHOOK_SETTLE_CONCURRENCY` |
| Stale funnel data | Missed webhooks | Wait for hourly `sweepFunnelOutcomes` or manual reconcile |

### Janus sync

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Network error from extension | `host_permissions` missing prod URL | Extension release with dashboard host |
| 401 unauthorized | Wrong/revoked/rotated key | Rotate; update Janus Settings |
| 400 validation_failed | Payload drift vs v1.12.1 | Match `JanusSyncPayload`; see `details[]` |
| 400 body too large | Body > 32 KiB | Trim `log` to ≤ 15 entries |
| CORS preflight failed | Origin lock-down | See Janus router remarks / decisions |
| Dashboard empty but 200 | UTC “today” filter | Check **Last seen**; history on Details |
| Old key still works after rotate | Client cache | Confirm rotate API succeeded; extension saved new key |

---

## 8. Related documentation

| Document | Contents |
|----------|----------|
| [DEPLOY.md](../DEPLOY.md) | Secrets, migrate, deploy, register webhooks §7 |
| [Manage Janus operator guide](manage-janus-user-guide.md) | UI steps for keys and verification |
| [Architecture overview](architecture.md) | System diagram and data flows |
| [ADR 0002 — FUB webhook signing](adr/0002-fub-webhook-signing.md) | HMAC decision |
| [Janus extension spec (future APIs)](readme-janus-extension.md) | Planned disposition features — not ingest |
| [ISA tags in FUB](readme-isa-tags.md) | Tag spelling and workflow |
| [memory-bank/decisions.md](../memory-bank/decisions.md) | Dated ADR narrative |

**Code references:**

- FUB verify: [`apps/api/src/webhooks/verify.ts`](../apps/api/src/webhooks/verify.ts)
- FUB handlers: [`handlers.ts`](../apps/api/src/webhooks/handlers.ts), [`handlers-comms.ts`](../apps/api/src/webhooks/handlers-comms.ts), [`handlers-outcomes.ts`](../apps/api/src/webhooks/handlers-outcomes.ts)
- Janus router: [`apps/api/src/janus/router.ts`](../apps/api/src/janus/router.ts)
- Shared contract: [`packages/shared/src/janus.ts`](../packages/shared/src/janus.ts)
- SPA URL helpers: [`apps/web/src/lib/janusSetup.ts`](../apps/web/src/lib/janusSetup.ts)

---

*Last updated: 2026-05-20 — aligns with Janus ingest backend + Manage Janus SPA.*
