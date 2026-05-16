/**
 * @file packages/shared/src/heatmap-metrics.ts
 * @purpose Map heatmap metric keys to tag_event_log filters and SPA `<select>` structure for manager heatmaps.
 * @connections apps/api heatmap service, apps/web HourlyHeatmap, kpi-manager-tooltips.ts, tags.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

/**
 * Hourly heatmap metric ↔ tag_event_log filter mapping and SPA select structure.
 * Keeps Worker tag filters and KPI tooltip labels in sync.
 */

import {
  KPI_TOOLTIP_DEFINITIONS,
  KPI_TOOLTIP_GROUPS,
  type KpiTooltipGroupId,
} from "./kpi-manager-tooltips.js";
import { ISA_HEATMAP_TOUCH_TAGS, ISA_TAGS, type IsaTag } from "./tags.js";
import type { HeatmapMetric } from "./types.js";

/** Tag filter fragment for `selectFirstOccurrenceRows`. */
export type HeatmapTagFilter = {
  tag?: IsaTag;
  tags?: readonly IsaTag[];
};

export const METRIC_TO_TAGS = {
  all: { tags: ISA_TAGS },
  successful: { tag: "ISA_TRANSFER_SUCCESSFUL" },
  attempted_unavailable: { tag: "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE" },
  unsuccessful: { tag: "ISA_TRANSFER_UNSUCCESSFUL" },
  working: { tag: "ISA-WORKING" },
  recycled: { tag: "ISA-RECYCLE" },
  viewed: { tag: "ISA-VIEWED" },
  handoff: { tag: "ISA-HANDOFF" },
  touches: { tags: ISA_HEATMAP_TOUCH_TAGS },
} satisfies Record<HeatmapMetric, HeatmapTagFilter>;

const KPI_GROUP_ORDER: readonly KpiTooltipGroupId[] = [
  "live_transfer_outcome",
  "workflow_state",
  "workflow_completion",
] as const;

export interface HeatmapMetricSelectGroup {
  label: string;
  options: ReadonlyArray<{ value: HeatmapMetric; label: string }>;
}

/**
 * `<optgroup>` data for the heatmap metric `<select>`: synthetic "All",
 * then KPI tooltip groups in fixed order, with legacy `touches` under
 * Workflow Completion after `handoff`.
 */
export const HEATMAP_METRIC_SELECT_STRUCTURE: readonly HeatmapMetricSelectGroup[] =
  [
    {
      label: "All",
      options: [{ value: "all", label: "All KPIs" }],
    },
    ...KPI_GROUP_ORDER.map((groupId) => {
      const base = KPI_TOOLTIP_DEFINITIONS.filter((d) => d.groupId === groupId).map(
        (d) => ({
          value: d.key as HeatmapMetric,
          label: d.displayLabel,
        }),
      );
      if (groupId === "workflow_completion") {
        return {
          label: KPI_TOOLTIP_GROUPS[groupId].label,
          options: [
            ...base,
            { value: "touches" as const, label: "All workflow touches" },
          ],
        };
      }
      return {
        label: KPI_TOOLTIP_GROUPS[groupId].label,
        options: base,
      };
    }),
  ];

/** Every selectable metric value (for client-side validation). */
export const HEATMAP_METRIC_VALUES: ReadonlySet<HeatmapMetric> = new Set(
  HEATMAP_METRIC_SELECT_STRUCTURE.flatMap((g) => g.options.map((o) => o.value)),
);

export function parseHeatmapMetric(
  param: string | null | undefined,
): HeatmapMetric {
  const raw = param?.trim();
  if (!raw) return "successful";
  return Object.hasOwn(METRIC_TO_TAGS, raw)
    ? (raw as HeatmapMetric)
    : "successful";
}

/** Short noun phrase for heatmap cell tooltips (after the count). */
export function heatmapMetricKindLabel(metric: HeatmapMetric): string {
  switch (metric) {
    case "all":
      return "KPI first-occurrence events";
    case "successful":
      return "successful transfers";
    case "attempted_unavailable":
      return "attempted (realtor unavailable)";
    case "unsuccessful":
      return "unsuccessful transfers";
    case "working":
      return "working tags";
    case "recycled":
      return "recycled tags";
    case "viewed":
      return "viewed tags";
    case "handoff":
      return "handoff tags";
    case "touches":
      return "workflow tag touches";
    default: {
      const _exhaustive: never = metric;
      return _exhaustive;
    }
  }
}
