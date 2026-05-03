# Session Log

**Codename:** Hephaestus

## Template:
### YYYY-MM-DD — Session [N]
**Built:** [What was implemented]
**Decisions made:** [Any choices locked in]
**Left off at:** [Exact stopping point]
**Next session starts with:** [First thing to do next time]

---

### 2026-05-02 PM — BUILD (Cloudflare deploy: condition rewrite live)
**Built:** **`migrate:remote`** — **No migrations to apply!** **`deploy:api`** → **`fub-isa-api`** Current Version ID **`c091ad8a-e2e4-4d69-a5c9-8a96f9bf3e9b`**; **`https://fub-isa-api.tpg-cloudflare.workers.dev`**; route **`isa-web.theperry.group/api/*`**; cron **`* * * * *`** + **`0 12 * * *`**. **`build:web`** (bundle **`assets/index-DS3zwfmM.js`** 318.40 KiB / gzip 97.08 KiB; **`TransferPaceChart-BKuv3SFd.js`** 425.39 KiB / gzip 116.15 KiB) + **`deploy:web`** → preview alias **`https://965b0eca.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`** unchanged. Git **`main`** **`548c6b2`** already on **`origin/main`**.
**Decisions made:** **`register:webhooks`** skipped (Worker URL unchanged); no D1 schema delta.
**Verification:** **`npm run typecheck`** clean; prior session API Vitest **318** + web Vitest **18** on the same source. Smoke: **`/healthz`** **200** **`{"ok":true}`**; **`/api/auth/me`** + **`/api/stats/health/full`** (no cookie) **401** **`auth_required`** (cookieGuard alive); **`/`** **200** at custom domain + pages.dev fallback, both serving the new **`index-DS3zwfmM.js`**.
**Next session starts with:** operator visual QA on the live pace badge — sanity-check that long-stable ISAs no longer over-fire Non-Existence and that `⚠` glyph appears on Affluence/trend disagreement.

### 2026-05-02 PM — BUILD (condition assignment full rewrite)
**Built:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) `assignPerformanceCondition` rewritten per `condition_assignment_full_rewrite_d593d99a` plan: new `non_existence_new` enum; single-source `range = scaleCeiling − scaleFloor`; hybrid range / `sustainedHighRun` / `POWER_STREAK_BUCKETS_DAILY` / `granularity` / `chartDomain*` / `teamTotalsForTrend` / `projectionBuckets` removed; explicit gates (No Data / NE-New / zero-range Emergency / Collapsed / slope bands / 4-week Power); Power Change only inside Power-eligible branch; result adds `reason` + `trendConfirms` (with `⚠` suffix on contradiction). [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) caller + CSS map + L246 render guard updated. [`validation.ts`](apps/api/src/services/validation.ts) pace caveat rewritten. Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts) replaced with 12 Step 4 scenarios + Power-Change eligibility coverage.
**Decisions made:** ADR [decisions.md](memory-bank/decisions.md) **2026-05-02 (PM): ISA pace chart — full condition rewrite** supersedes badge tree v2 (hybrid range / 28-day Power / hour-disables-Power / Affluence downgrade all retired).
**Verification:** queued — `npm run typecheck`; `npm --workspace apps/api run test`; `npm --workspace apps/web run test`.
**Next session starts with:** verify + `deploy:api` (validation copy) + `deploy:web` (shared math + SPA caller).

### 2026-05-02 — BUILD (Cloudflare deploy: Worker + Pages)
**Built:** **`migrate:remote`** — none pending. **`deploy:api`** → **`fub-isa-api`** **`773056b5-c437-4c13-8228-a40b78c221c5`**. **`build:web`** + **`deploy:web`** → **`https://9f4b05fc.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. Git **`419cbe3`** at deploy.
**Decisions made:** **`register:webhooks`** skipped (URL unchanged).
**Verification:** typecheck + API Vitest **309** + web Vitest **18**. Smoke **`/healthz`** **`/`** **`/api/auth/me`** **200** / **200** / **401**.
**Next session starts with:** Optional pace-chart screenshot QA on production.

### 2026-05-02 — BUILD (pace badge decision tree v2)
**Built:** [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) hybrid **`computeHybridBadgeSlopeRange`**, **`relativeSlopeToCondition`** inclusive cuts (**≤ −0.15 / ≤ −0.10**), collapsed Non-Existence, Affluence downgrade (**`deltaPct < −2`**), **28**-bucket daily **`sustainedHighRun`** Power + **`granularity`**. [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) passes **`granularity`**. Vitest [`performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts). ADR **2026-05-02** [decisions.md](memory-bank/decisions.md); [`validation.ts`](apps/api/src/services/validation.ts) **`pace_chart`**.
**Decisions made:** Hybrid denominator; Power daily-only streak; hourly skips Power.
**Verification:** **`npm run typecheck`**; **`apps/api` Vitest 309**; **`apps/web` Vitest 18**.
**Next session starts with:** Optional **`deploy:web`** + manager screenshot QA on presets.

### 2026-05-03 — BUILD (pace chart scale honesty + badge spec lock)
**Built:** [`alignPaceChartYDomain`](packages/shared/src/performance-chart-math.ts) + **`divisionLabel`** suffix; Power **`histMax`** uses **`max(scaleCeiling, chartDomainCeiling)`**; [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) **`YAxis`** **`ticks`** after exceptional/`yMin=0` clamps. ADR **2026-05-03** [decisions.md](memory-bank/decisions.md); [`validation.ts`](apps/api/src/services/validation.ts) pace caveats.
**Decisions made:** Badge slope thresholds **unchanged** (spec documented, not rewritten).
**Verification:** **`npm run typecheck`**; **`apps/api` Vitest 306**; **`apps/web` Vitest 18**.
**Next session starts with:** Optional deploy **`deploy:web`**; manual pace screenshots if operators want visual sign-off.

### 2026-05-02 — BUILD (Cloudflare deploy: Hephaestus ISA dashboard live)
**Built:** Shipped **`main`** **`94bbb65`** — Worker **`fub-isa-api`** version **`f9a0fc96-0564-4b05-8763-8e1c9c9fc65e`**; Pages **`https://3da82871.fub-isa-web.pages.dev`** / **`isa-web.theperry.group`**. **`migrate:remote`** — no pending migrations.
**Decisions made:** **`register:webhooks`** skipped (URL unchanged).
**Verification:** **`npm install`**; **`npm run typecheck`**; **`npm run test`** (**303**); **`npm --workspace apps/web run test`** (**18**). Smoke **`/healthz`** **`/`** **200**; **`/api/auth/me`** **401**.
**Next session starts with:** Optional manual chart QA on production; sync **`upstream`** if org fork needs the same commit.

### 2026-05-02 — REFLECT (Hephaestus visualization + math integrity program)
**Built:** N/A — closeout only; implementation spans DV audit, chart fidelity (**CV-***), math integrity (**MATH-***), all logged in prior BUILD entries.
**Decisions made:** No new ADRs; cross-reference [decisions.md](memory-bank/decisions.md) **2026-05-02** entries.
**Verification:** **`npm run typecheck`**; **`apps/web` Vitest 18**; **`apps/api` Vitest 303**; **`python3 -m pytest -q --no-cov`** (operator re-run after final merge).
**Incomplete / follow-ups:** Production deploy completed same day (see BUILD entry above); optional manual chart scenarios per original audit plans.
**Next session starts with:** Pick next product priority outside chart program; optional **`upstream`** sync.

### 2026-05-02 — BUILD (math / statistical chart integrity)
**Built:** [`AgentReceiveLeaderboard.tsx`](apps/web/src/components/AgentReceiveLeaderboard.tsx) — **Share** / **Acceptance** percentages: one decimal + `title` two decimals (ISA leaderboard parity); [`validation.ts`](apps/api/src/services/validation.ts) — pace **`chartDomainFloor`/`chartDomainCeiling`** sentence + receiving leaderboard caveat; [`AgentReceiveLeaderboard.test.tsx`](apps/web/src/components/AgentReceiveLeaderboard.test.tsx).
**Decisions made:** [decisions.md](memory-bank/decisions.md) receiving-agent % parity entry.
**Verification:** `npm run typecheck`; **`apps/web` Vitest 18**; **`apps/api` Vitest 303**; **`python3 -m pytest -q --no-cov`**.
**Deploy:** Operator **`deploy:web`**.

### 2026-05-02 — BUILD (chart fidelity audit CV-PACE / CV-HM / CV-LB / CV-TT)
**Built:** [`packages/shared/src/performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts) — optional **`chartDomainFloor`/`chartDomainCeiling`** for badge relative slope; **`computeGroupedSixBucketTrend`** requires ≥2 finite values per older/newer half (missing buckets excluded, not zeroed). [`TransferPaceChart.tsx`](apps/web/src/components/TransferPaceChart.tsx) wires chart domain + **linear** Recharts curves + shared-tooltip ordering note. [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) footnote on **24h** color max + **Σ 8–20** column header. [`Leaderboard.tsx`](apps/web/src/components/Leaderboard.tsx) **% of target** one decimal + tooltip. Tests in [`apps/api/test/performance-chart-math.test.ts`](apps/api/test/performance-chart-math.test.ts).
**Decisions made:** [decisions.md](memory-bank/decisions.md) **2026-05-02** chart fidelity entry.
**Verification:** `npm run typecheck`; **`apps/web` Vitest 16**; **`apps/api` Vitest 303**; **`python3 -m pytest -q --no-cov`**.
**Deploy / follow-up:** Operator **`deploy:web`**; plan file not edited.

### 2026-05-02 — REFLECT (dashboard data visualization audit DV-001–DV-012)
**Built:** Same session as BUILD — waves A–D per [.cursor/plans/chart_audit_hephaestus_aebfa4f8.plan.md](../.cursor/plans/chart_audit_hephaestus_aebfa4f8.plan.md); tests [`paceChartLineStyle.test.ts`](apps/web/src/lib/paceChartLineStyle.test.ts), [`HourlyHeatmap.test.tsx`](apps/web/src/components/HourlyHeatmap.test.tsx), [`TrendSparkline.test.tsx`](apps/web/src/components/TrendSparkline.test.tsx); funnel + comm volume test updates.
**Decisions made:** [decisions.md](memory-bank/decisions.md) **2026-05-02** (UI-only encoding/a11y; no API/stat pipeline changes).
**Verification:** `npm run typecheck`; **`apps/web` Vitest 16**; root **`npm run test`** (**apps/api** **301**); **`pytest -q --no-cov`** green.
**Incomplete / follow-ups:** Operator **`deploy:web`**; optional manual **10-scenario** chart QA, axe/Lighthouse, visual regression. Plan file intentionally untouched during implementation.
**Next session starts with:** Deploy Pages when ready; optional dedicated **`TransferPaceChart`** component tests if regressions appear.

### 2026-04-30 — BUILD (ISA pace chart metric + view presets)
**Built:** `GET /api/stats/pace?metric=` (`successful`|`handoff`); [`computeIsaPace`](apps/api/src/services/pace.ts) tag routing; shared [`pace-metric.ts`](packages/shared/src/pace-metric.ts), [`performance-chart-math.ts`](packages/shared/src/performance-chart-math.ts); Dashboard metric + preset dropdowns + initial range from localStorage; TransferPaceChart overlays (scale, 6-bucket trend, condition badge, dangerous-graph, 13-week trim); leaderboard subtitle when chart shows handoff.
**Decisions made:** [decisions.md](memory-bank/decisions.md) — threshold bands only when `thresholdBandsApplicable`; presets are UI-only.
**Verification:** Vitest **255**; `npm run typecheck`; `npm run build:web`.
**Incidental:** [`settings.ts`](apps/api/src/routes/settings.ts) exhaustive `validateSettingValue` default (typed `SettingsKey` switch).
**Deploy / prod smoke:** User runs Wrangler; logged-in: toggle metric, trim wide range; optional compare to hourly heatmap handoff.

### 2026-04-30 — BUILD (scheduled TE backfill cron)
**Built:** Daily cron `0 12 * * *` → [`runScheduledTeBackfill`](apps/api/src/cron/backfillTransferEventsScheduled.ts); [`maxInserts`](apps/api/src/services/backfill-transfer-events-from-log.ts) + `truncated` on shared result type; gated **`TE_BACKFILL_SCHEDULED_ENABLED`** (default false); skips development env.
**Verification:** Vitest backfill + scheduled tests; `npm run typecheck`.
**Rollout:** Operator sets `TE_BACKFILL_SCHEDULED_ENABLED=true`, redeploys API, confirms `wrangler tail` JSON `job: te_backfill_scheduled`.

### 2026-04-30 — BUILD (KPI vs QA / transfer_events backfill)
**Built:** [`backfill-transfer-events-from-log.ts`](apps/api/src/services/backfill-transfer-events-from-log.ts); admin route + throttle; [`BackfillTransferEventsButton.tsx`](apps/web/src/components/BackfillTransferEventsButton.tsx); [`api.ts`](apps/web/src/lib/api.ts) client; Dashboard refresh slice + subtitles; validation finding + conflict_log; KPI successful tooltip; [`test/support/reconcile-transfers-mock-env.ts`](apps/api/test/support/reconcile-transfers-mock-env.ts) + **`DB.batch` → `all()`** fix for batched reconciliation queries.
**Decisions made:** [decisions.md](memory-bank/decisions.md) — materialize TE from log for QA parity; no cron auto-apply.
**Verification:** Vitest **239**; root **`npm run typecheck`** + **`npm test`**.
**Left off at:** Deploy when user runs Wrangler/Pages (`deploy:api` / `deploy:web`).
**Next session starts with:** User-prioritized work.

### 2026-04-30 — BUILD (heatmap metrics hardening)
**Built:** [`heatmap-metrics.ts`](packages/shared/src/heatmap-metrics.ts); [`heatmap.ts`](apps/api/src/services/heatmap.ts) / [`stats.ts`](apps/api/src/routes/stats.ts) consume shared map + parser; [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx); validation artifact + ADR touch-up; [`heatmap.test.ts`](apps/api/test/heatmap.test.ts) extensions.
**Decisions made:** `METRIC_TO_TAGS` + SPA select metadata live in `@fub-isa/shared` ([decisions.md](memory-bank/decisions.md) 2026-04-30 heatmap entry amended).
**Verification:** Vitest **234/234**; `npm run typecheck`; `npm run build:web`.
**Left off at:** Ready to deploy when user runs Wrangler/Pages.
**Next session starts with:** User-prioritized work.

### 2026-04-30 — BUILD (receiving-agent cohort vs KPI)
**Built:** [`computeReceivingAgentLeaderboard`](apps/api/src/services/receiving-agent-leaderboard.ts) cohort via [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts); [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) `filtered_first` on [`buildCteFragment`](apps/api/src/services/tag-events-log.ts). Test mock bind-order fixes ([`reconcile-transfers.test.ts`](apps/api/test/reconcile-transfers.test.ts), [`validation.test.ts`](apps/api/test/validation.test.ts)).
**Decisions made:** [decisions.md](memory-bank/decisions.md) 2026-04-30 — no parallel raw-log cohort for successful-tag ISA scope.
**Verification:** Vitest **228/228**; `npm run typecheck`; **`deploy:api`** Worker **`451a4169-b14c-4673-865d-01235879d7f3`**; **`build:web`** + **`deploy:web`** Pages **`https://33a6b486.fub-isa-web.pages.dev`** / production **`isa-web.theperry.group`**. Pushed **`b04726a`** → **`origin/main`**.
**Left off at:** Live in production.
**Next session starts with:** User-prioritized work.

### 2026-04-29 — REFLECT (heatmap color scale + Pages)
**Built:** [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx): **`hottest`** max count across **all 24** `row.cells` for color intensity; columns still **8–20**. Memory-bank: [activeContext.md](activeContext.md), [progress.md](progress.md), [validation-report.md](memory-bank/validation-report.md) §`hourly_heatmap`.
**Decisions made:** Intensity denominator must match API’s full bucket set so visible cells don’t brighten when off-window peaks exist.
**Verification:** `npm run build:web`; **`deploy:web`** → **`https://8cd19f30.fub-isa-web.pages.dev`**; production **`isa-web.theperry.group`**. Repo **`6f64902`**.
**Left off at:** Live; Worker unchanged (**`0875086a-…`**).
**Next session starts with:** User-prioritized work; optional fork **`CLOUDFLARE_API_TOKEN`** for CI.

### 2026-04-29 — REFLECT (hourly heatmap + Cloudflare)
**Built:** Hourly heatmap plan: [`ISA_HEATMAP_TOUCH_TAGS`](packages/shared/src/tags.ts); [`computeHourlyHeatmap`](apps/api/src/services/heatmap.ts) workflow-only touches + `requireActiveIsa: true`; [`HourlyHeatmap.tsx`](apps/web/src/components/HourlyHeatmap.tsx) 8–20 columns, label layout, visible totals; [`Dashboard.tsx`](apps/web/src/pages/Dashboard.tsx) subtitle; [`stats.ts`](apps/api/src/routes/stats.ts) + [`validation.ts`](apps/api/src/services/validation.ts); [`heatmap.test.ts`](apps/api/test/heatmap.test.ts); [validation-report.md](memory-bank/validation-report.md) §`hourly_heatmap`.
**Decisions made:** Touches metric = four workflow tags only (outcomes excluded); heatmap aligned with active-ISA gate per existing KPI ADR.
**Verification:** Vitest 228/228; typecheck + web build; **`deploy:api`** → Worker **`0875086a-f646-40a5-a153-1b4ff372bf58`**; **`deploy:web`** → **`https://6cb4cd80.fub-isa-web.pages.dev`**. Remote D1 unchanged.
**Left off at:** Production ISA dashboard reflects heatmap changes on **`isa-web.theperry.group`**.
**Next session starts with:** User-prioritized work; optional fork **`CLOUDFLARE_API_TOKEN`** for CI deploys.

### 2026-04-28 — REFLECT (quality funnel cohort + Cloudflare)
**Built:** [`quality-funnel.ts`](apps/api/src/services/quality-funnel.ts) stage 1 uses [`selectFirstOccurrenceRows`](apps/api/src/services/tag-events-log.ts) (`ISA_TRANSFER_SUCCESSFUL`, Pace-aligned: `joinIsaRoster`, `requireActiveIsa`, `isaIds`); TE query joins `isas` with **`active = 1`**. [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) bar-width explainer; [`validation.ts`](apps/api/src/services/validation.ts) funnel formula. [`quality-funnel.test.ts`](apps/api/test/quality-funnel.test.ts) fake `DB` handles `WITH first_occurrence_raw` / `FROM first_occurrence fo`; inactive-ISA expectation aligned with Pace. Branch also tightens reconciliation default active roster, leaderboard row assembly, receiving-agent row cap, ISA leaderboard `requireActiveIsa`. Memory-bank: [activeContext.md](activeContext.md), [progress.md](progress.md), this entry.
**Decisions made:** Funnel cohort must not diverge from shared `buildCteFragment` / Pace (prior inline `tag_event_log` CTE removed).
**Verification:** `npm run migrate:remote` — no pending migrations; **`npm run deploy:api`** → Worker **`86405fa6-1b9d-46fe-bfd2-3fefb7f0c062`**; **`npm run build:web`** + **`deploy:web`** → Pages **`https://d073f5b6.fub-isa-web.pages.dev`**. Vitest **228/228**; **`npm run typecheck`** green. Repo **`d13a313`** at reflect.
**Left off at:** Production Worker + Pages updated; stale preview URLs elsewhere in memory-bank remain historical unless superseded above.
**Next session starts with:** User-prioritized work; optional **`CLOUDFLARE_API_TOKEN`** on fork for CI deploys; optional Wrangler v4 upgrade (CLI warned v3 outdated).

### 2026-04-27 — Commit, push, Cloudflare deploy + memory-bank
**Built:** Confirmed `main` matches `origin` at `a4da74f`. Ran `npm run typecheck`, `npm run test` (189/189), `npm run build:web`, `npm run deploy:api`, `npm run deploy:web`. Recorded deploy IDs in [activeContext.md](memory-bank/activeContext.md) and [progress.md](memory-bank/progress.md): Worker `b5ff1603-96d1-4a57-91ff-b4415514865a`, Pages `https://c3e3b3a4.fub-isa-web.pages.dev`.
**Left off at:** Memory-bank updated; production traffic on `isa-web.theperry.group` + Worker same-origin `/api/*`.
**Next session starts with:** Product-prioritized Python SDK batch ([progress.md](memory-bank/progress.md) optional 3), or deferred dashboard items when scheduled.

### 2026-04-27 — Optional work 1, 2, 3, 4 (plan)
**Built:** Memory-bank roadmap: removed optional #6, deferred 2/3/4/8; active list 1–4. **(1)** [historyBootstrapped.ts](apps/web/src/lib/historyBootstrapped.ts) bundle split. **(2)** `GET /api/stats/qa-summary`, `QaSummaryPanel`, `qaStatus` on transfer CSV/list. **(3)** Python SDK: documented next batch still TPG-prioritized (no new endpoints this pass). **(4)** `WORKER_URL=… node scripts/register-webhooks.mjs` — 3 webhooks OK on `fub-isa-api.tpg-cloudflare.workers.dev`.
**Left off at:** Implemented on `main`; subsequently committed and deployed (see session above).
**Next session starts with:** Product-prioritized Python endpoint batch, or deferred items from `memory-bank/progress.md` when scheduled.

### 2026-04-27 — Hygiene
**Built:** Merged `feat/isa-dashboard-monorepo-deploy` into `main`, pushed to `origin`; memory-bank refresh (short **Current Focus**, deploy story, `main`/Pages alignment); `projectBrief` + `techContext` polyglot fixes; **Optional work (pick by number)** list in `progress.md`.
**Left off at:** `main` aligned with dashboard tip; next action is a numbered optional from `memory-bank/progress.md` or Python SDK work.
**Next session starts with:** If continuing dashboard work, read **Optional work** in `memory-bank/progress.md` and run PLAN or BUILD for the chosen number.

(Cursor will append entries here when you run REFLECT at end of session)

### 2026-04-28 — REFLECT (VAN + leaderboard scope verification)
**Built:** No application code changes. Ran **VAN** (full memory-bank read + summary). Verified **ISA leaderboard** ISA scope: **`range.isaIds` → `api.leaderboard` → `GET /api/stats/leaderboard?isaIds=`** + **`filterIsaIds`** on worker (`stats.ts` → tag-events-log / pace / roster helpers); documented mismatch vs an external narrative that referenced only singular **`isaId`** + raw SQL in the route (this repo uses **`isaIds`** chips + service-layer filtering).
**Decisions made:** None new (confirmation only).
**Left off at:** Memory-bank updates (**Reflection (2026-04-28)**, pace checkbox, session entry) committed together; see [activeContext.md](activeContext.md), [progress.md](progress.md), [sessions.md](sessions.md).
**Next session starts with:** User-prioritized **BUILD** (e.g. Python SDK batch), or **deploy** Worker if shipping queued API-only fixes (`pickAnchoredTransferEvent`, etc.); resolve fork **`CLOUDFLARE_API_TOKEN`** or keep manual Wrangler deploys.

### 2026-04-30 — Manager KPI tooltips, pattern alerts, definitions export
**Built:** Shared [`kpi-manager-tooltips.ts`](packages/shared/src/kpi-manager-tooltips.ts), [`kpi-pattern-alerts.ts`](packages/shared/src/kpi-pattern-alerts.ts), [`kpi-definitions-export.ts`](packages/shared/src/kpi-definitions-export.ts); [`TransferReconciliation.handoffWithTransferEventConflicts`](packages/shared/src/types.ts). [`reconcileTransfers`](apps/api/src/services/reconcile-transfers.ts) `Promise.all` with [`countHandoffWithTransferEventConflicts`](apps/api/src/services/isa-outcomes.ts); [`validation.ts`](apps/api/src/services/validation.ts) uses `recon.handoffWithTransferEventConflicts`. Web: `@floating-ui/react`, [`KpiInfoTooltip`](apps/web/src/components/KpiInfoTooltip.tsx), [`KpiPatternAlerts`](apps/web/src/components/KpiPatternAlerts.tsx), [`KpiStrip`](apps/web/src/components/KpiStrip.tsx) icons; [`Dashboard`](apps/web/src/pages/Dashboard.tsx) batches `api.reconciliation`, export HTML link, helper line; [`AgentReceiveLeaderboard`](apps/web/src/components/AgentReceiveLeaderboard.tsx) `sharedReconciliation` to dedupe fetch. Tests: [`kpi-pattern-alerts.test.ts`](apps/api/test/kpi-pattern-alerts.test.ts), reconcile mock `first()` + handoff SQL. Vitest **218**; `npm run typecheck` + `build:web` green.
**Decisions made:** Printable HTML download as manager reference; PDF via browser print from file (no pdf dependency). Pattern alerts use same summary + reconciliation objects as KPI row.
**Incomplete / follow-ups:** Optional HTTP integration test on `GET /api/stats/reconciliation` JSON only; optional explicit Print action next to Export. Deploy Worker/Pages + refresh memory-bank deploy lines when shipping.
**Next session starts with:** Commit/deploy if pending; manual QA tooltips (touch/keyboard/viewport); optional route test.

### 2026-04-29 — Transfer quality funnel anchor fix + diagnostics
**Built:** Replaced brittle `(person, calendar_day)` join with **anchor matching**: nearest `transfer_events.transferred_at` to stage-1 `first_at` within **7 days** (`pickAnchoredTransferEvent`, `FUNNEL_TE_ANCHOR_MAX_MS`) in [`apps/api/src/services/quality-funnel.ts`](apps/api/src/services/quality-funnel.ts). Added **`GET /api/admin/quality-funnel-diagnostics`** ([`apps/api/src/routes/admin.ts`](apps/api/src/routes/admin.ts)). Migration [`0010_quality_funnel_stage_copy.sql`](apps/api/migrations/0010_quality_funnel_stage_copy.sql) updates catalog labels/hints (stage 2 **Receiving agent assigned**; pending stages “not tracked yet”). [`QualityFunnel.tsx`](apps/web/src/components/QualityFunnel.tsx) pending copy **Not tracked yet**. ADR in [`memory-bank/decisions.md`](memory-bank/decisions.md); validation finding updated ([`apps/api/src/services/validation.ts`](apps/api/src/services/validation.ts)); shared type [`QualityFunnelDiagnostics`](packages/shared/src/types.ts). Vitest **209/209**; `npm run typecheck` clean.
**Decisions made:** Cohort stays first-occurrence-in-window for stage 1; stages 2–4 bind to one TE per person via bounded time proximity (documented in decisions).
**Left off at:** **Remote D1:** run `migrate:remote` (or equivalent) so **`0010`** applies on production `quality_stages`. Optional follow-up: prod sanity — same `from`/`to`/`isaIds` on `/api/admin/quality-funnel-diagnostics` vs `/api/stats/quality-funnel`. Optional schema from plan (`tag_occurred_at` on `transfer_events`) **not** implemented.
**Next session starts with:** Deploy Worker after migration; spot-check funnel + diagnostics on live data; or pick next item from [`memory-bank/progress.md`](memory-bank/progress.md).

### 2026-04-29 — Receiving agents leaderboard pipeline repair
**Built:** New [`apps/api/src/services/receiving-agent-leaderboard.ts`](apps/api/src/services/receiving-agent-leaderboard.ts) — ISA-scoped cohort aligned with [`reconcile-transfers`](apps/api/src/services/reconcile-transfers.ts) (`filtered_first` + `ISA_TRANSFER_SUCCESSFUL` in range), tiered attribution (resolved TE → snapshot `lead_snapshot_json` → `leads.last_seen_assigned_user_id`), `max(1, ceil(N×0.1))` row cut, `ReceivingAgentLeaderboardDiagnostics`. [`GET /api/stats/leaderboard`](apps/api/src/routes/stats.ts) wires `computeReceivingAgentLeaderboard` + `enrichAgentRowsWithPace`. Shared types [`AgentReceiveLeaderboardRow`](packages/shared/src/types.ts) extensions + optional `agent_leaderboard_diagnostics`. UI [`AgentReceiveLeaderboard.tsx`](apps/web/src/components/AgentReceiveLeaderboard.tsx): Share/Tier columns, c/i subcounts, empty states + diagnostics strip, reconciliation caveat line. [`validation.ts`](apps/api/src/services/validation.ts) agent_leaderboard finding updated. Tests [`apps/api/test/receiving-agent-leaderboard.test.ts`](apps/api/test/receiving-agent-leaderboard.test.ts). Vitest **203/203** at completion; `npm run typecheck` + web build green.
**Decisions made:** Left `/api/stats/reconciliation` unchanged (extended metrics only on leaderboard response per plan). Tier 4 unresolved omitted from ranked rows but counted in diagnostics. Pace/acceptance/sparklines remain TE-canonical via existing `computeAgentPace` / `computeAgentAcceptanceRates`.
**Incomplete / follow-ups:** No HTTP integration test on `/api/stats/leaderboard` JSON (plan suggested stats-transfers-style route test). No explicit `isaIds`-filter mock case in unit tests. Optional plan items **not** done: calls-table tier; secondary pace series for inferred-only agents (sparklines stay null when TE-backed pace absent). **`/reconciliation` vs leaderboard** can diverge when inferred counts attribute agents before TE resolve — UI explains in footer.
**Left off at:** Implementation merged in workspace; **deploy Worker + Pages** not recorded this session; memory-bank **activeContext/progress/decisions** not refreshed for this feature (optional).
**Next session starts with:** Commit/push if pending; deploy and smoke-test receiving board + diagnostics on prod; optionally add route test + `isaIds` unit case; consider ADR in `decisions.md` if product wants persistent attribution rules.

### REFLECT — `pickAnchoredTransferEvent` tie-break bugfix
**Built:** Tie-break in [`pickAnchoredTransferEvent`](apps/api/src/services/quality-funnel.ts) now compares `rid` to `best.transfer_event_id` (current champion) instead of a never-updated `bestId` from `inWindow[0]`. Two tests in [`apps/api/test/quality-funnel.test.ts`](apps/api/test/quality-funnel.test.ts). Full `apps/api` Vitest **225/225**.
**Incomplete / follow-ups:** Deploy Worker to production when this change ships with other API work; no ADR (implementation bug aligned with existing [decisions.md](memory-bank/decisions.md) anchor semantics).
**Next session starts with:** Commit/push if uncommitted; optional prod funnel spot-check after deploy.
