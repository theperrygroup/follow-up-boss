/**
 * @file apps/api/test/kpi-pattern-alerts.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (kpi-pattern-alerts.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { computeKpiPatternAlerts } from "@fub-isa/shared";
import type { KpiSummary, TransferReconciliation } from "@fub-isa/shared/types";

function recon(partial: Partial<TransferReconciliation>): TransferReconciliation {
  return {
    from: "",
    to: "",
    isaGeneratedTotal: 0,
    agentReceivedTotal: 0,
    inFlightMonitoring: 0,
    staleUnreceived: 0,
    taggedWithoutTransferEvent: 0,
    receivedWithoutTag: 0,
    netMismatch: 0,
    handoffWithTransferEventConflicts: 0,
    ...partial,
  };
}

function summary(partial: Partial<KpiSummary>): KpiSummary {
  return {
    from: "",
    to: "",
    successful: 0,
    attempted_unavailable: 0,
    unsuccessful: 0,
    working: 0,
    recycled: 0,
    viewed: 0,
    handoff: 0,
    unique_leads_touched: 0,
    active_isas: 0,
    ...partial,
  };
}

describe("computeKpiPatternAlerts", () => {
  it("returns empty when summary is null", () => {
    expect(computeKpiPatternAlerts(null, recon({}))).toEqual([]);
  });

  it("fires high review / low action from summary only", () => {
    const alerts = computeKpiPatternAlerts(
      summary({ viewed: 51, working: 9 }),
      null,
    );
    expect(alerts.some((a) => a.id === "high_review_low_action")).toBe(true);
  });

  it("does not fire high review when viewed <= 50", () => {
    const alerts = computeKpiPatternAlerts(
      summary({ viewed: 50, working: 0 }),
      null,
    );
    expect(alerts.some((a) => a.id === "high_review_low_action")).toBe(false);
  });

  it("fires handoff conflict when reconciliation shows conflicts", () => {
    const alerts = computeKpiPatternAlerts(
      summary({}),
      recon({ handoffWithTransferEventConflicts: 2 }),
    );
    expect(alerts.some((a) => a.id === "handoff_transfer_conflict")).toBe(true);
  });

  it("does not fire reconciliation-backed alerts when recon is null", () => {
    const alerts = computeKpiPatternAlerts(
      summary({ viewed: 100 }),
      null,
    );
    expect(alerts.some((a) => a.id === "handoff_transfer_conflict")).toBe(
      false,
    );
    expect(alerts.some((a) => a.id === "success_exceeds_transfer_evidence")).toBe(
      false,
    );
  });

  it("fires data mismatch when taggedWithoutTransferEvent > 0", () => {
    const alerts = computeKpiPatternAlerts(
      summary({}),
      recon({ taggedWithoutTransferEvent: 1 }),
    );
    expect(alerts.some((a) => a.id === "success_exceeds_transfer_evidence")).toBe(
      true,
    );
  });

  it("skips agent availability when denominator is zero", () => {
    const alerts = computeKpiPatternAlerts(
      summary({
        successful: 0,
        attempted_unavailable: 0,
        unsuccessful: 0,
      }),
      recon({}),
    );
    expect(alerts.some((a) => a.id === "agent_availability")).toBe(false);
  });

  it("does not fire agent availability when successful is zero (misleading share)", () => {
    const alerts = computeKpiPatternAlerts(
      summary({
        successful: 0,
        attempted_unavailable: 10,
        unsuccessful: 0,
      }),
      recon({}),
    );
    expect(alerts.some((a) => a.id === "agent_availability")).toBe(false);
  });

  it("fires agent availability when unavailable share exceeds 20%", () => {
    const alerts = computeKpiPatternAlerts(
      summary({
        successful: 3,
        attempted_unavailable: 3,
        unsuccessful: 4,
      }),
      recon({}),
    );
    expect(alerts.some((a) => a.id === "agent_availability")).toBe(true);
  });

  it("does not fire agent availability at exactly 20%", () => {
    const alerts = computeKpiPatternAlerts(
      summary({
        successful: 4,
        attempted_unavailable: 2,
        unsuccessful: 4,
      }),
      recon({}),
    );
    expect(alerts.some((a) => a.id === "agent_availability")).toBe(false);
  });
});
