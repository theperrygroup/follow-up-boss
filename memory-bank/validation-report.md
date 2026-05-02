# ISA Dashboard Validation & Calculation Audit

**Generated for plan:** `.cursor/plans/isa_dashboard_audit_and_enhance_ec20c998.plan.md`
**Audit pass:** 2026-04-26 evening
**Code-side source of truth:** [`apps/api/src/services/validation.ts`](../apps/api/src/services/validation.ts)
(rendered live in the SPA via `GET /api/admin/validation` →
[`<ValidationPanel />`](../apps/web/src/components/ValidationPanel.tsx))

This document is the static, time-stamped export of the dashboard's
self-audit. The same content is available **live** at the bottom of the
dashboard, where it re-fetches against the active date range so the
reconciliation totals stay accurate. This `.md` is for offline review,
PR diffs, and a record of what the audit said on the day the dashboard
shipped.

> **Confirmation statement (from the live report)**
>
> Dashboard now reflects ISA performance, Agent transfer distribution,
> time-based productivity, transfer quality, and trend direction over
> time using a single shared transfer definition and a single shared
> settings layer. Reconciliation between ISA-generated and Agent-received
> totals is surfaced explicitly rather than reconciled silently.

## Active settings snapshot

These are the **defaults** in
[`packages/shared/src/dashboard-config.ts`](../packages/shared/src/dashboard-config.ts).
Admins can override any key live via `PUT /api/settings`; the live panel
reflects the merged values from the D1 `settings` table on top of these
defaults.

| Key                              | Default | Notes                                                           |
| -------------------------------- | ------- | --------------------------------------------------------------- |
| `thresholds.minDailyTransfers`   | `3`     | Below = red band                                                |
| `thresholds.targetDailyTransfers`| `5`     | At/above = green band; drives `pct_of_target` on the leaderboard|
| `thresholds.stretchDailyTransfers`| `8`    | Reference line                                                  |
| `thresholds.exceptionalDailyTransfers`| `10`| Reference line                                                  |
| `rollingAverageWindows.hour`     | `6`     | 6-bucket trailing mean (≈ 6 hours)                              |
| `rollingAverageWindows.day`      | `7`     | 7-bucket trailing mean (≈ 1 week)                               |
| `rollingAverageWindows.week`     | `4`     | 4-bucket trailing mean (≈ 1 month)                              |
| `rollingAverageWindows.month`    | `3`     | 3-bucket trailing mean (≈ 1 quarter)                            |
| `minCallDurationSeconds`         | `60`    | Used by quality funnel `qualifying_call` stage                  |
| `qaApprovedRequiredForFunnel`    | `false` | If `true`, only `qa_status='approved'` rows count for `accepted_by_agent` (and therefore `qualifying_call`) |

## Reconciliation report

`GET /api/stats/reconciliation` returns the live numbers; the structure
below is what the validation panel and the agent-leaderboard footer both
render. The same shape is shipped to the SPA in
[`packages/shared/src/types.ts`](../packages/shared/src/types.ts) as
`TransferReconciliation`.

| Bucket                       | Source                                                                   | Operational meaning                                                                 |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `isaGeneratedTotal`          | first-occurrence `tag_event_log` rows where `tag = 'ISA_TRANSFER_SUCCESSFUL'` | The canonical ISA-side total. Used by the pace chart and ISA leaderboard.           |
| `agentReceivedTotal`         | `transfer_events WHERE status='resolved' AND transferred_to_agent_id IS NOT NULL` | The canonical agent-side total. Used by the agent leaderboard.                |
| `inFlightMonitoring`         | `transfer_events WHERE status='monitoring'`                              | Transfer started, no agent attached yet, monitoring cron still watching.            |
| `staleUnreceived`            | `transfer_events WHERE status='stale'`                                   | Monitoring window expired with no agent — known leakage to investigate.             |
| `taggedWithoutTransferEvent` | first-occurrence `tag_event_log` LEFT JOIN `transfer_events` ON person/window WHERE `te.id IS NULL` | Pre-webhook history or webhook drift. |
| `receivedWithoutTag`         | `transfer_events` LEFT JOIN first-occurrence `tag_event_log` ON person/window WHERE `tg.id IS NULL` | Resolved transfer with no `ISA_TRANSFER_SUCCESSFUL` tag in the window — race condition on tag application. |
| `netMismatch`                | `isaGeneratedTotal - agentReceivedTotal`                                 | The number a manager should ask about; the four buckets above explain why it's nonzero. |

**Why we surface the mismatch instead of reconciling silently:**
The two sides come from genuinely different events with different
arrival semantics (tag-application webhook vs. monitoring-cron resolution).
Forcing them to agree would either inflate the ISA side (count
in-flight transfers as "successful") or under-count agent acceptance
(strip transfers without a final tag). Both are operationally wrong.
The reconciliation buckets give management a precise, actionable
breakdown of *why* the two columns differ.

**QA queue parity (2026-04-30):** When `taggedWithoutTransferEvent` is large, KPI successful (tag_event_log) and the Transfer detail / QA summary (`transfer_events`) can diverge for the same range. Operators may call **`POST /api/admin/backfill-transfer-events-from-log`** with the same `from`/`to`/`isaIds` as the dashboard: omit JSON body or `{ "apply": false }` for a dry-run count; `{ "apply": true }` inserts stale TE rows for gaps (rate-limited like reconcile-tags). See validation finding **`transfer_qa_queue_vs_kpi`** in [`apps/api/src/services/validation.ts`](../apps/api/src/services/validation.ts).

## Per-component findings

Each finding has an `id`, a `status` (`ok` / `watch` / `todo`), the
**intent** (what management is supposed to read off it), the **shows**
(what the UI literally displays), the **formula** (the math), and any
**caveats** (operational gotchas).

### `pace_chart` — ISA Live Transfer Pace _(status: ok)_

- **Intent.** Show daily transfer pace per ISA, the team median, P25-P75
  corridor, and trend direction so management can spot below-threshold
  ISAs.
- **Shows.** Per-ISA raw, smoothed, and OLS-fit trend lines. Team median
  and P25-P75 band. Performance bands (red/yellow/green) keyed off the
  configured thresholds.
- **Formula.**
  - Per-ISA **display** `raw[i]` (what the chart draws): `count[i] * (24 / hours_per_bucket)` when `granularity = "hour"`; `count[i]` when `granularity = "day"`. On **daily** granularity, `count[i] === 0` is plotted as **0**. On **hourly** granularity, `count[i] === 0` is still **`null`** (gap) so off-hours do not flatten the chart.
  - Per-ISA **math** series (not sent separately): same normalization but `count[i] === 0 -> null` for every granularity. **`trend`** is OLS on this math series (nulls skipped). **`smoothed`** is a trailing rolling mean of the **display** series so the smoothed line follows the visible floor on daily views.
  - Team **median / P25 / P75** and **team trend** use the **math** matrix (null on zero-count buckets) so the team band stays “among ISAs that shipped that bucket,” not collapsed near zero when most ISAs idle.
- **Caveats.**
  - A **0** on the daily per-ISA line means **no first-occurrence events in that bucket**, not missing telemetry (loading/error use skeletons or empty chart states).
  - Team P25/P75 is computed across the **visible ISA set**, not the
    historical universe.

### `isa_leaderboard` — ISA Leaderboard _(status: ok)_

- **Intent.** Rank ISAs by total successful transfers, daily pace,
  % of target, and trend direction.
- **Shows.** `successful` (total), `transfers_per_day`
  (`total / days_in_range`), `pct_of_target`
  (`pace / target threshold`), OLS slope direction + sparkline. The
  sparkline is the smoothed pace from the same `computeIsaPace` pipeline
  that drives the chart, guaranteeing the leaderboard cannot disagree
  with the chart it sits next to.
- **Formula.**
  - `transfers_per_day = successful / daysInRangeIso(from, to)`
  - `pct_of_target = transfers_per_day / settings.thresholds.targetDailyTransfers`
- **Caveats.**
  - Uses **calendar days**, not worked days; if a manager wants
    "transfers per worked day" that requires schedule data we don't yet
    ingest. The decision was to ship a defensible-and-honest calendar
    rate over an estimated worked-time rate.

### `agent_leaderboard` — Receiving Agents Leaderboard _(status: watch)_

- **Intent.** Show which agents receive the most successful transfers,
  their daily pace, acceptance rate, and trend direction.
- **Shows.** `transfers_received` (resolved `transfer_events` with an
  `agent_id`), per-day pace, `acceptance_rate = resolved / (resolved +
  monitoring + stale)` over `transfer_events` for that agent, OLS slope
  + sparkline. Footer pulls the live `TransferReconciliation` and
  renders the seven-bucket breakdown so the difference between the
  ISA-side and agent-side totals is never opaque.
- **Formula.**
  - `agent_acceptance = SUM(status='resolved') / COUNT(*)` on
    `transfer_events` with the same agent in the window.
- **Caveats.**
  - Acceptance rate is `null` for agents with no `transfer_events` in
    the window (typical for historical, pre-webhook data). The UI
    renders `—` rather than `0%`.
  - The reconciliation panel below the table is the canonical place
    where the ISA-vs-agent gap is shown.

### `hourly_heatmap` — Hourly Heatmap _(status: ok)_

- **Intent.** Reveal which hours-of-day each ISA is most productive in,
  plus directional trend across the range.
- **Shows.** Rows = ISAs; **SPA displays hours 8–20** (America/Denver
  working-day window); API still returns full `0..23` buckets. **Cell color
  intensity** scales to the **maximum count across all 24 hours** (so brightness
  is comparable to the full dataset); only hours 8–20 are shown in the grid.
  Cell value = **first-occurrence-in-range** count for the selected `metric=` in
  that hour (see below). Cell triangle = OLS slope sign over the range's calendar
  days.
- **`metric=` contract** (`GET /api/stats/hourly-heatmap`). Nine values; unknown
  or missing → **`successful`** (preserves legacy default). **Per-KPI** (one
  `IsaTag` each): `successful`, `attempted_unavailable`, `unsuccessful`,
  `working`, `recycled`, `viewed`, `handoff`. **Aggregates:** `all` — union of
  all seven KPI tags (one lead can contribute multiple counts across tags);
  **`touches`** — legacy four workflow tags only (`ISA_HEATMAP_TOUCH_TAGS`,
  excludes transfer-outcome tags). SPA grouping mirrors `KPI_TOOLTIP_GROUPS`;
  canonical tag map lives in `@fub-isa/shared` (`METRIC_TO_TAGS`).
- **Formula.**
  - Hour bucketing uses `Intl.DateTimeFormat` against `APP_TZ` so DST
    is correct.
  - Per-cell trend = `olsTrend(per_day_xs, per_day_count_for_(isa, hour))`.
  - Data path: `selectFirstOccurrenceRows` on `tag_event_log` with
    **`requireActiveIsa: true`** (only `isas.active = 1`).
- **Caveats.**
  - Triangles only render when the range includes ≥ 2 calendar days
    (a single day cannot have a trend).
  - KPI **tiles** (`computeSummaryCounts`) join the ISA roster **without**
    `isas.active = 1`; heatmap hourly counts **do** require active ISAs. Per-tag
    hourly totals can **differ** from tile totals when credits involve inactive
    roster rows.

### `transfer_handoff_funnel` — Transfer & handoff performance funnel _(status: watch)_

- **Intent.** Track every live transfer **and** handoff from ISA entry
  through receiving-agent acceptance, qualifying call, appointment,
  in-contract, close, and commission. Replaces the legacy "Transfer
  Quality Funnel" (decommissioned 2026-04-30) so a single canonical
  funnel covers both entry kinds and every downstream pipeline stage.
- **Shows.** Combined cohort = first-occurrence in range of
  `ISA_TRANSFER_SUCCESSFUL` (live) **OR** `ISA-HANDOFF` (handoff),
  deduplicated per the configurable `funnelEntryDedupRule`. 12 stages
  rendered with per-ISA color segments and live/handoff micro-bands.
  Debug surfaces: `GET /api/admin/transfer-handoff-funnel-diagnostics`
  + `GET /api/admin/funnel-warnings`.
- **Formula.** Cohort built from `tag_event_log` with the same active-
  ISA / re-attribution semantics as Pace. Each cohort person is
  evaluated against the 12 stages in order; the funnel guarantees
  `count[N+1] <= count[N]` (any violation is surfaced as a
  `negative_funnel_step` warning). Stages 1-4 use `tag_event_log` +
  `transfer_events` + `lead_assignments` + `calls`; stages 5-11 use
  `fub_appointments` + `fub_deals` (with `pipeline_stage_map` /
  `appointment_outcome_map` fallbacks); stage 12 uses
  `lead_stage_events` with `to_stage_class IN ('reactivated')` after
  a `closed_won` or `closed_lost`.
- **Caveats.**
  - Source-table coverage relies on the FUB webhook subscriptions
    `appointmentsCreated`/`Updated`, `dealsCreated`/`Updated`,
    `peopleStageUpdated` (registered by `register-webhooks.mjs`). The
    hourly `sweepFunnelOutcomes` cron is the safety-net — see
    `/api/admin/transfer-handoff-funnel-diagnostics.webhook_freshness`
    if a stage is unexpectedly empty.
  - Map coverage warnings (`unmapped_pipeline_stage`,
    `unmapped_lead_stage`, `unmapped_appointment_outcome`) appear in
    the warnings pill until a manager visits Settings → Funnel maps
    and assigns each id/name to a class. Unmapped rows never advance
    a person silently to a downstream stage.
  - Settings: `minCallDurationSeconds`, `qaApprovedRequiredForFunnel`,
    `funnelEntryDedupRule`, `funnelHandoffAssignmentWindowMinutes`,
    `funnelHandoffRetentionMinutesForAccepted` are echoed on the
    funnel response so the UI tooltip can show the exact rules in
    effect.

### `settings_layer` — Global settings layer _(status: ok)_

- **Intent.** Provide a single source of truth for thresholds,
  rolling-average windows, qualifying-call duration, and QA-required
  toggle.
- **Shows.** `GET /api/settings` + `PUT /api/settings` backed by D1
  `settings` table. `SettingsProvider` in the SPA wires every chart to
  the same hook so a threshold change immediately re-colors bands,
  `% of target`, and the funnel's qualifying stage.
- **Formula.**
  - `loadSettings(env)` merges the D1 row over
    `DEFAULT_DASHBOARD_SETTINGS` from `@fub-isa/shared/dashboard-config`.
  - `PUT` validates and applies a partial patch (one D1 row per
    `SETTINGS_KEYS` entry).
- **Caveats.**
  - The Worker accepts any cookie-authenticated user; full RBAC for
    settings is a future enhancement and is the trigger to flip this
    finding to `watch`.

## Conflict-resolution log

These are the architectural conflicts found during the audit and how
each was resolved. The same log is rendered live in the validation
panel.

### "Successful live transfer" had two competing definitions

- **Conflict.** The codebase had two candidate definitions of
  "successful live transfer": the `ISA_TRANSFER_SUCCESSFUL` tag (an
  ISA action) and a resolved `transfer_events` row (an agent acceptance).
  Different charts were silently using different ones, which is why the
  ISA and agent totals never matched.
- **Resolution.** `ISA_TRANSFER_SUCCESSFUL` first-occurrence rows from
  `tag_event_log` are **canonical for ISA performance** (everything on
  the chart, the leaderboard, and the heatmap). The agent leaderboard
  uses `resolved transfer_events` for receive-side counts. The
  reconciliation route exposes the difference so neither view inflates.

### Frontend bucketed in browser local time, backend bucketed in `APP_TZ`

- **Conflict.** Some charts bucketed timestamps in the browser's local
  time, others bucketed server-side in `APP_TZ`. A user in Pacific time
  could see different daily totals from the same window than a user in
  Mountain time.
- **Resolution.** All bucketing now happens **server-side in `APP_TZ`**
  via `bucketKey`; the frontend just renders the labels via
  `formatBucket`. The new pace, leaderboard, and heatmap routes all
  read the same `enumerateBuckets` helper.

### Comparing hourly counts directly to daily counts mixes units

- **Conflict.** The original chart plotted `count[i]` for both hourly
  and daily granularities, which made hourly bars look 24× smaller than
  daily bars at the same y-axis.
- **Resolution.** Every numeric series is normalized to **transfers per
  day** via `countsToDailyPace` before display, OLS, or rolling-mean
  smoothing. The y-axis unit is now stable across granularities.

### Empty buckets: trend vs operator readability (evolved 2026-05-01)

- **Conflict (original).** Buckets with no observations were rendered as `0`,
  which (a) pulled the smoothing line down on idle hours and (b) made
  OLS think the ISA was "trending toward zero" during off-shift hours.
- **Resolution (2026-04-26).** A **math** series maps `count === 0 -> null`.
  `rollingMean` / `olsTrend` / `percentileAcross` skip nulls; Recharts uses
  `connectNulls={false}` so gaps read as “no shipment that bucket.”
- **Resolution (2026-05-01, Hephaestus).** Split **display** vs **math** in
  [`computeIsaPace`](apps/api/src/services/pace.ts): **daily** per-ISA `raw` and
  `smoothed` use display values (**0** when count is 0). **Hourly** per-ISA
  `raw`/`smoothed` still use the math series (gaps on zeros). OLS **trend** and
  team **median / P25 / P75 / team trend** stay on the math series so idle
  days/hours do not distort slope or the team corridor.

## How to refresh this report

The static export above is a snapshot. To regenerate from the live
endpoint:

```bash
# requires a logged-in cookie
curl -s 'https://isa-web.theperry.group/api/admin/validation?from=2026-04-19T00:00:00Z&to=2026-04-26T00:00:00Z' \
  --cookie "$ISA_COOKIE" | jq .
```

The structure is `ValidationReport` from
[`packages/shared/src/types.ts`](../packages/shared/src/types.ts):

```ts
{
  generated_at: string;          // ISO8601
  settings: { ... };             // active resolved settings snapshot
  reconciliation: TransferReconciliation;
  findings: ValidationFinding[]; // status, intent, shows, formula, caveats
  conflict_log: ValidationConflict[];
  confirmation: string;
}
```

If a chart's formula changes, update both
[`apps/api/src/services/validation.ts`](../apps/api/src/services/validation.ts)
**and** this file. The validation route's vitest suite
([`apps/api/test/validation.test.ts`](../apps/api/test/validation.test.ts))
guards against the report drifting out of structural shape.
