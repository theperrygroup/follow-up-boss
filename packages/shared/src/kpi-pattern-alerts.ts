/**
 * @file packages/shared/src/kpi-pattern-alerts.ts
 * @purpose Derive dashboard pattern alerts from KPI summary + reconciliation without extra API calls.
 * @connections apps/web KpiPatternAlerts, packages/shared/types.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

import type { KpiSummary, TransferReconciliation } from "./types.js";

export type PatternAlertSeverity = "warning" | "alert";

export interface PatternAlert {
  id: string;
  message: string;
  severity: PatternAlertSeverity;
}

/** Reconciliation payload including extended conflict count from GET /api/stats/reconciliation. */
export type ReconciliationForAlerts = TransferReconciliation;

/**
 * Derive manager-facing pattern alerts from the same summary + reconciliation
 * objects shown on the dashboard (same filters / date range).
 *
 * When `reconciliation` is null, reconciliation-backed alerts are omitted (avoid false positives).
 */
export function computeKpiPatternAlerts(
  summary: KpiSummary | null,
  reconciliation: ReconciliationForAlerts | null,
): PatternAlert[] {
  const out: PatternAlert[] = [];

  if (summary) {
    if (summary.viewed > 50 && summary.working < 10) {
      out.push({
        id: "high_review_low_action",
        severity: "alert",
        message:
          "Alert: High review, low action. ISAs may be cherry-picking leads.",
      });
    }
  }

  if (summary && reconciliation) {
    if (reconciliation.handoffWithTransferEventConflicts > 0) {
      out.push({
        id: "handoff_transfer_conflict",
        severity: "alert",
        message:
          "Conflict: Lead has handoff and transfer tags. Audit required.",
      });
    }

    if (reconciliation.taggedWithoutTransferEvent > 0) {
      out.push({
        id: "success_exceeds_transfer_evidence",
        severity: "alert",
        message:
          "Data mismatch: Successful transfers exceed call logs. Verify tagging accuracy.",
      });
    }
  }

  if (summary) {
    const attemptsDenom =
      summary.successful +
      summary.attempted_unavailable +
      summary.unsuccessful;
    // Without successful outcomes in the denominator, share-unavailable is not a
    // meaningful "agent pickup" signal (filters / attribution can zero successful).
    if (attemptsDenom > 0 && summary.successful > 0) {
      const shareUnavailable = summary.attempted_unavailable / attemptsDenom;
      if (shareUnavailable > 0.2) {
        out.push({
          id: "agent_availability",
          severity: "alert",
          message:
            "Agent availability issue: Review on-deck agent schedules.",
        });
      }
    }
  }

  return out;
}
