# Handoff agent work-back — metric contract (Hephaestus)

**Codename:** Hephaestus · **API:** `GET /api/stats/handoff-agent-workback` · **UI:** Handoff & transfer — agent work-back (SPA)

This document is the **canonical reference** for what the work-back tab measures, how it relates to the **transfer & handoff funnel**, and **known data limitations** from Follow Up Boss (FUB).

## Cohort

- Same first-occurrence cohort as **`GET /api/stats/transfer-handoff-funnel`**: `ISA_TRANSFER_SUCCESSFUL` (live) and/or `ISA-HANDOFF` (handoff), date range `[from, to)`, ISA roster filter, and `funnelEntryDedupRule` (`live_wins` | `handoff_wins` | `count_both`).
- Credited **ISA** comes from the tag event; **receiving agent** is resolved separately (below).

## Two time horizons (do not mix)

| Horizon | Setting / rule | Used for |
|--------|------------------|----------|
| **Fixed 7d SLA** | 168h from cohort entry | First outbound ≤24h / ≤7d counts, no-touch-7d, qualifying call ≤7d, non-ISA outbound ≤7d, stage move ≤7d, per-ISA / per-agent **`touched_168h`** and **7d SLA medians** on agent rows. |
| **Engagement activity window** | `handoffWorkbackActivityWindowDays` (default 14) | SMS/email counts, engagement score, window call totals, **slippage medians in hours** where noted, **`median_seconds_to_first_outbound_in_activity_window`** (first call strictly inside the window). |

## Receiving agent attribution (tiers)

Aligned with **`resolveReceivingAgentForWorkback`** and the receiving-agent leaderboard:

- **Live:** `transfer_events.transferred_to_agent_id` (**confirmed**); else snapshot **`assignedUserId`** on the anchor TE when ≠ credited ISA (**snapshot**); else `leads.last_seen_assigned_user_id` when ≠ ISA (**inferred**); else **unresolved**.
- **Handoff:** first `lead_assignments` row in the handoff assignment window (**confirmed**); else inferred lead assignee when ≠ ISA; else **unresolved**.

**Funnel stage 2 (“received”)** in `evaluatePerson` uses the **same rules**, so funnel counts and work-back tiers do not use divergent pathways.

## Schema versions (`schema_version`)

- **v2:** Engagement score, activity-window comms, funnel outcome buckets, extended agent row.
- **v3:** Funnel / tier alignment as above, **`workback_diagnostics`** (tier mix + `funnel_stage2_received_count` + `percentile_interpolation`), **`median_seconds_to_first_outbound_in_activity_window`**, **P90** = linear interpolation on sorted first-outbound delays (**Excel `PERCENTILE.INC`–style**, field `percentile_interpolation: "linear_inclusive"`).

Clients should treat **`schema_version >= 2`** as “rich” rows and **`>= 3`** as “diagnostics + dual median semantics”.

## Outcomes (cohort + per-agent)

Buckets match the **12-stage funnel ladder** (`evaluateFunnelStageFlags` + `classifyOutcome`):

- **Success:** closed won / commission milestones.
- **Fallout (no agent):** funnel stage 2 is false under current attribution (not a separate 7d clock).
- **Fallout (stalled):** received, but no qualifying or outbound activity in the **activity window**.
- **In-flight:** otherwise.

**Unresolved assignee** (`isa_user_id: 0` in `by_agent`) still receives **outcome and volume rollups** so cohort totals stay consistent when receiving agent id is unknown.

## Diagnostics payload (`workback_diagnostics`)

- **`receiving_tier_cohort`:** counts of cohort rows by strongest known tier (confirmed / snapshot / inferred / unresolved).
- **`funnel_stage2_received_count`:** cohort members whose funnel flags mark stage 2 true — compare to cohort size and tier mix when investigating webhook gaps.
- **`percentile_interpolation`:** documents P90 method.

## FUB / D1 limitations (operations)

- **`/calls` in FUB** can have **restricted visibility** by role; unknown callers may appear with **`personId` / user id anomalies**. Work-back uses D1 **`calls`** ingested via webhooks; gaps reduce touch rates and latency accuracy.
- **Assignment history** is not a dedicated public REST surface for full history; **`lead_assignments`** is primarily **webhook-driven** (`peopleUpdated` / assignment changes). Missing webhooks increase **inferred** / **unresolved** share — use diagnostics + funnel cohort tools to spot drift.
- **`isa_outbound_messages`** attribution depends on stable **`personId`** / user id in stored payloads.

## Verification commands

```bash
npm run typecheck
npm --workspace apps/api run test -- handoff-agent-workback transfer-handoff-funnel
npm --workspace apps/web run test -- HandoffWorkbackPage
```

## Related code

| Area | Path |
|------|------|
| Work-back service | `apps/api/src/services/handoff-agent-workback.ts` |
| Receiving agent resolution | `apps/api/src/services/receiving-agent-resolve.ts` |
| Funnel + `evaluatePerson` | `apps/api/src/services/transfer-handoff-funnel.ts` |
| Shared types | `packages/shared/src/types.ts` |
| SPA | `apps/web/src/pages/HandoffWorkbackPage.tsx` |
