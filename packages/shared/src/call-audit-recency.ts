/**
 * @file packages/shared/src/call-audit-recency.ts
 * @purpose Half-life recency weights for aggregating multiple call audits without overstating stale calls.
 * @connections apps/api isa-coaching-summaries, apps/web coaching headers, call-audit-score.ts
 * @owner ISA Dashboard / Call QA
 * @last-reviewed 2026-05-15
 */

/**
 * Recency weighting for multi-call QA aggregates (not single-call scores).
 * Half-life 7d, floor 0.03 per spec.
 */

/** Full UTC calendar days between reference ISO instant and now (floor). */
export function callAgeDaysUtc(referenceIso: string, nowMs: number): number {
  const ref = Date.parse(referenceIso);
  if (!Number.isFinite(ref)) return 0;
  const refDay = Math.floor(ref / 86400000);
  const nowDay = Math.floor(nowMs / 86400000);
  return Math.max(0, nowDay - refDay);
}

/** recencyWeight = max(0.03, 0.5 ** (callAgeDays / 7)) */
export function recencyWeight(callAgeDays: number): number {
  const w = 0.5 ** (callAgeDays / 7);
  return Math.max(0.03, w);
}

export function recencyWeightedAverage(pairs: readonly { value: number; weight: number }[]): number | null {
  let sumWv = 0;
  let sumW = 0;
  for (const { value, weight } of pairs) {
    if (!Number.isFinite(value) || !Number.isFinite(weight) || weight <= 0) continue;
    sumWv += value * weight;
    sumW += weight;
  }
  if (sumW <= 0) return null;
  return sumWv / sumW;
}

export function recencyWeightedSuspiciousPressure(
  flags: readonly boolean[],
  weights: readonly number[],
): number | null {
  if (flags.length !== weights.length || flags.length === 0) return null;
  const pairs: { value: number; weight: number }[] = flags.map((f, i) => ({
    value: f ? 1 : 0,
    weight: weights[i] ?? 0,
  }));
  return recencyWeightedAverage(pairs);
}

export type LowSampleArgs = {
  /** ISO timestamps of complete audited calls (one per call). */
  completedCallTimestamps: readonly string[];
  nowMs: number;
};

/**
 * Low sample unless: ≥5 complete audits in last 7d OR ≥10 in last 14d.
 * Uses UTC day boundaries consistent with callAgeDaysUtc.
 */
export function isLowSampleSize(args: LowSampleArgs): boolean {
  const { completedCallTimestamps: stamps, nowMs } = args;
  const cut7 = nowMs - 7 * 86400000;
  const cut14 = nowMs - 14 * 86400000;
  let n7 = 0;
  let n14 = 0;
  for (const iso of stamps) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) continue;
    if (t >= cut7) n7 += 1;
    if (t >= cut14) n14 += 1;
  }
  if (n7 >= 5) return false;
  if (n14 >= 10) return false;
  return true;
}

/** Optional suspicious pressure tier for manager display. */
export type SuspiciousPressureTier = "normal" | "watch" | "concern" | "high_risk";

export function suspiciousPressureTier(pressure: number): SuspiciousPressureTier {
  if (pressure < 0.1) return "normal";
  if (pressure < 0.2) return "watch";
  if (pressure < 0.3) return "concern";
  return "high_risk";
}
