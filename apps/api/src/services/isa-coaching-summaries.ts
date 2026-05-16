/**
 * @file apps/api/src/services/isa-coaching-summaries.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import {
  computeCallAuditBreakdown,
  legacyTransitionScoreFromHandoffTransfer,
  type CallAuditScoresInput,
} from "@fub-isa/shared/call-audit-score";
import {
  callAgeDaysUtc,
  isLowSampleSize,
  recencyWeight,
  recencyWeightedAverage,
} from "@fub-isa/shared/call-audit-recency";

/** Rows returned from `loadIsaCoachingSummarySql` (snake_case + joined name). */
export type IsaCoachingAuditDbRow = {
  fub_call_id: number;
  audit_subject_isa_user_id: number;
  call_called_at: string | null;
  updated_at: string;
  computed_final_score: number;
  suspicious_activity: number;
  score_qualification: number | null;
  score_transition_quality: number | null;
  score_handoff: number | null;
  score_transfer: number | null;
  score_accent_intelligibility: number | null;
  score_speaking_speed: number | null;
  score_sentiment: number | null;
  isa_name: string | null;
};

export type IsaCoachingSummaryRow = {
  isaUserId: number;
  isaLabel: string;
  completedAuditCount: number;
  suspiciousFlaggedInView: number;
  currentQaScore: number;
  rawAvgFinalScore: number;
  lowSampleSize: boolean;
  avgNormQualification: number;
  avgNormTransitionQuality: number;
  avgNormAccentIntelligibility: number;
  avgNormSpeakingSpeed: number;
  avgNormSentiment: number;
};

function scoresInputFromDbRow(r: IsaCoachingAuditDbRow): CallAuditScoresInput {
  const tq =
    r.score_transition_quality ??
    legacyTransitionScoreFromHandoffTransfer(r.score_handoff, r.score_transfer);
  return {
    scoreQualification: r.score_qualification,
    scoreTransitionQuality: tq,
    scoreAccentIntelligibility: r.score_accent_intelligibility,
    scoreSpeakingSpeed: r.score_speaking_speed,
    scoreSentiment: r.score_sentiment,
  };
}

function refTimestampIso(r: IsaCoachingAuditDbRow): string {
  const t = r.call_called_at?.trim();
  if (t != null && t.length > 0) return t;
  return r.updated_at;
}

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

/** ISO cutoff: include audits with reference timestamp >= this instant. */
export function isoLookbackCutoff(lookbackDays: 7 | 14 | 30, nowMs: number): string {
  return new Date(nowMs - lookbackDays * 86_400_000).toISOString();
}

export const ISA_COACHING_SUMMARY_SELECT = `
SELECT ca.fub_call_id,
       ca.audit_subject_isa_user_id,
       ca.call_called_at,
       ca.updated_at,
       ca.computed_final_score,
       ca.suspicious_activity,
       ca.score_qualification,
       ca.score_transition_quality,
       ca.score_handoff,
       ca.score_transfer,
       ca.score_accent_intelligibility,
       ca.score_speaking_speed,
       ca.score_sentiment,
       i.name AS isa_name
  FROM call_audits ca
  LEFT JOIN isas i ON i.fub_user_id = ca.audit_subject_isa_user_id
 WHERE ca.audit_status = 'complete'
   AND ca.audit_subject_isa_user_id IS NOT NULL
   AND datetime(COALESCE(ca.call_called_at, ca.updated_at)) >= datetime(?)
`.trim();

export function aggregateIsaCoachingSummaries(
  rows: IsaCoachingAuditDbRow[],
  nowMs: number,
): IsaCoachingSummaryRow[] {
  const map = new Map<number, Agg>();

  for (const r of rows) {
    const isaId = r.audit_subject_isa_user_id;
    const input = scoresInputFromDbRow(r);
    const bd = computeCallAuditBreakdown(input);
    if (bd == null) continue;

    const ts = refTimestampIso(r);
    const label =
      r.isa_name?.trim() ||
      `User #${isaId}`;

    const cur =
      map.get(isaId) ??
      ({
        label,
        suspiciousN: 0,
        finals: [],
        ts: [],
        normsQ: [],
        normsTr: [],
        normsA: [],
        normsSp: [],
        normsSent: [],
      } satisfies Agg);
    cur.label = label;
    if (r.suspicious_activity === 1) cur.suspiciousN += 1;
    cur.finals.push(r.computed_final_score);
    cur.ts.push(ts);
    cur.normsQ.push(bd.normQualification);
    cur.normsTr.push(bd.normTransitionQuality);
    cur.normsA.push(bd.normAccentIntelligibility);
    cur.normsSp.push(bd.normSpeakingSpeed);
    cur.normsSent.push(bd.normSentiment);
    map.set(isaId, cur);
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
