/**
 * @file apps/web/src/lib/callAuditSummary.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import { computeCallAuditBreakdown } from "@fub-isa/shared/call-audit-score";
import {
  callAgeDaysUtc,
  isLowSampleSize,
  recencyWeight,
  recencyWeightedAverage,
} from "@fub-isa/shared/call-audit-recency";
import type { IsaRow } from "@fub-isa/shared/types";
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

/** Default lookback for recency-weighted aggregates (days). */
export type AuditLookbackDays = 7 | 14 | 30;

export function occurredAtLocalDayKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function callTimestampIso(row: RecentEventsRow, audit: CallAuditApiResponse): string {
  return audit.callCalledAt ?? row.last_outbound_called_at ?? row.occurred_at;
}

function inLookback(iso: string, lookbackDays: AuditLookbackDays, nowMs: number): boolean {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t >= nowMs - lookbackDays * 86400000;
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
  /** Completed audits among rows that have an outbound call id in the filtered set (within lookback). */
  completedAuditedCalls: number;
  /** Recency-weighted mean final score (primary). */
  teamAvgScore: number | null;
  /** Arithmetic mean final score over the same calls (secondary). */
  teamRawAvgScore: number | null;
  lowSampleSize: boolean;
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
  lookbackDays: AuditLookbackDays = 30,
  nowMs: number = Date.now(),
): AuditHeaderMetrics {
  const byRating: Record<CallAuditRating, number> = { ...EMPTY_BY_RATING };
  const recencyPairs: { value: number; weight: number }[] = [];
  const timestamps: string[] = [];
  let sumRaw = 0;
  let nRaw = 0;

  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    const ts = callTimestampIso(r, a);
    if (!inLookback(ts, lookbackDays, nowMs)) continue;
    nRaw += 1;
    sumRaw += a.computedFinalScore;
    byRating[a.computedFinalRating] += 1;
    recencyPairs.push({
      value: a.computedFinalScore,
      weight: recencyWeight(callAgeDaysUtc(ts, nowMs)),
    });
    timestamps.push(ts);
  }

  const teamRecency = recencyWeightedAverage(recencyPairs);
  const teamRaw = nRaw > 0 ? Math.round((sumRaw / nRaw) * 10) / 10 : null;
  const lowSample = isLowSampleSize({ completedCallTimestamps: timestamps, nowMs });

  return {
    completedAuditedCalls: nRaw,
    teamAvgScore:
      teamRecency != null ? Math.round(teamRecency * 10) / 10 : nRaw > 0 ? teamRaw : null,
    teamRawAvgScore: teamRaw,
    lowSampleSize: lowSample && nRaw > 0,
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
  /** Completed audits in this filtered view flagged as suspicious. */
  suspiciousFlaggedInView: number;
  /** Recency-weighted mean final score (primary coaching number). */
  currentQaScore: number;
  /** Arithmetic mean final score in lookback window. */
  rawAvgFinalScore: number;
  lowSampleSize: boolean;
  avgNormQualification: number;
  avgNormTransitionQuality: number;
  avgNormAccentIntelligibility: number;
  avgNormSpeakingSpeed: number;
  avgNormSentiment: number;
};

/** Roster slot with QA aggregates, or placeholder when there are no completed audits yet. */
export type IsaCoachingCard =
  | ({ hasCoachingData: true } & IsaCoachingRow)
  | {
      hasCoachingData: false;
      isaUserId: number;
      isaLabel: string;
      completedAuditCount: 0;
    };

export function isaRowDisplayLabel(r: IsaRow): string {
  const n = r.name?.trim();
  if (n) return n;
  const e = r.email?.trim();
  if (e) return e;
  return `User #${r.fub_user_id}`;
}

/**
 * When `roster` is `null` (unavailable / not loaded), returns coaching-only cards (degraded mode).
 * Otherwise one card per roster ISA (sorted by label), plus any coaching-only ISAs not on the roster.
 */
export function buildIsaCoachingCardsForRoster(
  roster: IsaRow[] | null,
  coaching: IsaCoachingRow[],
): IsaCoachingCard[] {
  if (roster == null) {
    return [...coaching]
      .map((c) => ({ hasCoachingData: true as const, ...c }))
      .sort((a, b) => a.isaLabel.localeCompare(b.isaLabel));
  }

  const coachingById = new Map(coaching.map((c) => [c.isaUserId, c]));
  const rosterIds = new Set(roster.map((r) => r.fub_user_id));

  const fromRoster: IsaCoachingCard[] = [...roster]
    .sort((a, b) => isaRowDisplayLabel(a).localeCompare(isaRowDisplayLabel(b)))
    .map((r) => {
      const c = coachingById.get(r.fub_user_id);
      if (c) {
        return { hasCoachingData: true as const, ...c };
      }
      return {
        hasCoachingData: false as const,
        isaUserId: r.fub_user_id,
        isaLabel: isaRowDisplayLabel(r),
        completedAuditCount: 0 as const,
      };
    });

  const extras: IsaCoachingCard[] = coaching
    .filter((c) => !rosterIds.has(c.isaUserId))
    .map((c) => ({ hasCoachingData: true as const, ...c }))
    .sort((a, b) => a.isaLabel.localeCompare(b.isaLabel));

  return [...fromRoster, ...extras];
}

/** Count of feed rows per ISA (e.g. filtered live activity list). Ignores null `isa_user_id`. */
export function countRowsByIsaUserId(rows: RecentEventsRow[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of rows) {
    if (r.isa_user_id == null) continue;
    const id = r.isa_user_id;
    m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
}

export function computeCoachingByIsa(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
  lookbackDays: AuditLookbackDays = 30,
  nowMs: number = Date.now(),
): IsaCoachingRow[] {
  type Agg = {
    label: string;
    suspiciousN: number;
    finals: number[];
    ts: string[];
    normsQ: number[];
    normsTr: number[];
    normsA: number[];
    normsSp: number[];
    normsSent: number[];
  };
  const map = new Map<number, Agg>();

  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null || r.isa_user_id == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    const ts = callTimestampIso(r, a);
    if (!inLookback(ts, lookbackDays, nowMs)) continue;
    const bd = computeCallAuditBreakdown({
      scoreQualification: a.scoreQualification,
      scoreTransitionQuality: a.scoreTransitionQuality,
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
        suspiciousN: 0,
        finals: [],
        ts: [],
        normsQ: [],
        normsTr: [],
        normsA: [],
        normsSp: [],
        normsSent: [],
      };
    cur.label = label;
    if (a.suspiciousActivity) cur.suspiciousN += 1;
    cur.finals.push(a.computedFinalScore);
    cur.ts.push(ts);
    cur.normsQ.push(bd.normQualification);
    cur.normsTr.push(bd.normTransitionQuality);
    cur.normsA.push(bd.normAccentIntelligibility);
    cur.normsSp.push(bd.normSpeakingSpeed);
    cur.normsSent.push(bd.normSentiment);
    map.set(r.isa_user_id, cur);
  }

  return [...map.entries()]
    .map(([isaUserId, v]) => {
      const n = v.finals.length;
      const recencyPairs = v.finals.map((score, i) => ({
        value: score,
        weight: recencyWeight(callAgeDaysUtc(v.ts[i]!, nowMs)),
      }));
      const rw = recencyWeightedAverage(recencyPairs);
      const sumRaw = v.finals.reduce((s, x) => s + x, 0);
      const rawAvg = Math.round((sumRaw / n) * 10) / 10;
      const currentQa = rw != null ? Math.round(rw * 10) / 10 : rawAvg;
      const div = (arr: number[]) => Math.round((arr.reduce((s, x) => s + x, 0) / n) * 10) / 10;
      const lowSample = isLowSampleSize({ completedCallTimestamps: v.ts, nowMs });
      return {
        isaUserId,
        isaLabel: v.label,
        completedAuditCount: n,
        suspiciousFlaggedInView: v.suspiciousN,
        currentQaScore: currentQa,
        rawAvgFinalScore: rawAvg,
        lowSampleSize: lowSample && n > 0,
        avgNormQualification: div(v.normsQ),
        avgNormTransitionQuality: div(v.normsTr),
        avgNormAccentIntelligibility: div(v.normsA),
        avgNormSpeakingSpeed: div(v.normsSp),
        avgNormSentiment: div(v.normsSent),
      };
    })
    .sort((a, b) => a.isaLabel.localeCompare(b.isaLabel));
}

/** Per-local-day raw average final score from visible completed audits (MVP trend hint). */
export function computeDailyRawAvgByDay(
  rows: RecentEventsRow[],
  audits: ReadonlyMap<number, CallAuditApiResponse | null | undefined>,
  lookbackDays: AuditLookbackDays = 14,
  nowMs: number = Date.now(),
): { day: string; avg: number; n: number }[] {
  const byDay = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const cid = r.last_outbound_fub_call_id;
    if (cid == null) continue;
    const a = audits.get(cid);
    if (!a || a.auditStatus !== "complete") continue;
    const ts = callTimestampIso(r, a);
    if (!inLookback(ts, lookbackDays, nowMs)) continue;
    const day = occurredAtLocalDayKey(ts);
    const cur = byDay.get(day) ?? { sum: 0, n: 0 };
    cur.sum += a.computedFinalScore;
    cur.n += 1;
    byDay.set(day, cur);
  }
  return [...byDay.entries()]
    .map(([day, { sum, n }]) => ({ day, avg: Math.round((sum / n) * 10) / 10, n }))
    .sort((a, b) => b.day.localeCompare(a.day));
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
