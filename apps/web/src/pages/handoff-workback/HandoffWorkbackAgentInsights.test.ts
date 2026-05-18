/**
 * @file apps/web/src/pages/handoff-workback/HandoffWorkbackAgentInsights.test.ts
 * @purpose Vitest — agent routing insight chart data builders.
 */

import { describe, expect, it } from "vitest";
import type { HandoffAgentWorkbackAgentRollupRow } from "@fub-isa/shared/types";
import {
  buildAgentOutcomeBars,
  buildAgentScatterPoints,
} from "./HandoffWorkbackAgentInsights.js";

function agentRow(
  partial: Partial<HandoffAgentWorkbackAgentRollupRow> &
    Pick<HandoffAgentWorkbackAgentRollupRow, "isa_user_id" | "cohort">,
): HandoffAgentWorkbackAgentRollupRow {
  return {
    isa_name: "Agent",
    touched_168h: 0,
    median_sec_to_first_outbound: null,
    attribution_tier_primary: "confirmed",
    outbound_calls_after_entry: 0,
    outbound_call_seconds_after_entry: 0,
    sms_outbound_after_entry: 0,
    email_outbound_after_entry: 0,
    engagement_score_sum: 0,
    engagement_score_mean: null,
    outcome_success: 0,
    outcome_in_flight: 0,
    outcome_fallout_no_agent: 0,
    outcome_fallout_stalled: 0,
    median_sec_to_qualifying: null,
    median_sec_to_appointment: null,
    ...partial,
  };
}

describe("buildAgentScatterPoints", () => {
  it("maps success and touched percentages", () => {
    const points = buildAgentScatterPoints(
      [
        agentRow({
          isa_user_id: 1,
          cohort: 10,
          outcome_success: 2,
          touched_168h: 8,
        }),
      ],
      "success",
    );
    expect(points[0]?.successPct).toBe(20);
    expect(points[0]?.touchedPct).toBe(80);
    expect(points[0]?.qualityPct).toBe(20);
  });

  it("uses touched pct when metric is touched", () => {
    const points = buildAgentScatterPoints(
      [agentRow({ isa_user_id: 1, cohort: 4, touched_168h: 3 })],
      "touched",
    );
    expect(points[0]?.qualityPct).toBe(75);
  });
});

describe("buildAgentOutcomeBars", () => {
  it("sorts by combined fallout share descending", () => {
    const bars = buildAgentOutcomeBars([
      agentRow({
        isa_user_id: 1,
        isa_name: "Low fallout",
        cohort: 10,
        outcome_fallout_stalled: 1,
        outcome_fallout_no_agent: 0,
      }),
      agentRow({
        isa_user_id: 2,
        isa_name: "High fallout",
        cohort: 10,
        outcome_fallout_stalled: 4,
        outcome_fallout_no_agent: 3,
      }),
    ]);
    expect(bars[0]?.agentId).toBe(2);
    expect(bars[0]?.falloutPct).toBe(70);
  });
});
