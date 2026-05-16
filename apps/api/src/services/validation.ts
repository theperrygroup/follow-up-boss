/**
 * @file apps/api/src/services/validation.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Dashboard validation report.
 *
 * Powers the "audit" panel rendered as a collapsed footer on the
 * dashboard. Every entry below is structured so a manager *and* an
 * engineer can both read it: short title + intent + display-truth
 * statement + formula + known caveats. The engine pulls a few live
 * numbers (reconciliation totals, last reconcile timestamp) so the
 * panel doubles as an at-a-glance health check.
 *
 * The list is intentionally encoded in code rather than a JSON
 * resource: changing a chart's formula should require a code change
 * (and a code review), and the report should travel with the same
 * version of the worker that runs the formula. We avoid drift this
 * way.
 */

import type { Env } from "../env.js";
import type {
  ValidationConflict,
  ValidationFinding,
  ValidationReport,
} from "@fub-isa/shared/types";
import { computeIsaOutcomes } from "./isa-outcomes.js";
import { reconcileTransfers } from "./reconcile-transfers.js";
import { loadSettings } from "./settings.js";

export async function buildValidationReport(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<ValidationReport> {
  const settings = await loadSettings(env);
  const [recon, isaOutcomes] = await Promise.all([
    reconcileTransfers(env, fromIso, toIso, { isaIds }),
    computeIsaOutcomes(env, fromIso, toIso, isaIds),
  ]);

  const findings: ValidationFinding[] = [
    {
      id: "pace_chart",
      title: "ISA Live Transfer Pace",
      status: "ok",
      intent:
        "Show daily transfer pace per ISA, the team median, P25-P75 corridor, and trend direction so management can spot below-threshold ISAs.",
      shows:
        "Per-ISA raw, smoothed, and OLS-fit trend lines. Team median and P25-P75 band. Performance bands (red/yellow/green) keyed off the configured thresholds.",
      formula:
        "Per-ISA display raw: normalized count (same `countsToDailyPace` as before); daily buckets plot 0 when count=0, hourly buckets use null when count=0. smoothed = rolling mean of display series. trend = OLS on a parallel math series (count=0 -> null) so slope ignores idle buckets. Team median/P25/P75 use the math matrix.",
      caveats: [
        "Daily per-ISA lines sit at 0 on idle days; hourly per-ISA lines still gap on zero-count hours. Team band and OLS trend still skip zero-count buckets (math series).",
        "Team P25/P75 is computed across the visible ISA set, not the historical universe.",
        "The pace chart date window and granularity are chosen in the SPA (view preset) and sent to `GET /api/stats/pace` independently of the KPI / leaderboard / heatmap range in the header — those surfaces still share the RangeControls window.",
        "View presets use **daily** buckets for all roles (hourly multi-week windows are intentionally not requested to limit D1/API load).",
        "Performance badge uses `assignPerformanceCondition` in `@fub-isa/shared` with explicit gates: (1) `n=0` → **No Data**; (2) `n=1` → **Non-Existence (New)**; (3) `range = scaleCeiling − scaleFloor = 0` → **Emergency** (zero-range guard); (4) `thisWeek ≤ scaleFloor + 5%·range` → **Non-Existence (Collapsed)**; (5) `relativeSlope = (lastFinite − priorFinite) / range` maps to **Danger** (< −0.10), **Emergency** (< −0.001 or |slope| ≤ 0.001 flat), **Normal** (≤ 0.10), or **Affluence** (else); (6) `n ≥ 8` with last 4 finite medians ≥ `scaleCeiling − 15%·range` and 3-vs-3 |trendDelta| < 5% → **Power** (or **Power Change** when a personnel entry has `trigger_power_change && prior_condition === \"POWER\"`). Single-source **`range`** comes from `computePerformanceScale` (recent-history universe) — no hybrid range, no granularity gating, no Affluence-vs-trend downgrade. The 3-vs-3 trend on team medians may flag a contradiction with the single-week slope (`trendConfirms === false`) and append a `⚠` glyph to the badge suffix.",
        "Y-axis: `computePerformanceScale` picks a clean **unitPerDivision** (~10 divisions). The SPA passes explicit **Recharts** `ticks` stepped by that unit and may extend `yMax` so the domain spans whole steps after exceptional/min clamps — `divisionLabel` matches the grid (`events/day`).",
      ],
    },
    {
      id: "isa_leaderboard",
      title: "ISA Leaderboard",
      status: "ok",
      intent:
        "Rank ISAs by total successful transfers, daily pace, % of target, and trend direction.",
      shows:
        "successful (total), transfers_per_day (total / days_in_range), pct_of_target (pace / target threshold), OLS slope direction + sparkline. Sparkline is the smoothed pace from the same `computeIsaPace` pipeline that drives the chart, guaranteeing reconciliation.",
      formula:
        "transfers_per_day = successful / daysInRangeIso(from, to). pct_of_target = transfers_per_day / settings.thresholds.targetDailyTransfers.",
      caveats: [
        "Uses calendar days, not worked days; if a manager wants 'transfers per worked day' that requires schedule data we don't yet ingest.",
      ],
    },
    {
      id: "agent_leaderboard",
      title: "Receiving Agents Leaderboard",
      status: "watch",
      intent:
        "Show which agents receive the most ISA-attributed successful transfers (same cohort as reconciliation ISA-generated), tiered receiving-agent resolution, top agents by volume capped at min(N, 15, max(5, ceil(N×10%))).",
      shows:
        "Cohort = first-in-range `ISA_TRANSFER_SUCCESSFUL` rows from `tag_event_log` (matches reconciliation). Attribution tiers: (1) resolved `transfer_events.transferred_to_agent_id`, (2) snapshot `assignedUserId` from `lead_snapshot_json` when TE exists but unresolved, (3) `leads.last_seen_assigned_user_id` when ≠ ISA. Per-day pace, acceptance (TE-only), OLS sparkline when TE-backed pace exists. Subcounts: confirmed vs inferred. API returns `agent_leaderboard_diagnostics`.",
      formula:
        "Display rows = top min(N, 15, max(5, ceil(N×0.10))) agents by attributed count (N = distinct agents before cut). agent_acceptance unchanged: SUM(resolved)/COUNT(*) on `transfer_events` for that agent.",
      caveats: [
        "Sparkline/acceptance come from canonical `transfer_events` only; inferred-only agents may show — until webhook resolution lands.",
        "Reconciliation footer remains ISA tag-log vs resolved TE; inferred leaderboard counts can exceed Agent-received until transfers resolve.",
        "Share and Acceptance percentages render one decimal in the SPA with a hover title at two decimals (same convention as ISA leaderboard % of target).",
      ],
    },
    {
      id: "hourly_heatmap",
      title: "Hourly Heatmap",
      status: "ok",
      intent:
        "Reveal which hours-of-day each ISA is most productive in, plus directional trend across the range.",
      shows:
        "Rows = ISAs, columns = hour-of-day (0..23). Cell value = first-occurrence-in-range count for the selected metric in that hour (9-value metric= contract; SPA shows 8–20 only). Cell triangle = OLS slope sign over the range's calendar days.",
      formula:
        "Hour bucketing uses `Intl.DateTimeFormat` against `APP_TZ` so DST is correct. Per-cell trend = olsTrend(per_day_xs, per_day_count_for_(isa, hour)).",
      caveats: [
        "Triangles only render when the range includes ≥ 2 calendar days.",
        "Metric dropdown is sent as a backend query param (`metric=`); all values read first-occurrence rows from tag_event_log with active ISA scope (`isas.active = 1`). Per-KPI values (1 tag each): successful, attempted_unavailable, unsuccessful, working, recycled, viewed, handoff. Aggregates: `all` (all 7 ISA_TAGS — one lead can count toward multiple tags) and legacy `touches` (4 workflow tags). Unknown `metric` falls back to successful.",
        "KPI summary tiles use roster join without the active ISA guard; heatmap counts can diverge from tiles when attribution hits inactive roster rows.",
      ],
    },
    {
      id: "transfer_handoff_funnel",
      title: "Transfer & handoff performance funnel",
      status: "watch",
      intent:
        "Track every live transfer and handoff from ISA entry through receiving-agent acceptance, qualifying call, appointment, in-contract, close, and commission.",
      shows:
        "Combined cohort = first-occurrence in range of ISA_TRANSFER_SUCCESSFUL (live) OR ISA-HANDOFF (handoff), deduplicated per the configured `funnelEntryDedupRule`. 12 stages with per-ISA color segments and live/handoff micro-bands. Debug: GET /api/admin/transfer-handoff-funnel-diagnostics + GET /api/admin/funnel-warnings.",
      formula:
        "Cohort built from `tag_event_log` with the same active-ISA / re-attribution semantics as Pace. Each cohort person is evaluated against the 12 stages in order; the funnel guarantees count[N+1] <= count[N] (any violation is surfaced as a `negative_funnel_step` warning). Stages 1-4 use tag_event_log + transfer_events + lead_assignments + calls; stages 5-11 use fub_appointments + fub_deals (with pipeline_stage_map / appointment_outcome_map fallbacks); stage 12 uses lead_stage_events with `to_stage_class IN ('reactivated')` after a closed_won.",
      caveats: [
        "Source-table coverage relies on the FUB webhook subscriptions appointmentsCreated/Updated, dealsCreated/Updated, peopleStageUpdated. The hourly `sweepFunnelOutcomes` cron is the safety-net — see /api/admin/transfer-handoff-funnel-diagnostics.webhook_freshness if a stage is unexpectedly empty.",
        "Map coverage warnings (`unmapped_pipeline_stage`, `unmapped_lead_stage`, `unmapped_appointment_outcome`) appear in the warnings pill until a manager visits Settings → Funnel maps and assigns each id/name to a class. Unmapped rows never advance a person silently.",
        "Settings: minCallDurationSeconds, qaApprovedRequiredForFunnel, funnelEntryDedupRule, funnelHandoffAssignmentWindowMinutes, funnelHandoffRetentionMinutesForAccepted are echoed on the funnel response so the UI tooltip can show the exact rules in effect.",
      ],
    },
    {
      id: "transfer_qa_queue_vs_kpi",
      title: "Transfer detail / QA summary vs KPI successful",
      status: "watch",
      intent:
        "Managers expect the quality-review queue to cover every successful-looking transfer in range.",
      shows:
        "Transfer detail and QA summary aggregate `transfer_events` (mostly opened when FUB delivered `ISA_TRANSFER_SUCCESSFUL` as a newly added tag). KPI successful counts first-occurrence `ISA_TRANSFER_SUCCESSFUL` in `tag_event_log` for the same filters.",
      formula:
        "Same `from`/`to` and ISA chips on both surfaces; cohort sources differ. GET `/api/stats/reconciliation` → `taggedWithoutTransferEvent` counts KPI successes with no `transfer_events` row for that lead in the window (active-roster cohort).",
      caveats: [
        "Historical `tag_event_log` rows from reconcile/backfill do not open `transfer_events` rows.",
        "POST `/api/admin/backfill-transfer-events-from-log` defaults to dry-run; `{ \"apply\": true }` inserts stale TE rows for gaps (rate-limited like reconcile-tags).",
      ],
    },
    {
      id: "settings_layer",
      title: "Global settings layer",
      status: "ok",
      intent:
        "Provide a single source of truth for thresholds, rolling-average windows, qualifying-call duration, and QA-required toggle.",
      shows:
        "GET /api/settings + PUT /api/settings backed by D1 `settings` table. SettingsProvider in the SPA wires every chart to the same hook so a threshold change immediately re-colors bands, % of target, and the funnel's qualifying stage.",
      formula:
        "loadSettings(env) merges the D1 row over `DEFAULT_DASHBOARD_SETTINGS` from `@fub-isa/shared/dashboard-config`. PUT validates and applies a partial patch.",
      caveats: [
        "The Worker accepts any cookie-authenticated user; full RBAC for settings is a future enhancement.",
      ],
    },
  ];

  const conflictLog: ValidationConflict[] = [
    {
      conflict:
        "Two candidate definitions of 'successful live transfer' (ISA_TRANSFER_SUCCESSFUL tag vs. resolved transfer_events row).",
      resolution:
        "ISA_TRANSFER_SUCCESSFUL first-occurrence rows from tag_event_log are canonical for ISA performance. Agent leaderboard uses resolved transfer_events for receive-side counts. The reconciliation route exposes the difference so neither view inflates.",
    },
    {
      conflict:
        "The KPI successful tile can exceed Transfer detail row count and QA summary total for the same range.",
      resolution:
        "Expected: KPIs read tag_event_log; QA reads transfer_events only. `taggedWithoutTransferEvent` explains the gap. POST `/api/admin/backfill-transfer-events-from-log` with `{ \"apply\": true }` materializes stale `transfer_events` for missing cohort rows so in-app QA can cover historical/backfilled successes.",
    },
    {
      conflict:
        "Frontend was bucketing in browser local time while the backend bucketed in APP_TZ.",
      resolution:
        "All bucketing now happens server-side in APP_TZ via `bucketKey`; the frontend just renders the labels via `formatBucket`. The new pace, leaderboard, and heatmap routes all read the same `enumerateBuckets` helper.",
    },
    {
      conflict:
        "Comparing hourly counts directly to daily counts mixes units.",
      resolution:
        "Every numeric series is normalized to 'transfers per day' via `countsToDailyPace` before display, OLS, or rolling-mean smoothing.",
    },
    {
      conflict:
        "Empty buckets: pure zeros misled trend; pure gaps confused operators who want a visible floor on daily views.",
      resolution:
        "`computeIsaPace` splits display vs math: daily per-ISA raw/smoothed plot 0 when count=0; hourly per-ISA still gaps on zeros. OLS trend and team median/P25/P75 stay on the math series (null on zeros). Recharts still uses `connectNulls={false}`.",
    },
  ];

  const confirmation =
    "Dashboard now reflects ISA performance, Agent transfer distribution, time-based productivity, transfer quality, and trend direction over time using a single shared transfer definition and a single shared settings layer. Reconciliation between ISA-generated and Agent-received totals is surfaced explicitly rather than reconciled silently.";

  return {
    generated_at: new Date().toISOString(),
    settings: {
      minDailyTransfers: settings.thresholds.minDailyTransfers,
      targetDailyTransfers: settings.thresholds.targetDailyTransfers,
      stretchDailyTransfers: settings.thresholds.stretchDailyTransfers,
      exceptionalDailyTransfers: settings.thresholds.exceptionalDailyTransfers,
      minCallDurationSeconds: settings.minCallDurationSeconds,
      qaApprovedRequiredForFunnel: settings.qaApprovedRequiredForFunnel,
    },
    reconciliation: recon,
    findings,
    conflict_log: conflictLog,
    confirmation,
    tag_integrity: {
      handoff_with_transfer_event_conflicts: recon.handoffWithTransferEventConflicts,
    },
    isa_outcomes: isaOutcomes,
  };
}
