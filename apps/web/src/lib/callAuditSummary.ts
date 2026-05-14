import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import { computeCallAuditBreakdown } from "@fub-isa/shared/call-audit-score";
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
};

const EMPTY_BY_RATING: Record<CallAuditRating, number> = {
  excellent: 0,
  strong: 0,
  acceptable: 0,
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

  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    n += 1;
    sum += a.computedFinalScore;
    byRating[a.computedFinalRating] += 1;
  }

  return {
    completedAuditedCalls: n,
    teamAvgScore: n > 0 ? Math.round((sum / n) * 10) / 10 : null,
    byRating,
  };
}

/** Visual band for a 0–100 dimension average (coaching emphasis). */
export type CoachingDimensionBand = "weak" | "normal" | "strong";

export function coachingBandForNorm(avg: number): CoachingDimensionBand {
  if (avg >= 80) return "strong";
  if (avg >= 50) return "normal";
  return "weak";
}

export type IsaCoachingRow = {
  isaUserId: number;
  isaLabel: string;
  completedAuditCount: number;
  avgFinalScore: number;
  avgNormQualification: number;
  avgNormHandoff: number;
  avgNormTransfer: number;
  avgNormAccentIntelligibility: number;
  avgNormSpeakingSpeed: number;
  avgNormSentiment: number;
};

export function computeCoachingByIsa(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
): IsaCoachingRow[] {
  type Agg = {
    label: string;
    n: number;
    sumFinal: number;
    sq: number;
    sh: number;
    st: number;
    sa: number;
    ssp: number;
    snt: number;
  };
  const map = new Map<number, Agg>();

  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null || r.isa_user_id == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    const bd = computeCallAuditBreakdown({
      scoreQualification: a.scoreQualification,
      scoreHandoff: a.scoreHandoff,
      scoreTransfer: a.scoreTransfer,
      scoreAccentIntelligibility: a.scoreAccentIntelligibility,
      scoreSpeakingSpeed: a.scoreSpeakingSpeed,
      scoreSentiment: a.scoreSentiment,
    });
    if (bd == null) continue;
    const label = r.isa_name ?? `User #${r.isa_user_id}`;
    const cur =
      map.get(r.isa_user_id) ??
      {
        label,
        n: 0,
        sumFinal: 0,
        sq: 0,
        sh: 0,
        st: 0,
        sa: 0,
        ssp: 0,
        snt: 0,
      };
    cur.label = label;
    cur.n += 1;
    cur.sumFinal += a.computedFinalScore;
    cur.sq += bd.normQualification;
    cur.sh += bd.normHandoff;
    cur.st += bd.normTransfer;
    cur.sa += bd.normAccentIntelligibility;
    cur.ssp += bd.normSpeakingSpeed;
    cur.snt += bd.normSentiment;
    map.set(r.isa_user_id, cur);
  }

  return [...map.entries()]
    .map(([isaUserId, v]) => {
      const n = v.n;
      const div = (x: number) => Math.round((x / n) * 10) / 10;
      return {
        isaUserId,
        isaLabel: v.label,
        completedAuditCount: n,
        avgFinalScore: Math.round((v.sumFinal / n) * 10) / 10,
        avgNormQualification: div(v.sq),
        avgNormHandoff: div(v.sh),
        avgNormTransfer: div(v.st),
        avgNormAccentIntelligibility: div(v.sa),
        avgNormSpeakingSpeed: div(v.ssp),
        avgNormSentiment: div(v.snt),
      };
    })
    .sort((a, b) => a.isaLabel.localeCompare(b.isaLabel));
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
