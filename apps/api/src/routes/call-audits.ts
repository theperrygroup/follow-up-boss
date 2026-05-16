/**
 * @file apps/api/src/routes/call-audits.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { Context } from "hono";
import type { AppContext } from "../env.js";
import {
  applySuspiciousAndRollingPenalties,
  computeBaseCallAuditResult,
  isCallAuditComplete,
  isCallAuditPersistComplete,
  isSuspiciousReason,
  legacyTransitionScoreFromHandoffTransfer,
  ratingFromFinalScore,
  type CallAuditRating,
  type CallAuditScoresInput,
} from "@fub-isa/shared/call-audit-score";
import {
  callAgeDaysUtc,
  recencyWeight,
  recencyWeightedSuspiciousPressure,
  suspiciousPressureTier,
  type SuspiciousPressureTier,
} from "@fub-isa/shared/call-audit-recency";
import {
  computeSuspiciousEscalationStatus,
  rollingRateAndPenalty,
  type SuspiciousEscalationStatus,
} from "../lib/suspicious-escalation.js";

export const callAuditsRoute = new Hono<AppContext>();

const MAX_BATCH_IDS = 100;
const MAX_COMMENT_CHARS = 8000;

const SELECT_AUDIT_FIELDS = `fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
       score_qualification, comment_qualification,
       score_transition_quality, comment_transition_quality,
       score_handoff, comment_handoff,
       score_transfer, comment_transfer,
       score_accent_intelligibility, comment_accent_intelligibility,
       score_speaking_speed, comment_speaking_speed,
       score_sentiment, comment_sentiment,
       overall_comment, computed_final_score, computed_final_rating, audit_status,
       audit_subject_isa_user_id,
       suspicious_activity, suspicious_reason, suspicious_comment,
       suspicious_flagged_at, suspicious_flagged_by,
       suspicious_penalty_applied, rolling_suspicious_rate_7d, rolling_suspicious_penalty_applied,
       suspicious_escalation_status,
       created_at, updated_at`;

type FeedContext = "live" | "historical";

type CallAuditRow = {
  fub_call_id: number;
  auditor_email: string;
  feed_context: FeedContext;
  opened_from_tag_event_id: number | null;
  call_called_at: string | null;
  score_qualification: number | null;
  comment_qualification: string | null;
  score_transition_quality: number | null;
  comment_transition_quality: string | null;
  score_handoff: number | null;
  comment_handoff: string | null;
  score_transfer: number | null;
  comment_transfer: string | null;
  score_accent_intelligibility: number | null;
  comment_accent_intelligibility: string | null;
  score_speaking_speed: number | null;
  comment_speaking_speed: string | null;
  score_sentiment: number | null;
  comment_sentiment: string | null;
  overall_comment: string | null;
  computed_final_score: number;
  computed_final_rating: CallAuditRating;
  audit_status: "draft" | "complete";
  audit_subject_isa_user_id: number | null;
  suspicious_activity: number;
  suspicious_reason: string | null;
  suspicious_comment: string | null;
  suspicious_flagged_at: string | null;
  suspicious_flagged_by: string | null;
  suspicious_penalty_applied: number;
  rolling_suspicious_rate_7d: number | null;
  rolling_suspicious_penalty_applied: number;
  suspicious_escalation_status: string | null;
  created_at: string;
  updated_at: string;
};

export type IsaSuspiciousRollup = {
  auditSubjectIsaUserId: number;
  totalAudited5d: number;
  flagged5d: number;
  rate5d: number | null;
  totalAudited7d: number;
  flagged7d: number;
  rate7d: number | null;
  totalAudited10d: number;
  flagged10d: number;
  rate10d: number | null;
  rollingPenaltyPoints7d: number;
  escalationStatus: SuspiciousEscalationStatus;
  /** Recency-weighted suspicious rate over ~30d (0–1). */
  suspiciousPressure30d: number | null;
  suspiciousPressureTier30d: SuspiciousPressureTier | null;
};

export type CallAuditResponse = {
  fubCallId: number;
  auditorEmail: string;
  feedContext: FeedContext;
  openedFromTagEventId: number | null;
  callCalledAt: string | null;
  scoreQualification: number | null;
  commentQualification: string | null;
  scoreTransitionQuality: number | null;
  commentTransitionQuality: string | null;
  scoreHandoff: number | null;
  commentHandoff: string | null;
  scoreTransfer: number | null;
  commentTransfer: string | null;
  scoreAccentIntelligibility: number | null;
  commentAccentIntelligibility: string | null;
  scoreSpeakingSpeed: number | null;
  commentSpeakingSpeed: string | null;
  scoreSentiment: number | null;
  commentSentiment: string | null;
  overallComment: string | null;
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
  auditStatus: "draft" | "complete";
  auditSubjectIsaUserId: number | null;
  suspiciousActivity: boolean;
  suspiciousReason: string | null;
  suspiciousComment: string | null;
  suspiciousFlaggedAt: string | null;
  suspiciousFlaggedBy: string | null;
  suspiciousPenaltyApplied: number;
  rollingSuspiciousRate7d: number | null;
  rollingSuspiciousPenaltyApplied: number;
  suspiciousEscalationStatus: SuspiciousEscalationStatus;
  createdAt: string;
  updatedAt: string;
};

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString();
}

function auditorEmail(c: Context<AppContext>): string {
  const fromCookie = c.var.user?.email;
  if (typeof fromCookie === "string" && fromCookie.length > 0) return fromCookie;
  if (c.env.ENVIRONMENT !== "production") return "dev@local";
  return "unknown";
}

function trimComment(s: string | null | undefined): string | null {
  if (s == null) return null;
  const t = s.trim();
  return t.length === 0 ? null : t.slice(0, MAX_COMMENT_CHARS);
}

function rowToResponse(r: CallAuditRow): CallAuditResponse {
  const esc = r.suspicious_escalation_status;
  const escalationStatus: SuspiciousEscalationStatus =
    esc === "under_review" || esc === "high_risk_manipulation" ? esc : null;
  return {
    fubCallId: r.fub_call_id,
    auditorEmail: r.auditor_email,
    feedContext: r.feed_context,
    openedFromTagEventId: r.opened_from_tag_event_id,
    callCalledAt: r.call_called_at,
    scoreQualification: r.score_qualification,
    commentQualification: r.comment_qualification,
    scoreTransitionQuality:
      r.score_transition_quality ??
      legacyTransitionScoreFromHandoffTransfer(r.score_handoff, r.score_transfer),
    commentTransitionQuality: r.comment_transition_quality,
    scoreHandoff: r.score_handoff,
    commentHandoff: r.comment_handoff,
    scoreTransfer: r.score_transfer,
    commentTransfer: r.comment_transfer,
    scoreAccentIntelligibility: r.score_accent_intelligibility,
    commentAccentIntelligibility: r.comment_accent_intelligibility,
    scoreSpeakingSpeed: r.score_speaking_speed,
    commentSpeakingSpeed: r.comment_speaking_speed,
    scoreSentiment: r.score_sentiment,
    commentSentiment: r.comment_sentiment,
    overallComment: r.overall_comment,
    computedFinalScore: r.computed_final_score,
    computedFinalRating: r.computed_final_rating,
    auditStatus: r.audit_status,
    auditSubjectIsaUserId: r.audit_subject_isa_user_id,
    suspiciousActivity: r.suspicious_activity === 1,
    suspiciousReason: r.suspicious_reason,
    suspiciousComment: r.suspicious_comment,
    suspiciousFlaggedAt: r.suspicious_flagged_at,
    suspiciousFlaggedBy: r.suspicious_flagged_by,
    suspiciousPenaltyApplied: r.suspicious_penalty_applied,
    rollingSuspiciousRate7d: r.rolling_suspicious_rate_7d,
    rollingSuspiciousPenaltyApplied: r.rolling_suspicious_penalty_applied,
    suspiciousEscalationStatus: escalationStatus,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function parseScore(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v)) return undefined;
  if (v < 1 || v > 5) return undefined;
  return v;
}

function parseFeedContext(v: unknown): FeedContext | undefined {
  if (v === undefined) return undefined;
  if (v === "live" || v === "historical") return v;
  return undefined;
}

function parseOptionalInt(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v)) return undefined;
  return v;
}

function parseOptionalString(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  return v;
}

function parseSuspiciousActivity(v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (v === true || v === false) return v;
  return undefined;
}

function scoresInputFromRow(r: CallAuditRow): CallAuditScoresInput {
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

function emptySuspiciousColumns(): Pick<
  CallAuditRow,
  | "suspicious_activity"
  | "suspicious_reason"
  | "suspicious_comment"
  | "suspicious_flagged_at"
  | "suspicious_flagged_by"
  | "suspicious_penalty_applied"
  | "rolling_suspicious_rate_7d"
  | "rolling_suspicious_penalty_applied"
  | "suspicious_escalation_status"
> {
  return {
    suspicious_activity: 0,
    suspicious_reason: null,
    suspicious_comment: null,
    suspicious_flagged_at: null,
    suspicious_flagged_by: null,
    suspicious_penalty_applied: 0,
    rolling_suspicious_rate_7d: null,
    rolling_suspicious_penalty_applied: 0,
    suspicious_escalation_status: null,
  };
}

async function fetchRollingCountsExcluding(
  db: D1Database,
  isaId: number,
  excludeFubCallId: number,
  cut7: string,
  cut10: string,
): Promise<{ t7: number; f7: number; t10: number; f10: number }> {
  const row = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND fub_call_id != ? THEN 1 ELSE 0 END) AS t7,
         SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND fub_call_id != ? AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f7,
         SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND fub_call_id != ? THEN 1 ELSE 0 END) AS t10,
         SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND fub_call_id != ? AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f10
       FROM call_audits
       WHERE audit_subject_isa_user_id = ?`,
    )
    .bind(
      cut7,
      excludeFubCallId,
      cut7,
      excludeFubCallId,
      cut10,
      excludeFubCallId,
      cut10,
      excludeFubCallId,
      isaId,
    )
    .first<{ t7: number | null; f7: number | null; t10: number | null; f10: number | null }>();
  return {
    t7: Number(row?.t7 ?? 0) || 0,
    f7: Number(row?.f7 ?? 0) || 0,
    t10: Number(row?.t10 ?? 0) || 0,
    f10: Number(row?.f10 ?? 0) || 0,
  };
}

/** Recency-weighted suspicious pressure per ISA over the last 30 days (complete audits only). */
async function loadIsaSuspiciousPressure30d(
  db: D1Database,
  isaIds: number[],
): Promise<Map<number, { pressure: number; tier: SuspiciousPressureTier }>> {
  const out = new Map<number, { pressure: number; tier: SuspiciousPressureTier }>();
  if (isaIds.length === 0) return out;
  const cut30 = isoDaysAgo(30);
  const nowMs = Date.now();
  const ph = isaIds.map(() => "?").join(", ");
  const sql = `SELECT audit_subject_isa_user_id AS isa_id,
      suspicious_activity,
      COALESCE(call_called_at, updated_at) AS ref_ts
    FROM call_audits
    WHERE audit_subject_isa_user_id IN (${ph})
      AND audit_status = 'complete'
      AND updated_at >= ?`;
  const raw = await db
    .prepare(sql)
    .bind(...isaIds, cut30)
    .all<{ isa_id: number; suspicious_activity: number; ref_ts: string }>();
  const byIsa = new Map<number, { flags: boolean[]; weights: number[] }>();
  for (const row of raw.results ?? []) {
    const id = row.isa_id;
    const age = callAgeDaysUtc(row.ref_ts, nowMs);
    const w = recencyWeight(age);
    const cur = byIsa.get(id) ?? { flags: [], weights: [] };
    cur.flags.push(row.suspicious_activity === 1);
    cur.weights.push(w);
    byIsa.set(id, cur);
  }
  for (const [id, { flags, weights }] of byIsa) {
    const p = recencyWeightedSuspiciousPressure(flags, weights);
    if (p == null) continue;
    out.set(id, { pressure: p, tier: suspiciousPressureTier(p) });
  }
  return out;
}

async function loadIsaSuspiciousRollups(
  db: D1Database,
  isaIds: number[],
): Promise<Record<string, IsaSuspiciousRollup>> {
  const out: Record<string, IsaSuspiciousRollup> = {};
  if (isaIds.length === 0) return out;
  const cut5 = isoDaysAgo(5);
  const cut7 = isoDaysAgo(7);
  const cut10 = isoDaysAgo(10);
  const ph = isaIds.map(() => "?").join(", ");
  const sql = `SELECT audit_subject_isa_user_id AS isa_id,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? THEN 1 ELSE 0 END) AS t5,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f5,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? THEN 1 ELSE 0 END) AS t7,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f7,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? THEN 1 ELSE 0 END) AS t10,
      SUM(CASE WHEN audit_status = 'complete' AND updated_at >= ? AND suspicious_activity = 1 THEN 1 ELSE 0 END) AS f10
    FROM call_audits
    WHERE audit_subject_isa_user_id IN (${ph})
    GROUP BY audit_subject_isa_user_id`;
  const raw = await db
    .prepare(sql)
    .bind(cut5, cut5, cut7, cut7, cut10, cut10, ...isaIds)
    .all<{
      isa_id: number;
      t5: number | null;
      f5: number | null;
      t7: number | null;
      f7: number | null;
      t10: number | null;
      f10: number | null;
    }>();
  for (const row of raw.results ?? []) {
    const id = row.isa_id;
    const t5 = Number(row.t5 ?? 0) || 0;
    const f5 = Number(row.f5 ?? 0) || 0;
    const t7 = Number(row.t7 ?? 0) || 0;
    const f7 = Number(row.f7 ?? 0) || 0;
    const t10 = Number(row.t10 ?? 0) || 0;
    const f10 = Number(row.f10 ?? 0) || 0;
    const rate5d = t5 > 0 ? f5 / t5 : null;
    const rate7d = t7 > 0 ? f7 / t7 : null;
    const rate10d = t10 > 0 ? f10 / t10 : null;
    const { rollingPenaltyPoints } = rollingRateAndPenalty(f7, t7);
    out[String(id)] = {
      auditSubjectIsaUserId: id,
      totalAudited5d: t5,
      flagged5d: f5,
      rate5d,
      totalAudited7d: t7,
      flagged7d: f7,
      rate7d,
      totalAudited10d: t10,
      flagged10d: f10,
      rate10d,
      rollingPenaltyPoints7d: rollingPenaltyPoints,
      escalationStatus: computeSuspiciousEscalationStatus(f7, t7, f10, t10),
      suspiciousPressure30d: null,
      suspiciousPressureTier30d: null,
    };
  }
  const pressureByIsa = await loadIsaSuspiciousPressure30d(db, isaIds);
  for (const k of Object.keys(out)) {
    const id = Number(k);
    const p = pressureByIsa.get(id);
    out[k] = {
      ...out[k]!,
      suspiciousPressure30d: p?.pressure ?? null,
      suspiciousPressureTier30d: p?.tier ?? null,
    };
  }
  return out;
}

callAuditsRoute.post("/batch", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid_body" }, 400);
  }
  const rawIds = (body as { callIds?: unknown }).callIds;
  if (!Array.isArray(rawIds)) {
    return c.json({ error: "call_ids_required" }, 400);
  }
  const callIds: number[] = [];
  for (const x of rawIds) {
    if (typeof x !== "number" || !Number.isInteger(x) || x <= 0) {
      return c.json({ error: "invalid_call_id" }, 400);
    }
    callIds.push(x);
    if (callIds.length > MAX_BATCH_IDS) {
      return c.json({ error: "call_ids_too_many" }, 400);
    }
  }
  if (callIds.length === 0) {
    return c.json({
      audits: {} as Record<string, CallAuditResponse | null>,
      isaSuspiciousRollups: {} as Record<string, IsaSuspiciousRollup>,
    });
  }

  const uniq = [...new Set(callIds)];
  const placeholders = uniq.map(() => "?").join(", ");
  const sql = `SELECT ${SELECT_AUDIT_FIELDS}
     FROM call_audits WHERE fub_call_id IN (${placeholders})`;

  const raw = await c.env.DB.prepare(sql).bind(...uniq).all();
  const rows = (raw.results ?? []) as CallAuditRow[];
  const byId = new Map(rows.map((r) => [r.fub_call_id, r]));
  const out: Record<string, CallAuditResponse | null> = {};
  for (const id of callIds) {
    const row = byId.get(id);
    out[String(id)] = row ? rowToResponse(row) : null;
  }

  const isaIds = [
    ...new Set(
      rows
        .map((r) => r.audit_subject_isa_user_id)
        .filter((x): x is number => x != null && Number.isInteger(x)),
    ),
  ];
  const isaSuspiciousRollups = await loadIsaSuspiciousRollups(c.env.DB, isaIds);

  return c.json({ audits: out, isaSuspiciousRollups });
});

callAuditsRoute.delete("/:fubCallId", async (c) => {
  const idRaw = c.req.param("fubCallId");
  const fubCallId = Number.parseInt(idRaw ?? "", 10);
  if (!Number.isInteger(fubCallId) || fubCallId <= 0) {
    return c.json({ error: "invalid_call_id" }, 400);
  }

  const callOk = await c.env.DB.prepare("SELECT 1 AS ok FROM calls WHERE fub_call_id = ? LIMIT 1")
    .bind(fubCallId)
    .first<{ ok: number }>();
  if (callOk?.ok !== 1) {
    return c.json({ error: "call_not_found" }, 404);
  }

  await c.env.DB.prepare("DELETE FROM call_audits WHERE fub_call_id = ?").bind(fubCallId).run();
  return c.body(null, 204);
});

callAuditsRoute.put("/:fubCallId", async (c) => {
  const idRaw = c.req.param("fubCallId");
  const fubCallId = Number.parseInt(idRaw ?? "", 10);
  if (!Number.isInteger(fubCallId) || fubCallId <= 0) {
    return c.json({ error: "invalid_call_id" }, 400);
  }

  const callOk = await c.env.DB.prepare("SELECT 1 AS ok FROM calls WHERE fub_call_id = ? LIMIT 1")
    .bind(fubCallId)
    .first<{ ok: number }>();
  if (callOk?.ok !== 1) {
    return c.json({ error: "call_not_found" }, 404);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid_body" }, 400);
  }
  const b = body as Record<string, unknown>;

  const existing = await c.env.DB.prepare(
    `SELECT ${SELECT_AUDIT_FIELDS}
       FROM call_audits WHERE fub_call_id = ?`,
  )
    .bind(fubCallId)
    .first<CallAuditRow>();

  const suspDefaults = emptySuspiciousColumns();
  const base: CallAuditRow =
    existing ??
    ({
      fub_call_id: fubCallId,
      auditor_email: auditorEmail(c),
      feed_context: "live",
      opened_from_tag_event_id: null,
      call_called_at: null,
      score_qualification: null,
      comment_qualification: null,
      score_transition_quality: null,
      comment_transition_quality: null,
      score_handoff: null,
      comment_handoff: null,
      score_transfer: null,
      comment_transfer: null,
      score_accent_intelligibility: null,
      comment_accent_intelligibility: null,
      score_speaking_speed: null,
      comment_speaking_speed: null,
      score_sentiment: null,
      comment_sentiment: null,
      overall_comment: null,
      computed_final_score: 0,
      computed_final_rating: "high_risk",
      audit_status: "draft",
      audit_subject_isa_user_id: null,
      ...suspDefaults,
      created_at: "",
      updated_at: "",
    } satisfies CallAuditRow);

  const merged: CallAuditRow = { ...base };

  const fc = parseFeedContext(b.feedContext);
  if (fc !== undefined) merged.feed_context = fc;

  const oi = parseOptionalInt(b.openedFromTagEventId);
  if (oi !== undefined) merged.opened_from_tag_event_id = oi;

  const cc = parseOptionalString(b.callCalledAt);
  if (cc !== undefined) merged.call_called_at = cc;

  const isaBody = parseOptionalInt(b.auditSubjectIsaUserId);
  if (isaBody !== undefined) merged.audit_subject_isa_user_id = isaBody;

  const sq = parseScore(b.scoreQualification);
  if (sq !== undefined) merged.score_qualification = sq;

  const stq = parseScore(b.scoreTransitionQuality);
  if (stq !== undefined) {
    merged.score_transition_quality = stq;
    merged.score_handoff = null;
    merged.score_transfer = null;
  } else {
    const sh = parseScore(b.scoreHandoff);
    if (sh !== undefined) merged.score_handoff = sh;
    const str = parseScore(b.scoreTransfer);
    if (str !== undefined) merged.score_transfer = str;
  }

  const sa = parseScore(b.scoreAccentIntelligibility);
  if (sa !== undefined) merged.score_accent_intelligibility = sa;

  const ss = parseScore(b.scoreSpeakingSpeed);
  if (ss !== undefined) merged.score_speaking_speed = ss;

  const snt = parseScore(b.scoreSentiment);
  if (snt !== undefined) merged.score_sentiment = snt;

  if ("commentQualification" in b) {
    const t = parseOptionalString(b.commentQualification);
    if (t !== undefined) merged.comment_qualification = trimComment(t);
  }
  if ("commentTransitionQuality" in b) {
    const t = parseOptionalString(b.commentTransitionQuality);
    if (t !== undefined) merged.comment_transition_quality = trimComment(t);
  }
  if ("commentHandoff" in b) {
    const t = parseOptionalString(b.commentHandoff);
    if (t !== undefined) merged.comment_handoff = trimComment(t);
  }
  if ("commentTransfer" in b) {
    const t = parseOptionalString(b.commentTransfer);
    if (t !== undefined) merged.comment_transfer = trimComment(t);
  }
  if ("commentAccentIntelligibility" in b) {
    const t = parseOptionalString(b.commentAccentIntelligibility);
    if (t !== undefined) merged.comment_accent_intelligibility = trimComment(t);
  }
  if ("commentSpeakingSpeed" in b) {
    const t = parseOptionalString(b.commentSpeakingSpeed);
    if (t !== undefined) merged.comment_speaking_speed = trimComment(t);
  }
  if ("commentSentiment" in b) {
    const t = parseOptionalString(b.commentSentiment);
    if (t !== undefined) merged.comment_sentiment = trimComment(t);
  }
  if ("overallComment" in b) {
    const t = parseOptionalString(b.overallComment);
    if (t !== undefined) merged.overall_comment = trimComment(t);
  }

  const prevSuspicious = base.suspicious_activity === 1;
  const susAct = parseSuspiciousActivity(b.suspiciousActivity);
  if (susAct !== undefined) {
    merged.suspicious_activity = susAct ? 1 : 0;
    if (!susAct) {
      const cleared = emptySuspiciousColumns();
      merged.suspicious_reason = cleared.suspicious_reason;
      merged.suspicious_comment = cleared.suspicious_comment;
      merged.suspicious_flagged_at = cleared.suspicious_flagged_at;
      merged.suspicious_flagged_by = cleared.suspicious_flagged_by;
      merged.suspicious_penalty_applied = cleared.suspicious_penalty_applied;
      merged.rolling_suspicious_rate_7d = cleared.rolling_suspicious_rate_7d;
      merged.rolling_suspicious_penalty_applied = cleared.rolling_suspicious_penalty_applied;
      merged.suspicious_escalation_status = cleared.suspicious_escalation_status;
    }
  }

  if (merged.suspicious_activity === 1) {
    if ("suspiciousReason" in b) {
      const r = parseOptionalString(b.suspiciousReason);
      if (r !== undefined) merged.suspicious_reason = r;
    }
    if ("suspiciousComment" in b) {
      const r = parseOptionalString(b.suspiciousComment);
      if (r !== undefined) merged.suspicious_comment = trimComment(r);
    }
  }

  merged.auditor_email = auditorEmail(c);

  const scoresIn = scoresInputFromRow(merged);
  const scoresComplete = isCallAuditComplete(scoresIn);

  if (merged.suspicious_activity === 1) {
    const reason = merged.suspicious_reason;
    if (reason == null || !isSuspiciousReason(reason)) {
      return c.json({ error: "suspicious_reason_required" }, 400);
    }
  }

  const persistComplete = isCallAuditPersistComplete(
    scoresIn,
    merged.suspicious_activity === 1,
    merged.suspicious_reason,
  );

  if (merged.suspicious_activity === 1 && !prevSuspicious) {
    const now = new Date().toISOString();
    merged.suspicious_flagged_at = now;
    merged.suspicious_flagged_by = merged.auditor_email;
  }

  const baseResult = computeBaseCallAuditResult(scoresIn);
  merged.audit_status = persistComplete ? "complete" : "draft";

  const baseForPenalties =
    scoresComplete
      ? { score: baseResult.computedFinalScore, rating: baseResult.computedFinalRating }
      : persistComplete
        ? { score: 0, rating: ratingFromFinalScore(0) }
        : { score: baseResult.computedFinalScore, rating: baseResult.computedFinalRating };

  let rollingRate7d: number | null = null;
  let rollingPenalty = 0;
  let escalation: SuspiciousEscalationStatus = null;

  const isaId = merged.audit_subject_isa_user_id;
  if (persistComplete && isaId != null && Number.isInteger(isaId)) {
    const cut7 = isoDaysAgo(7);
    const cut10 = isoDaysAgo(10);
    const ex = await fetchRollingCountsExcluding(c.env.DB, isaId, fubCallId, cut7, cut10);
    const addT = 1;
    const addF = merged.suspicious_activity === 1 ? 1 : 0;
    const t7 = ex.t7 + addT;
    const f7 = ex.f7 + addF;
    const t10 = ex.t10 + addT;
    const f10 = ex.f10 + addF;
    escalation = computeSuspiciousEscalationStatus(f7, t7, f10, t10);
    const rp = rollingRateAndPenalty(ex.f7, ex.t7);
    if (merged.suspicious_activity === 1) {
      rollingRate7d = rp.rate7d;
      rollingPenalty = rp.rollingPenaltyPoints;
    }
  }

  if (persistComplete) {
    const pen = applySuspiciousAndRollingPenalties({
      baseScore: baseForPenalties.score,
      baseRating: baseForPenalties.rating,
      suspiciousActivityFlag: merged.suspicious_activity === 1,
      suspiciousReason: merged.suspicious_reason,
      rollingPenaltyPoints: rollingPenalty,
    });
    merged.computed_final_score = pen.finalScore;
    merged.computed_final_rating = pen.finalRating;
    merged.suspicious_penalty_applied = pen.suspiciousPenaltyApplied;
    merged.rolling_suspicious_penalty_applied = pen.rollingSuspiciousPenaltyApplied;
    merged.rolling_suspicious_rate_7d =
      merged.suspicious_activity === 1 ? rollingRate7d : null;
    merged.suspicious_escalation_status = escalation;
  } else {
    merged.computed_final_score = baseResult.computedFinalScore;
    merged.computed_final_rating = baseResult.computedFinalRating;
    merged.suspicious_penalty_applied = 0;
    merged.rolling_suspicious_penalty_applied = 0;
    merged.rolling_suspicious_rate_7d = null;
    merged.suspicious_escalation_status = null;
  }

  const now = new Date().toISOString();
  const createdAt = existing?.created_at && existing.created_at.length > 0 ? existing.created_at : now;

  await c.env.DB.prepare(
    `INSERT INTO call_audits (
       fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
       score_qualification, comment_qualification,
       score_transition_quality, comment_transition_quality,
       score_handoff, comment_handoff,
       score_transfer, comment_transfer,
       score_accent_intelligibility, comment_accent_intelligibility,
       score_speaking_speed, comment_speaking_speed,
       score_sentiment, comment_sentiment,
       overall_comment, computed_final_score, computed_final_rating, audit_status,
       audit_subject_isa_user_id,
       suspicious_activity, suspicious_reason, suspicious_comment,
       suspicious_flagged_at, suspicious_flagged_by,
       suspicious_penalty_applied, rolling_suspicious_rate_7d, rolling_suspicious_penalty_applied,
       suspicious_escalation_status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(fub_call_id) DO UPDATE SET
       auditor_email = excluded.auditor_email,
       feed_context = excluded.feed_context,
       opened_from_tag_event_id = excluded.opened_from_tag_event_id,
       call_called_at = excluded.call_called_at,
       score_qualification = excluded.score_qualification,
       comment_qualification = excluded.comment_qualification,
       score_transition_quality = excluded.score_transition_quality,
       comment_transition_quality = excluded.comment_transition_quality,
       score_handoff = excluded.score_handoff,
       comment_handoff = excluded.comment_handoff,
       score_transfer = excluded.score_transfer,
       comment_transfer = excluded.comment_transfer,
       score_accent_intelligibility = excluded.score_accent_intelligibility,
       comment_accent_intelligibility = excluded.comment_accent_intelligibility,
       score_speaking_speed = excluded.score_speaking_speed,
       comment_speaking_speed = excluded.comment_speaking_speed,
       score_sentiment = excluded.score_sentiment,
       comment_sentiment = excluded.comment_sentiment,
       overall_comment = excluded.overall_comment,
       computed_final_score = excluded.computed_final_score,
       computed_final_rating = excluded.computed_final_rating,
       audit_status = excluded.audit_status,
       audit_subject_isa_user_id = excluded.audit_subject_isa_user_id,
       suspicious_activity = excluded.suspicious_activity,
       suspicious_reason = excluded.suspicious_reason,
       suspicious_comment = excluded.suspicious_comment,
       suspicious_flagged_at = excluded.suspicious_flagged_at,
       suspicious_flagged_by = excluded.suspicious_flagged_by,
       suspicious_penalty_applied = excluded.suspicious_penalty_applied,
       rolling_suspicious_rate_7d = excluded.rolling_suspicious_rate_7d,
       rolling_suspicious_penalty_applied = excluded.rolling_suspicious_penalty_applied,
       suspicious_escalation_status = excluded.suspicious_escalation_status,
       created_at = call_audits.created_at,
       updated_at = excluded.updated_at`,
  )
    .bind(
      fubCallId,
      merged.auditor_email,
      merged.feed_context,
      merged.opened_from_tag_event_id,
      merged.call_called_at,
      merged.score_qualification,
      merged.comment_qualification,
      merged.score_transition_quality ?? null,
      merged.comment_transition_quality ?? null,
      merged.score_handoff,
      merged.comment_handoff,
      merged.score_transfer,
      merged.comment_transfer,
      merged.score_accent_intelligibility,
      merged.comment_accent_intelligibility,
      merged.score_speaking_speed,
      merged.comment_speaking_speed,
      merged.score_sentiment,
      merged.comment_sentiment,
      merged.overall_comment,
      merged.computed_final_score,
      merged.computed_final_rating,
      merged.audit_status,
      merged.audit_subject_isa_user_id,
      merged.suspicious_activity,
      merged.suspicious_reason,
      merged.suspicious_comment,
      merged.suspicious_flagged_at,
      merged.suspicious_flagged_by,
      merged.suspicious_penalty_applied,
      merged.rolling_suspicious_rate_7d,
      merged.rolling_suspicious_penalty_applied,
      merged.suspicious_escalation_status,
      createdAt,
      now,
    )
    .run();

  const saved = await c.env.DB.prepare(
    `SELECT ${SELECT_AUDIT_FIELDS}
       FROM call_audits WHERE fub_call_id = ?`,
  )
    .bind(fubCallId)
    .first<CallAuditRow>();

  if (!saved) {
    return c.json({ error: "persist_failed" }, 500);
  }

  return c.json(rowToResponse(saved));
});
