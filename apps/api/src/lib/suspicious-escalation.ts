/**
 * @file apps/api/src/lib/suspicious-escalation.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { rollingPenaltyFromRate7d } from "@fub-isa/shared/call-audit-score";

export type SuspiciousEscalationStatus = "under_review" | "high_risk_manipulation" | null;

/** Team / ISA escalation from window counts (rates 0–1 when totals positive). */
export function computeSuspiciousEscalationStatus(
  flagged7d: number,
  total7d: number,
  flagged10d: number,
  total10d: number,
): SuspiciousEscalationStatus {
  const r7 = total7d > 0 ? flagged7d / total7d : 0;
  const r10 = total10d > 0 ? flagged10d / total10d : 0;
  const high = flagged10d >= 5 || (total10d >= 12 && r10 >= 0.3);
  const under = flagged7d >= 3 || (total7d >= 8 && r7 >= 0.25);
  if (high) return "high_risk_manipulation";
  if (under) return "under_review";
  return null;
}

export function rollingRateAndPenalty(
  flaggedExcl: number,
  totalExcl: number,
): { rate7d: number | null; rollingPenaltyPoints: number } {
  if (totalExcl <= 0) return { rate7d: null, rollingPenaltyPoints: 0 };
  const rate = flaggedExcl / totalExcl;
  return {
    rate7d: rate,
    rollingPenaltyPoints: rollingPenaltyFromRate7d(rate, totalExcl),
  };
}
