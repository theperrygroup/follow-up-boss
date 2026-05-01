import type { IsaTag } from "./tags.js";

/** Pace chart metric (subset of heatmap KPI tags). */
export type PaceChartMetric = "successful" | "handoff";

export const PACE_METRIC_TO_TAG: Record<PaceChartMetric, IsaTag> = {
  successful: "ISA_TRANSFER_SUCCESSFUL",
  handoff: "ISA-HANDOFF",
};

/** Parse `metric` query param; unknown → `successful`. */
export function parsePaceChartMetric(raw: string | null | undefined): PaceChartMetric {
  if (raw === "handoff") return "handoff";
  if (raw === "successful") return "successful";
  return "successful";
}
