# Transfer & handoff performance funnel — runbook

Codename: Hephaestus.

This runbook is the single operating manual for the combined transfer + handoff
funnel that replaced the legacy "Transfer Quality Funnel" on **2026-04-30**.
Use it whenever a stage looks empty, a count looks wrong, a webhook gets
disabled, or an operator asks how the warnings pill works.

The matching ADR lives in [`memory-bank/decisions.md`](decisions.md) under
**"Transfer & handoff performance funnel replaces transfer quality funnel"** —
read it first if you only have time for one document.

## 1. Where the data comes from

| D1 table | Populated by | Used for |
| --- | --- | --- |
| `tag_event_log` | `peopleTagsCreated` (existing) | Stage 1 entry. Cohort = first-occurrence in range of `ISA_TRANSFER_SUCCESSFUL` (live) or `ISA-HANDOFF` (handoff). |
| `transfer_events` | `peopleTagsCreated` + `peopleUpdated` resolution path (existing) | Stage 2 (`transferred_to_agent_id IS NOT NULL`) and Stage 3 (`status='resolved'`, optional `qa_status='approved'`). |
| `lead_assignments` | `peopleUpdated` (added 2026-04-30) | Handoff-flavour stage 2 (`received_by_agent`) and stage 3 acceptance window (configurable retention). |
| `calls` | `callsCreated` (existing) | Stage 4 `qualifying_call` — call recorded **after** entry with `duration_seconds >= settings.minCallDurationSeconds`. |
| `fub_appointments` | `appointmentsCreated`/`Updated` + hourly `sweepFunnelOutcomes` cron | Stages 5 (`appointment_set`) and 6 (`appointment_held`, requires `outcome_class='held'` from `appointment_outcome_map`). |
| `fub_deals` | `dealsCreated`/`Updated` + hourly `sweepFunnelOutcomes` cron | Stages 7 (`opportunity`), 8 (`in_contract`), 9 (`inspection_complete`), 10 (`closed_won`), 11 (`commission_recognized` — requires `commission_value > 0` AND `closed_at` set). Classification driven by `pipeline_stage_map.stage_class`. |
| `lead_stage_events` | `peopleStageUpdated` (added 2026-04-30) | Stage 12 (`reactivated`) when a person hits a stage classed `reactivated` after a `closed_won` or `closed_lost` event. Also serves as a fallback for stage 8/10 when teams don't use FUB Deals. |
| `pipeline_stage_map` | manager UI + bootstrap script | `pipeline_stage_id → stage_class` (`opportunity`/`in_contract`/`inspection_complete`/`closed_won`/`closed_lost`/`reactivated`/`unmapped`). |
| `lead_stage_map` | migration 0011 defaults + manager UI + bootstrap script | `stage_name → stage_class` for FUB Lead Stage updates. |
| `appointment_outcome_map` | manager UI + bootstrap script | `outcome_id → outcome_class` (`set`/`held`/`no_show`/`cancelled`/`unmapped`). |

The cohort **never** silently advances: an unmapped pipeline stage / lead stage
/ appointment outcome shows up in the warnings pill but does **not** count
toward any downstream stage.

## 2. Initial setup (one-time per environment)

1. Apply migration `0011_funnel_outcome_tables.sql` to remote D1:
   ```bash
   npx wrangler d1 migrations apply fub-isa --remote
   ```
2. Register the new webhook subscriptions (account-owner key required):
   ```bash
   FOLLOW_UP_BOSS_OWNER_API_KEY=... \
   FOLLOW_UP_BOSS_X_SYSTEM_KEY=... \
   node apps/api/scripts/register-webhooks.mjs
   ```
   Confirms `appointmentsCreated`, `appointmentsUpdated`, `dealsCreated`,
   `dealsUpdated`, `peopleStageUpdated` are subscribed alongside the existing
   `peopleTagsCreated` / `peopleUpdated` / `callsCreated`.
3. Bootstrap the three mapping catalogs from the team's live FUB pipelines and
   appointment outcomes (mapped as `unmapped` so the warnings pill flags any
   row a manager hasn't classified yet):
   ```bash
   node apps/api/scripts/bootstrap-pipeline-maps.mjs --remote
   # add --pull-stages to also pull custom Lead Stages.
   ```
4. Open the dashboard → **Settings → Funnel maps** and assign each row to a
   class. Watch the warnings pill drop to zero (or stabilize on the rules you
   accept, e.g. `cohort_without_assignment` while a fresh transfer is in
   flight).

## 3. Day-2 operator surface

* **Funnel header pill — `Cohort: N (live · handoff)`** — sanity-check the live
  vs handoff split matches what operators expect for the range.
* **Entry-kind toggle** — `Both` (default) / `Live` / `Handoff`. Re-fetches the
  funnel; the cohort dedup rule from settings is still applied.
* **Warnings pill (red badge)** — count of anomaly rules currently firing for
  the range/ISA filter. Clicking opens a modal with `kind`, count, detail copy,
  and up to 25 sample IDs per rule. See **§4** for the rule catalog.
* **Stage bar click** — opens the cohort drill-down side panel. Each row deep
  links to FUB (`https://app.followupboss.com/2/people/view/<id>`), shows the
  ISA, entry kind, entry timestamp, and current pipeline / lead stage.
* **Settings → Funnel** — three new dials:
  * `funnelEntryDedupRule` — `live_wins` (default), `handoff_wins`, or
    `count_both`. Controls how a person who has both an `ISA_TRANSFER_SUCCESSFUL`
    and an `ISA-HANDOFF` first-occurrence in range is counted.
  * `funnelHandoffAssignmentWindowMinutes` — how long after the handoff entry a
    `lead_assignments` row counts as `received_by_agent`. Default `60`.
  * `funnelHandoffRetentionMinutesForAccepted` — if the assignee changes again
    inside this window the person is **demoted** from `accepted_by_agent` (the
    handoff bounced). Default `60`.
* **Settings → Funnel maps** — manager UI over `pipeline_stage_map`,
  `lead_stage_map`, `appointment_outcome_map`. Edits land via the
  `PUT /api/admin/funnel-maps/{pipeline-stage|lead-stage|appointment-outcome}`
  endpoints; rows apply on the next funnel render.

## 4. Warning rule catalog (`/api/admin/funnel-warnings`)

| Kind | Trigger | Operator action |
| --- | --- | --- |
| `unmapped_pipeline_stage` | `fub_deals.pipeline_stage_class IS NULL` (and `pipeline_stage_id IS NOT NULL`) in range. | Settings → Funnel maps → assign a class. |
| `unmapped_lead_stage` | `lead_stage_events.to_stage_class IS NULL` in range. | Settings → Funnel maps → Lead stage → assign a class. |
| `unmapped_appointment_outcome` | `fub_appointments.outcome_class IS NULL` (and `outcome_id IS NOT NULL`) in range. | Settings → Funnel maps → Appointment outcome → assign a class. |
| `cohort_without_assignment` | `count(stage1) - count(stage2)` over 0 in the funnel result for `entry_kind=both`. | Confirm the FUB transfer/handoff is actually reassigning the lead; check `lead_assignments` is being written. |
| `negative_funnel_step` | Any stage `i+1` has more cohort persons than stage `i`. Should be impossible by design — usually a bug in `evaluatePerson` or a duplicate ingestion of a stage. | Page the engineer who last touched `transfer-handoff-funnel.ts`. |
| `stale_webhook_pipeline` | `MAX(received_at)` for `appointmentsCreated` or `dealsCreated` in `webhook_log` is older than 24h or NULL. | Re-run `register-webhooks.mjs`; check FUB integration health under Account Settings → Integrations. |
| `commission_without_close` | `fub_deals.commission_value > 0` while `pipeline_stage_class != 'closed_won'`. | Either the deal stage map is wrong or commission was entered before the deal closed. |
| `close_without_in_contract` | A person reached `closed_won` without ever passing through `in_contract`. | Pipeline stage map likely missing an `in_contract` stage, or a deal jumped straight from opportunity to closed (rare; investigate). |

A green warnings pill (`(0)`) means every rule passed. The pill always renders;
zero is a reassuring signal, not a hidden state.

## 5. Recovery playbook — common issues

* **All stages 5+ are zero on a fresh deploy.** Expected for the first hour
  while `sweepFunnelOutcomes` cron back-fills. After 60 min, check
  `/api/admin/transfer-handoff-funnel-diagnostics.webhook_freshness` — every
  field except `dealsUpdated` should be within the last 24h. If any are NULL,
  re-run `register-webhooks.mjs`.
* **`unmapped_*` warnings appear after a quiet period.** Means FUB introduced
  a new pipeline stage / outcome / lead stage. Re-run
  `bootstrap-pipeline-maps.mjs --remote` to enqueue the new IDs as `unmapped`,
  then have a manager classify them in Settings → Funnel maps.
* **Stage 4 `qualifying_call` looks too low.** Check
  `dashboard-config.minCallDurationSeconds` — a recent rules tightening will
  drop counts. Calls placed **before** the entry tag are intentionally not
  counted (the contract is "post-entry qualifying call"); audit
  `loadOutcomeBundle` in `transfer-handoff-funnel.ts` if you need to re-verify.
* **Stage 2 `received_by_agent` matches stage 1 exactly even on handoffs.**
  This is correct on a freshly-deployed account whose handoffs are routed via
  manual reassignment — `lead_assignments` already had a row for the handoff
  at entry time. If you expected a delay, lower
  `funnelHandoffAssignmentWindowMinutes` and observe.
* **`negative_funnel_step` warning.** Block on this. Pull the funnel response
  (`/api/stats/transfer-handoff-funnel`) and compare `count[i+1]` and
  `count[i]`. If both are positive but inverted, either (a) two stages claim
  the same person at different times (deal upsert race) or (b) a pipeline
  stage map maps the same id to two classes. Recover by re-running
  `bootstrap-pipeline-maps.mjs` and re-asserting unique class assignments.

## 6. Endpoint reference

* `GET /api/stats/transfer-handoff-funnel?from=…&to=…&entryKind=both|live|handoff&isaIds=…`
* `GET /api/stats/transfer-handoff-funnel/cohort?stageKey=…&from=…&to=…&entryKind=…&isaIds=…`
* `GET /api/admin/transfer-handoff-funnel-diagnostics?from=…&to=…&isaIds=…`
* `GET /api/admin/funnel-warnings?from=…&to=…&isaIds=…`
* `GET /api/admin/funnel-maps`
* `PUT /api/admin/funnel-maps/pipeline-stage`
* `PUT /api/admin/funnel-maps/lead-stage`
* `PUT /api/admin/funnel-maps/appointment-outcome`

`GET /api/admin/quality-funnel-diagnostics` was removed with the legacy funnel;
migrate any bookmarks to `transfer-handoff-funnel-diagnostics`.

## 7. Synthetic webhook smoke (production)

After deploying and registering webhooks, optionally verify the five new routes
accept a correctly signed payload:

```bash
node apps/api/scripts/smoke-funnel-webhooks.mjs
```

Expect **`200`** + **`ok: true`** + **`processed: 1`** + **`failed: 1`** per event
when using synthetic resource ids — the Worker verifies the signature and calls
FUB to hydrate each row; FUB returns **404** for ids that don't exist, which
counts as `failed` inside `settleAll`. Real events from FUB land **`failed: 0`**
when the GET succeeds.

## 8. Tests

* `apps/api/test/transfer-handoff-funnel.test.ts` — 27 cases covering cohort
  dedup rules, stage advancement, monotonicity, per-ISA segment sums, settings
  integration, entry-kind toggles.
* `apps/api/test/handlers-outcomes.test.ts` — appointment / deal upsert paths,
  including unmapped rows storing `class = NULL`.
* `apps/api/test/funnel-warnings.test.ts` — every warning rule (unmapped maps,
  stale webhook, commission_without_close, close_without_in_contract).
* `apps/api/test/transfer-handoff-funnel-diagnostics.test.ts` — source-table
  counts, map coverage, webhook freshness.
* `apps/web/src/components/TransferHandoffFunnel.test.tsx` — 12-row render,
  per-ISA segment sums, warnings pill modal, drill-down panel, entry-kind
  toggle.

Run the full suite with `npm --workspace apps/api run test` and
`npm --workspace apps/web run test`.
