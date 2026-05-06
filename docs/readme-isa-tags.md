# ISA tags in Follow Up Boss — user guide

This document is for **ISA team members and admins** who tag leads in Follow Up Boss (FUB). The **ISA Live Transfer Dashboard** ([`isa-web.theperry.group`](https://isa-web.theperry.group)) ingests these tags via webhooks and uses them for KPIs, charts, leaderboards, funnels, and reconciliation.

**Source of truth in code:** canonical strings and legacy aliases live in [`packages/shared/src/tags.ts`](../packages/shared/src/tags.ts). Deploy and migration notes for admins are in [`DEPLOY.md`](../DEPLOY.md) §11.

---

## Rules that keep reporting accurate

1. **Use the exact spellings below** when creating or editing tags in FUB. Mixed-case legacy labels (for example `ISA-Working`) are normalized when data enters the dashboard, but **Smart Lists and saved filters in FUB only match the text you configure there**. Prefer the canonical forms so FUB filters match the dashboard.

2. **Retire `TRANSFERRED TO AGENT`.** Use **`ISA-HANDOFF`** instead. The integration still understands the old phrase, but one canonical tag avoids duplicates and confusion.

3. **Live transfer outcomes use underscores; workflow tags use hyphens after `ISA-`.** Do not invent new ISA tag names—the dashboard only recognizes the seven tags listed below (plus the mapped legacy forms in `tags.ts`).

4. **Tag removals matter.** FUB does not send a dedicated “tag removed” webhook; removals arrive through **`peopleUpdated`**. If someone removes a tag only inside a note or a non-standard path, the dashboard may drift until an operator runs **Reconcile with FUB** (authenticated dashboard) or the scripted reconcile in [`DEPLOY.md`](../DEPLOY.md).

5. **Date-range KPIs count “first application” in range**, not every time a tag appears on a lead. If automations **remove and re-apply** the same tag, a new first-application time can move into the current range and inflate “today” counts. Prefer stable tagging workflows for outcomes; see the architecture note in [`memory-bank/decisions.md`](../memory-bank/decisions.md) on `tag_events` vs `tag_event_log`.

---

## Canonical tag list (all seven)

| Tag | Dashboard label (approx.) | When to use it |
|-----|---------------------------|----------------|
| `ISA_TRANSFER_SUCCESSFUL` | Transfer Successful | The ISA completed a **live transfer** that should count as success for ISA KPIs, pace (“successful” metric), and the transfer/handoff funnel (**live** path). |
| `ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE` | Attempted (Realtor Unavailable) | The ISA attempted a live transfer but the receiving agent was **unavailable** (no successful bridge). |
| `ISA_TRANSFER_UNSUCCESSFUL` | Transfer Unsuccessful | A live transfer was attempted but did **not** succeed for operational reasons (distinct from “unavailable”). |
| `ISA-HANDOFF` | Handoff (no live transfer) | The lead was handed off or dispositioned as a **handoff without counting as a live successful transfer**—for example routing to an agent outside the live-transfer workflow. Also use instead of **`TRANSFERRED TO AGENT`**. Funnel cohort can enter via **handoff** when that matches your process (see funnel settings in the app). |
| `ISA-VIEWED` | Viewed | The ISA has **opened / reviewed** the lead as part of the workflow (visibility / touch tracking). |
| `ISA-WORKING` | Working | The lead is **actively being worked** in the ISA queue (in-progress state). |
| `ISA-RECYCLE` | Recycled | The lead should return to a **recycle / nurture** path per your ISA playbook. |

**Heatmap note:** The hourly heatmap’s **“All workflow touches”** metric aggregates **`ISA-VIEWED`**, **`ISA-WORKING`**, **`ISA-RECYCLE`**, and **`ISA-HANDOFF`** only—it does **not** mix in the three `ISA_TRANSFER_*` outcome tags (those have their own KPI and heatmap modes).

---

## Quick decision guide

- **Did the ISA complete a successful live transfer to an agent?** → Apply **`ISA_TRANSFER_SUCCESSFUL`** (and ensure workflow tags reflect current state).

- **Attempted live transfer but couldn’t reach the realtor?** → **`ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE`**.

- **Attempted live transfer but it failed (other than unavailable)?** → **`ISA_TRANSFER_UNSUCCESSFUL`**.

- **Handoff / assigned out without treating it as a counted live success?** → **`ISA-HANDOFF`** (not the legacy “transferred to agent” label).

- **Pipeline hygiene (viewed / working / recycle)?** → Use **`ISA-VIEWED`**, **`ISA-WORKING`**, and **`ISA-RECYCLE`** consistently with your action plans so the dashboard’s workflow KPIs match how your team actually works leads.

---

## If numbers look wrong

1. Confirm the lead’s tags in FUB match the **canonical spellings** above.  
2. Use **Reconcile with FUB** on the dashboard (or the operator reconcile flow in [`DEPLOY.md`](../DEPLOY.md)) after bulk tag renames or webhook outages.  
3. Ask an admin to verify **Smart Lists** and automations use the same strings—not old mixed-case tags-only filters that no longer match renamed tags in FUB.

For technical onboarding (architecture, env vars, deploy), see [`docs/glossary-onboarding.md`](glossary-onboarding.md) and [`docs/architecture.md`](architecture.md).
