import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import type { CallAuditApiResponse, RecentEventsRow } from "./api.js";

export type AuditListFilter = {
  rating: "all" | CallAuditRating;
  auditor: "all" | string;
  isa: "all" | number;
  day: "all" | string;
};

export const DEFAULT_AUDIT_LIST_FILTER: AuditListFilter = {
  rating: "all",
  auditor: "all",
  isa: "all",
  day: "all",
};

export function occurredAtLocalDayKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function filterRowsByAuditChips(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
  f: AuditListFilter,
): RecentEventsRow[] {
  return rows.filter((r) => {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) return true;
    const a = audits.get(cid);
    if (f.isa !== "all") {
      if (r.isa_user_id !== f.isa) return false;
    }
    if (f.day !== "all") {
      if (occurredAtLocalDayKey(r.occurred_at) !== f.day) return false;
    }
    if (f.auditor !== "all") {
      if (!a || a.auditorEmail !== f.auditor) return false;
    }
    if (f.rating !== "all") {
      if (!a || a.auditStatus !== "complete" || a.computedFinalRating !== f.rating) return false;
    }
    return true;
  });
}

export type AuditHeaderMetrics = {
  /** Completed audits among rows that have an outbound call id in the filtered set. */
  completedAuditedCalls: number;
  teamAvgScore: number | null;
  byRating: Record<CallAuditRating, number>;
  liveTransferWins: number;
  goodDelayedHandoffs: number;
  failedHandoffs: number;
  highRiskCount: number;
};

const EMPTY_BY_RATING: Record<CallAuditRating, number> = {
  excellent: 0,
  strong: 0,
  needs_coaching: 0,
  high_risk: 0,
};

export function computeAuditHeaderMetrics(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
): AuditHeaderMetrics {
  const byRating: Record<CallAuditRating, number> = { ...EMPTY_BY_RATING };
  let sum = 0;
  let n = 0;
  let liveTransferWins = 0;
  let goodDelayedHandoffs = 0;
  let failedHandoffs = 0;
  let highRiskCount = 0;

  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    n += 1;
    sum += a.computedFinalScore;
    byRating[a.computedFinalRating] += 1;
    if (a.accentTransfer === "live_transfer_completed") liveTransferWins += 1;
    if (a.accentTransfer === "good_delayed_handoff") goodDelayedHandoffs += 1;
    if (a.accentTransfer === "opportunity_lost") failedHandoffs += 1;
    if (a.computedFinalRating === "high_risk") highRiskCount += 1;
  }

  return {
    completedAuditedCalls: n,
    teamAvgScore: n > 0 ? Math.round((sum / n) * 10) / 10 : null,
    byRating,
    liveTransferWins,
    goodDelayedHandoffs,
    failedHandoffs,
    highRiskCount,
  };
}

export function formatPct(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

export function collectDistinctAuditors(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
): string[] {
  const s = new Set<string>();
  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) continue;
    const a = audits.get(cid);
    if (a?.auditorEmail) s.add(a.auditorEmail);
  }
  return [...s].sort((a, b) => a.localeCompare(b));
}

export function collectDistinctIsaKeys(rows: RecentEventsRow[]): Array<{ id: number; label: string }> {
  const m = new Map<number, string>();
  for (const r of rows) {
    if (r.isa_user_id == null) continue;
    const label = r.isa_name ?? `User #${r.isa_user_id}`;
    m.set(r.isa_user_id, label);
  }
  return [...m.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function collectDistinctDays(rows: RecentEventsRow[]): string[] {
  const s = new Set<string>();
  for (const r of rows) {
    s.add(occurredAtLocalDayKey(r.occurred_at));
  }
  return [...s].sort((a, b) => b.localeCompare(a));
}
