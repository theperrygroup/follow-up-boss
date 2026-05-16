/**
 * @file packages/shared/src/kpi-manager-tooltips.ts
 * @purpose KPI strip tooltip copy and grouping for the ISA dashboard manager view.
 * @connections apps/web KpiStrip, heatmap-metrics.ts, kpi-definitions-export.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

import { TAG_LABELS } from "./tags.js";

/** Seven KPI strip keys (first-occurrence counts from tag_event_log). */
export type KpiTooltipKey =
  | "successful"
  | "attempted_unavailable"
  | "unsuccessful"
  | "working"
  | "recycled"
  | "viewed"
  | "handoff";

export type KpiTooltipGroupId =
  | "workflow_state"
  | "workflow_completion"
  | "live_transfer_outcome";

export interface KpiTooltipGroup {
  id: KpiTooltipGroupId;
  label: string;
  /** Header stripe color in tooltips (metric family). */
  headerColor: string;
}

export const KPI_TOOLTIP_GROUPS: Record<KpiTooltipGroupId, KpiTooltipGroup> = {
  workflow_state: {
    id: "workflow_state",
    label: "Workflow State",
    headerColor: "#3b82f6",
  },
  workflow_completion: {
    id: "workflow_completion",
    label: "Workflow Completion",
    headerColor: "#10b981",
  },
  live_transfer_outcome: {
    id: "live_transfer_outcome",
    label: "Live Transfer Outcome",
    headerColor: "#f59e0b",
  },
};

export interface KpiTooltipDefinition {
  key: KpiTooltipKey;
  /** Dashboard tile label (matches TAG_LABELS where applicable). */
  displayLabel: string;
  /** Canonical FUB tag string. */
  rawTag: string;
  groupId: KpiTooltipGroupId;
  managementMeaning: string;
  managementInsight: string;
  auditNote: string;
  /** Optional cross-links to pattern alerts or caveats. */
  patternReferences?: string[];
}

export const KPI_TOOLTIP_DEFINITIONS: readonly KpiTooltipDefinition[] = [
  {
    key: "successful",
    displayLabel: TAG_LABELS.ISA_TRANSFER_SUCCESSFUL,
    rawTag: "ISA_TRANSFER_SUCCESSFUL",
    groupId: "live_transfer_outcome",
    managementMeaning:
      "A live three-way transfer was completed and the agent and lead were connected.",
    managementInsight:
      "This is the highest-value ISA outcome. Monitor by ISA, agent, source, and time-of-day. Low success rates may indicate agent availability issues, weak timing, or poor call setup.",
    auditNote:
      "Counted from tag_event_log (first occurrence in range), not from transfer_events. Transfer detail and QA summary list transfer_events only — they can be lower when successes never opened a TE row. Use reconciliation taggedWithoutTransferEvent and optional admin backfill when QA must match KPI breadth.",
    patternReferences: ["Data mismatch alert uses tagged-without-transfer-event counts."],
  },
  {
    key: "attempted_unavailable",
    displayLabel: TAG_LABELS.ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE,
    rawTag: "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
    groupId: "live_transfer_outcome",
    managementMeaning:
      "The ISA attempted a live transfer but the agent did not answer or was unavailable.",
    managementInsight:
      "This is usually an agent-side failure, not an ISA execution failure. Use it to identify poor agent pickup behavior and weak on-deck coverage.",
    auditNote:
      "Confirm there is transfer-attempt evidence before counting this outcome. Do not penalize the ISA if the attempt is verified.",
    patternReferences: ["Agent availability alert uses share of attempted-unavailable vs all live outcomes."],
  },
  {
    key: "unsuccessful",
    displayLabel: TAG_LABELS.ISA_TRANSFER_UNSUCCESSFUL,
    rawTag: "ISA_TRANSFER_UNSUCCESSFUL",
    groupId: "live_transfer_outcome",
    managementMeaning:
      "A live transfer was attempted but failed for another reason such as lead hang-up, bad number, disconnect, or process failure.",
    managementInsight:
      "Separate this from agent-unavailable failures. Elevated Other failures may indicate data-quality issues, transfer timing problems, or poor transfer scripting.",
    auditNote:
      "Review call evidence or recordings where possible to verify whether the ISA followed transfer process correctly.",
  },
  {
    key: "working",
    displayLabel: TAG_LABELS["ISA-WORKING"],
    rawTag: "ISA-WORKING",
    groupId: "workflow_state",
    managementMeaning:
      "The ISA is actively calling, texting, or following up.",
    managementInsight:
      "This is the leading indicator of outbound effort. If Working is high but Handoffs and Transfers are low, investigate script quality, lead quality, or contact strategy.",
    auditNote:
      "Ensure this tag is removed or superseded when a final outcome tag is applied.",
    patternReferences: ["High Viewed / low Working pattern alert."],
  },
  {
    key: "recycled",
    displayLabel: TAG_LABELS["ISA-RECYCLE"],
    rawTag: "ISA-RECYCLE",
    groupId: "workflow_state",
    managementMeaning:
      "The lead is not ready now and is returned to long-term nurture.",
    managementInsight:
      "Track recycle rate by source. High recycle from one source may indicate poor lead quality, weak qualification, or poor lead-source fit.",
    auditNote:
      "This is a legitimate workflow completion if the lead was actively worked before recycle.",
  },
  {
    key: "viewed",
    displayLabel: TAG_LABELS["ISA-VIEWED"],
    rawTag: "ISA-VIEWED",
    groupId: "workflow_state",
    managementMeaning:
      "The ISA opened the lead in Follow Up Boss and is aware of it.",
    managementInsight:
      "High Viewed counts with low Working counts may indicate browsing without action. Monitor time-to-first-touch and conversion from Viewed to Working.",
    auditNote: "Viewed alone does not qualify as bonus-producing activity.",
    patternReferences: ["High Viewed / low Working pattern alert."],
  },
  {
    key: "handoff",
    displayLabel: TAG_LABELS["ISA-HANDOFF"],
    rawTag: "ISA-HANDOFF",
    groupId: "workflow_completion",
    managementMeaning:
      "The ISA qualified the lead and assigned them to an agent without completing a live transfer.",
    managementInsight:
      "Common for listing requests, info requests, or buyers who want a showing before a live conversation. This distinguishes assignment from true live transfer performance.",
    auditNote:
      "If call-transfer evidence exists for the same lead, this tag may be incorrect and should be audited.",
    patternReferences: ["Handoff vs transfer-event conflict count from reconciliation."],
  },
];

const BY_KEY: Map<KpiTooltipKey, KpiTooltipDefinition> = new Map(
  KPI_TOOLTIP_DEFINITIONS.map((d) => [d.key, d]),
);

export function getKpiTooltipDefinition(key: KpiTooltipKey): KpiTooltipDefinition {
  const d = BY_KEY.get(key);
  if (!d) {
    throw new Error(`Unknown KPI tooltip key: ${key}`);
  }
  return d;
}
