import { Hono } from "hono";
import type { Context } from "hono";
import type { AppContext } from "../env.js";
import {
  computeCallAuditResult,
  type CallAuditRating,
  type HandoffAccent,
  type QualificationAccent,
  type TransferAccent,
  isHandoffAccent,
  isQualificationAccent,
  isTransferAccent,
  type CallAuditScoresInput,
} from "@fub-isa/shared/call-audit-score";

export const callAuditsRoute = new Hono<AppContext>();

const MAX_BATCH_IDS = 100;
const MAX_COMMENT_CHARS = 8000;

type FeedContext = "live" | "historical";

type CallAuditRow = {
  fub_call_id: number;
  auditor_email: string;
  feed_context: FeedContext;
  opened_from_tag_event_id: number | null;
  call_called_at: string | null;
  score_qualification: number | null;
  accent_qualification: string | null;
  comment_qualification: string | null;
  score_handoff: number | null;
  accent_handoff: string | null;
  comment_handoff: string | null;
  score_transfer: number | null;
  accent_transfer: string | null;
  comment_transfer: string | null;
  overall_comment: string | null;
  computed_final_score: number;
  computed_final_rating: CallAuditRating;
  audit_status: "draft" | "complete";
  created_at: string;
  updated_at: string;
};

export type CallAuditResponse = {
  fubCallId: number;
  auditorEmail: string;
  feedContext: FeedContext;
  openedFromTagEventId: number | null;
  callCalledAt: string | null;
  scoreQualification: number | null;
  accentQualification: QualificationAccent | null;
  commentQualification: string | null;
  scoreHandoff: number | null;
  accentHandoff: HandoffAccent | null;
  commentHandoff: string | null;
  scoreTransfer: number | null;
  accentTransfer: TransferAccent | null;
  commentTransfer: string | null;
  overallComment: string | null;
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
  auditStatus: "draft" | "complete";
  createdAt: string;
  updatedAt: string;
};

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
  return {
    fubCallId: r.fub_call_id,
    auditorEmail: r.auditor_email,
    feedContext: r.feed_context,
    openedFromTagEventId: r.opened_from_tag_event_id,
    callCalledAt: r.call_called_at,
    scoreQualification: r.score_qualification,
    accentQualification: isQualificationAccent(r.accent_qualification) ? r.accent_qualification : null,
    commentQualification: r.comment_qualification,
    scoreHandoff: r.score_handoff,
    accentHandoff: isHandoffAccent(r.accent_handoff) ? r.accent_handoff : null,
    commentHandoff: r.comment_handoff,
    scoreTransfer: r.score_transfer,
    accentTransfer: isTransferAccent(r.accent_transfer) ? r.accent_transfer : null,
    commentTransfer: r.comment_transfer,
    overallComment: r.overall_comment,
    computedFinalScore: r.computed_final_score,
    computedFinalRating: r.computed_final_rating,
    auditStatus: r.audit_status,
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

function scoresInputFromRow(r: CallAuditRow): CallAuditScoresInput {
  return {
    scoreQualification: r.score_qualification,
    scoreHandoff: r.score_handoff,
    scoreTransfer: r.score_transfer,
    accentQualification: isQualificationAccent(r.accent_qualification) ? r.accent_qualification : null,
    accentHandoff: isHandoffAccent(r.accent_handoff) ? r.accent_handoff : null,
    accentTransfer: isTransferAccent(r.accent_transfer) ? r.accent_transfer : null,
  };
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
    return c.json({ audits: {} as Record<string, CallAuditResponse | null> });
  }

  const uniq = [...new Set(callIds)];
  const placeholders = uniq.map(() => "?").join(", ");
  const sql = `SELECT fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
       score_qualification, accent_qualification, comment_qualification,
       score_handoff, accent_handoff, comment_handoff,
       score_transfer, accent_transfer, comment_transfer,
       overall_comment, computed_final_score, computed_final_rating, audit_status,
       created_at, updated_at
     FROM call_audits WHERE fub_call_id IN (${placeholders})`;

  const raw = await c.env.DB.prepare(sql).bind(...uniq).all();
  const rows = (raw.results ?? []) as CallAuditRow[];
  const byId = new Map(rows.map((r) => [r.fub_call_id, r]));
  const out: Record<string, CallAuditResponse | null> = {};
  for (const id of callIds) {
    const row = byId.get(id);
    out[String(id)] = row ? rowToResponse(row) : null;
  }
  return c.json({ audits: out });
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
    `SELECT fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
            score_qualification, accent_qualification, comment_qualification,
            score_handoff, accent_handoff, comment_handoff,
            score_transfer, accent_transfer, comment_transfer,
            overall_comment, computed_final_score, computed_final_rating, audit_status,
            created_at, updated_at
       FROM call_audits WHERE fub_call_id = ?`,
  )
    .bind(fubCallId)
    .first<CallAuditRow>();

  const base: CallAuditRow =
    existing ??
    ({
      fub_call_id: fubCallId,
      auditor_email: auditorEmail(c),
      feed_context: "live",
      opened_from_tag_event_id: null,
      call_called_at: null,
      score_qualification: null,
      accent_qualification: null,
      comment_qualification: null,
      score_handoff: null,
      accent_handoff: null,
      comment_handoff: null,
      score_transfer: null,
      accent_transfer: null,
      comment_transfer: null,
      overall_comment: null,
      computed_final_score: 0,
      computed_final_rating: "high_risk",
      audit_status: "draft",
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

  const sq = parseScore(b.scoreQualification);
  if (sq !== undefined) merged.score_qualification = sq;

  const sh = parseScore(b.scoreHandoff);
  if (sh !== undefined) merged.score_handoff = sh;

  const st = parseScore(b.scoreTransfer);
  if (st !== undefined) merged.score_transfer = st;

  if ("accentQualification" in b) {
    const v = b.accentQualification;
    if (v === null) merged.accent_qualification = null;
    else if (typeof v === "string") {
      if (!isQualificationAccent(v)) {
        return c.json({ error: "invalid_accent_qualification" }, 400);
      }
      merged.accent_qualification = v;
    } else return c.json({ error: "invalid_accent_qualification" }, 400);
  }

  if ("accentHandoff" in b) {
    const v = b.accentHandoff;
    if (v === null) merged.accent_handoff = null;
    else if (typeof v === "string") {
      if (!isHandoffAccent(v)) {
        return c.json({ error: "invalid_accent_handoff" }, 400);
      }
      merged.accent_handoff = v;
    } else return c.json({ error: "invalid_accent_handoff" }, 400);
  }

  if ("accentTransfer" in b) {
    const v = b.accentTransfer;
    if (v === null) merged.accent_transfer = null;
    else if (typeof v === "string") {
      if (!isTransferAccent(v)) {
        return c.json({ error: "invalid_accent_transfer" }, 400);
      }
      merged.accent_transfer = v;
    } else return c.json({ error: "invalid_accent_transfer" }, 400);
  }

  if ("commentQualification" in b) {
    const t = parseOptionalString(b.commentQualification);
    if (t !== undefined) merged.comment_qualification = trimComment(t);
  }
  if ("commentHandoff" in b) {
    const t = parseOptionalString(b.commentHandoff);
    if (t !== undefined) merged.comment_handoff = trimComment(t);
  }
  if ("commentTransfer" in b) {
    const t = parseOptionalString(b.commentTransfer);
    if (t !== undefined) merged.comment_transfer = trimComment(t);
  }
  if ("overallComment" in b) {
    const t = parseOptionalString(b.overallComment);
    if (t !== undefined) merged.overall_comment = trimComment(t);
  }

  merged.auditor_email = auditorEmail(c);

  const computed = computeCallAuditResult(scoresInputFromRow(merged));
  merged.computed_final_score = computed.computedFinalScore;
  merged.computed_final_rating = computed.computedFinalRating;
  merged.audit_status = computed.auditStatus;

  const now = new Date().toISOString();
  const createdAt = existing?.created_at && existing.created_at.length > 0 ? existing.created_at : now;

  await c.env.DB.prepare(
    `INSERT INTO call_audits (
       fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
       score_qualification, accent_qualification, comment_qualification,
       score_handoff, accent_handoff, comment_handoff,
       score_transfer, accent_transfer, comment_transfer,
       overall_comment, computed_final_score, computed_final_rating, audit_status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(fub_call_id) DO UPDATE SET
       auditor_email = excluded.auditor_email,
       feed_context = excluded.feed_context,
       opened_from_tag_event_id = excluded.opened_from_tag_event_id,
       call_called_at = excluded.call_called_at,
       score_qualification = excluded.score_qualification,
       accent_qualification = excluded.accent_qualification,
       comment_qualification = excluded.comment_qualification,
       score_handoff = excluded.score_handoff,
       accent_handoff = excluded.accent_handoff,
       comment_handoff = excluded.comment_handoff,
       score_transfer = excluded.score_transfer,
       accent_transfer = excluded.accent_transfer,
       comment_transfer = excluded.comment_transfer,
       overall_comment = excluded.overall_comment,
       computed_final_score = excluded.computed_final_score,
       computed_final_rating = excluded.computed_final_rating,
       audit_status = excluded.audit_status,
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
      merged.accent_qualification,
      merged.comment_qualification,
      merged.score_handoff,
      merged.accent_handoff,
      merged.comment_handoff,
      merged.score_transfer,
      merged.accent_transfer,
      merged.comment_transfer,
      merged.overall_comment,
      merged.computed_final_score,
      merged.computed_final_rating,
      merged.audit_status,
      createdAt,
      now,
    )
    .run();

  const saved = await c.env.DB.prepare(
    `SELECT fub_call_id, auditor_email, feed_context, opened_from_tag_event_id, call_called_at,
            score_qualification, accent_qualification, comment_qualification,
            score_handoff, accent_handoff, comment_handoff,
            score_transfer, accent_transfer, comment_transfer,
            overall_comment, computed_final_score, computed_final_rating, audit_status,
            created_at, updated_at
       FROM call_audits WHERE fub_call_id = ?`,
  )
    .bind(fubCallId)
    .first<CallAuditRow>();

  if (!saved) {
    return c.json({ error: "persist_failed" }, 500);
  }

  return c.json(rowToResponse(saved));
});
