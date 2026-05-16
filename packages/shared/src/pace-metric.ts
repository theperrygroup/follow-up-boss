/**
 * @file packages/shared/src/pace-metric.ts
 * @purpose Map pace chart metric selector to canonical ISA tags for successful vs handoff streams.
 * @connections apps/api pace series, apps/web TransferPaceChart, packages/shared/types.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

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
