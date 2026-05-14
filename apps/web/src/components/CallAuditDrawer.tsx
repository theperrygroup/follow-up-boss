import {
  CALL_AUDIT_RATING_HELPER,
  computeCallAuditBreakdown,
  SUSPICIOUS_REASONS,
} from "@fub-isa/shared/call-audit-score";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CallAuditApiResponse, type CallAuditPutPatch, type RecentEventsRow } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { fubLeadUrl } from "../lib/fub.js";
import { AuditCategoryInfoTooltip } from "./AuditCategoryInfoTooltip.js";
import { FubLeadLink } from "./FubLeadLink.js";
import { PlainInfoTooltip } from "./PlainInfoTooltip.js";

const DEBOUNCE_MS = 650;

const LIKERT_ANCHORS_QUALIFICATION: Record<number, string> = {
  1: "Poor: Little or no meaningful qualification; agent would need to restart discovery.",
  2: "Weak: Some basics captured, but key decision factors are missing.",
  3: "Acceptable: Core details captured, but gaps remain in urgency, motivation, or fit.",
  4: "Strong: ISA captured most decision-driving details and correctly judged value.",
  5: "Excellent: ISA fully qualified the lead with clear motivation, timing, and next-step readiness.",
};

const LIKERT_ANCHORS_HANDOFF: Record<number, string> = {
  1: "Poor: No usable handoff; context missing or confusing.",
  2: "Weak: Partial handoff; agent would still need to rebuild the situation.",
  3: "Acceptable: Usable handoff with some missing details.",
  4: "Strong: Clear, organized, agent-ready handoff.",
  5: "Excellent: Complete, concise, and actionable handoff that enables immediate continuation.",
};

const LIKERT_ANCHORS_TRANSFER: Record<number, string> = {
  1: "Poor: No clear transition or next step; opportunity likely lost.",
  2: "Weak: Transition attempted, but unclear, incomplete, or poorly timed.",
  3: "Acceptable: Basic transfer or next-step setup completed.",
  4: "Strong: Well-executed transition with clear expectation set.",
  5: "Excellent: Seamless live transfer or highly effective non-live handoff with clear commitment.",
};

const LIKERT_ANCHORS_ACCENT_CLARITY: Record<number, string> = {
  1: "Frequently hard to understand; strong accent interference, repeated confusion likely",
  2: "Understandable only with effort; caller would likely need repeats or extra concentration",
  3: "Generally understandable; accent noticeable, but message usually gets through",
  4: "Easy to understand; accent present but rarely creates friction",
  5: "Very clear; accent does not materially interfere with understanding",
};

const LIKERT_ANCHORS_SPEAKING_SPEED: Record<number, string> = {
  1: "Much too slow; drags, hesitant, low-energy, harms momentum",
  2: "Somewhat slow; noticeable pacing issue, but still usable",
  3: "Appropriate overall; understandable and reasonably natural",
  4: "Slightly fast or slightly slow but still controlled; minor issue only",
  5: "Ideal pace; confident, conversational, easy to follow, and well-controlled",
};

const LIKERT_ANCHORS_SENTIMENT: Record<number, string> = {
  1: "Negative tone overall; likely creates resistance or discomfort",
  2: "Somewhat negative or flat; limited warmth or rapport",
  3: "Neutral/professional; acceptable but not especially engaging",
  4: "Positive and warm; supports cooperation and trust",
  5: "Strongly positive; empathetic, confident, and clearly rapport-building",
};

const RATING_LABEL: Record<CallAuditApiResponse["computedFinalRating"], string> = {
  excellent: "Excellent",
  strong: "Strong",
  acceptable: "Acceptable",
  needs_coaching: "Needs Coaching",
  high_risk: "High Risk",
};

function ratingMeterClass(score: number): string {
  if (score >= 90) return "text-emerald-300";
  if (score >= 80) return "text-sky-300";
  if (score >= 65) return "text-teal-300";
  if (score >= 50) return "text-amber-300";
  return "text-rose-300";
}

function SemicircleGauge({ score }: { score: number }) {
  const s = Math.max(0, Math.min(100, score));
  const arcLen = 157;
  const dash = (s / 100) * arcLen;
  const stroke =
    s >= 90 ? "#6ee7b7" : s >= 80 ? "#7dd3fc" : s >= 65 ? "#5eead4" : s >= 50 ? "#fcd34d" : "#fb7185";
  return (
    <svg viewBox="0 0 120 70" className="h-16 w-28 shrink-0" aria-hidden>
      <path
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke="rgb(30 41 59)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke={stroke}
        strokeWidth="10"
        strokeLinecap="round"
        pathLength={arcLen}
        strokeDasharray={`${dash} ${arcLen}`}
        className="transition-[stroke-dasharray] duration-300 ease-out"
      />
    </svg>
  );
}

export type CallAuditFeedTab = "live" | "historical";

export interface CallAuditDrawerProps {
  row: RecentEventsRow;
  feedTab: CallAuditFeedTab;
  /** Latest audit from parent map (null = none loaded yet). */
  serverAudit: CallAuditApiResponse | null | undefined;
  onClose: () => void;
  /** Persisted audit updates, or `null` when the audit row was deleted. */
  onSaved: (a: CallAuditApiResponse | null) => void;
}

function draftFromRow(
  fubCallId: number,
  feedTab: CallAuditFeedTab,
  row: RecentEventsRow,
): CallAuditApiResponse {
  return {
    fubCallId,
    auditorEmail: "",
    feedContext: feedTab,
    openedFromTagEventId: row.id,
    callCalledAt: row.last_outbound_called_at,
    scoreQualification: null,
    commentQualification: null,
    scoreHandoff: null,
    commentHandoff: null,
    scoreTransfer: null,
    commentTransfer: null,
    scoreAccentIntelligibility: null,
    commentAccentIntelligibility: null,
    scoreSpeakingSpeed: null,
    commentSpeakingSpeed: null,
    scoreSentiment: null,
    commentSentiment: null,
    overallComment: null,
    computedFinalScore: 0,
    computedFinalRating: "high_risk",
    auditStatus: "draft",
    auditSubjectIsaUserId: row.isa_user_id ?? null,
    suspiciousActivity: false,
    suspiciousReason: null,
    suspiciousComment: null,
    suspiciousFlaggedAt: null,
    suspiciousFlaggedBy: null,
    suspiciousPenaltyApplied: 0,
    rollingSuspiciousRate7d: null,
    rollingSuspiciousPenaltyApplied: 0,
    suspiciousEscalationStatus: null,
    createdAt: "",
    updatedAt: "",
  };
}

export function CallAuditDrawer({ row, feedTab, serverAudit, onClose, onSaved }: CallAuditDrawerProps) {
  const fubCallId = row.last_outbound_fub_call_id!;
  const primaryHref = row.lead_url ?? fubLeadUrl(row.fub_person_id);

  const [draft, setDraft] = useState<CallAuditApiResponse>(() =>
    serverAudit != null ? serverAudit : draftFromRow(fubCallId, feedTab, row),
  );

  useEffect(() => {
    if (serverAudit != null) {
      setDraft(serverAudit);
    }
  }, [serverAudit]);

  const [cqOn, setCqOn] = useState(() => (serverAudit?.commentQualification?.length ?? 0) > 0);
  const [chOn, setChOn] = useState(() => (serverAudit?.commentHandoff?.length ?? 0) > 0);
  const [ctOn, setCtOn] = useState(() => (serverAudit?.commentTransfer?.length ?? 0) > 0);
  const [caOn, setCaOn] = useState(() => (serverAudit?.commentAccentIntelligibility?.length ?? 0) > 0);
  const [cspOn, setCspOn] = useState(() => (serverAudit?.commentSpeakingSpeed?.length ?? 0) > 0);
  const [csnOn, setCsnOn] = useState(() => (serverAudit?.commentSentiment?.length ?? 0) > 0);
  const [ovOn, setOvOn] = useState(() => (serverAudit?.overallComment?.length ?? 0) > 0);

  const [cqText, setCqText] = useState(serverAudit?.commentQualification ?? "");
  const [chText, setChText] = useState(serverAudit?.commentHandoff ?? "");
  const [ctText, setCtText] = useState(serverAudit?.commentTransfer ?? "");
  const [caText, setCaText] = useState(serverAudit?.commentAccentIntelligibility ?? "");
  const [cspText, setCspText] = useState(serverAudit?.commentSpeakingSpeed ?? "");
  const [csnText, setCsnText] = useState(serverAudit?.commentSentiment ?? "");
  const [ovText, setOvText] = useState(serverAudit?.overallComment ?? "");
  const [susCommentOn, setSusCommentOn] = useState(() => (serverAudit?.suspiciousComment?.length ?? 0) > 0);
  const [susCommentText, setSusCommentText] = useState(serverAudit?.suspiciousComment ?? "");

  const saveSeq = useRef(0);
  const [saveUi, setSaveUi] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const persist = useCallback(
    async (patch: CallAuditPutPatch) => {
      const n = ++saveSeq.current;
      setSaveUi("saving");
      setSaveError(null);
      try {
        const out = await api.putCallAudit(fubCallId, {
          feedContext: feedTab,
          openedFromTagEventId: row.id,
          callCalledAt: row.last_outbound_called_at,
          ...(row.isa_user_id != null ? { auditSubjectIsaUserId: row.isa_user_id } : {}),
          ...patch,
        });
        if (n !== saveSeq.current) return;
        setDraft(out);
        onSaved(out);
        setSaveUi("saved");
        window.setTimeout(() => {
          if (n === saveSeq.current) setSaveUi("idle");
        }, 1800);
      } catch (e) {
        if (n !== saveSeq.current) return;
        setSaveUi("error");
        setSaveError(getErrorMessage(e));
      }
    },
    [fubCallId, feedTab, row.id, row.last_outbound_called_at, row.isa_user_id, onSaved],
  );

  useEffect(() => {
    if (!cqOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentQualification: cqText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [cqText, cqOn, persist]);

  useEffect(() => {
    if (!chOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentHandoff: chText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [chText, chOn, persist]);

  useEffect(() => {
    if (!ctOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentTransfer: ctText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [ctText, ctOn, persist]);

  useEffect(() => {
    if (!caOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentAccentIntelligibility: caText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [caText, caOn, persist]);

  useEffect(() => {
    if (!cspOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentSpeakingSpeed: cspText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [cspText, cspOn, persist]);

  useEffect(() => {
    if (!csnOn) return;
    const t = window.setTimeout(() => {
      void persist({ commentSentiment: csnText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [csnText, csnOn, persist]);

  useEffect(() => {
    if (!ovOn) return;
    const t = window.setTimeout(() => {
      void persist({ overallComment: ovText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [ovText, ovOn, persist]);

  useEffect(() => {
    if (!susCommentOn) return;
    const t = window.setTimeout(() => {
      void persist({ suspiciousComment: susCommentText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [susCommentText, susCommentOn, persist]);

  const flushTextThenClose = useCallback(async () => {
    const patch: CallAuditPutPatch = {};
    if (cqOn) patch.commentQualification = cqText.trim() || null;
    if (chOn) patch.commentHandoff = chText.trim() || null;
    if (ctOn) patch.commentTransfer = ctText.trim() || null;
    if (caOn) patch.commentAccentIntelligibility = caText.trim() || null;
    if (cspOn) patch.commentSpeakingSpeed = cspText.trim() || null;
    if (csnOn) patch.commentSentiment = csnText.trim() || null;
    if (ovOn) patch.overallComment = ovText.trim() || null;
    if (susCommentOn) patch.suspiciousComment = susCommentText.trim() || null;
    if (Object.keys(patch).length > 0) {
      try {
        const out = await api.putCallAudit(fubCallId, {
          feedContext: feedTab,
          openedFromTagEventId: row.id,
          callCalledAt: row.last_outbound_called_at,
          ...(row.isa_user_id != null ? { auditSubjectIsaUserId: row.isa_user_id } : {}),
          ...patch,
        });
        onSaved(out);
      } catch {
        /* still close */
      }
    }
    onClose();
  }, [
    cqOn,
    chOn,
    ctOn,
    caOn,
    cspOn,
    csnOn,
    ovOn,
    cqText,
    chText,
    ctText,
    caText,
    cspText,
    csnText,
    ovText,
    susCommentOn,
    susCommentText,
    fubCallId,
    feedTab,
    row.id,
    row.last_outbound_called_at,
    row.isa_user_id,
    onSaved,
    onClose,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void flushTextThenClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flushTextThenClose]);

  const handleCloseRequest = () => void flushTextThenClose();

  const handleClearAudit = useCallback(async () => {
    if (
      !window.confirm(
        "Remove this call audit from the server? All scores and notes for this call will be deleted.",
      )
    ) {
      return;
    }
    try {
      await api.deleteCallAudit(fubCallId);
      onSaved(null);
      onClose();
    } catch (e) {
      setSaveError(getErrorMessage(e));
    }
  }, [fubCallId, onClose, onSaved]);

  const bdInput = {
    scoreQualification: draft.scoreQualification,
    scoreHandoff: draft.scoreHandoff,
    scoreTransfer: draft.scoreTransfer,
    scoreAccentIntelligibility: draft.scoreAccentIntelligibility,
    scoreSpeakingSpeed: draft.scoreSpeakingSpeed,
    scoreSentiment: draft.scoreSentiment,
  };
  const normBreakdown = computeCallAuditBreakdown(bdInput);

  const rec = row.last_outbound_recording_url?.trim();

  return (
    <div className="fixed inset-0 z-[70] md:inset-y-0 md:left-auto md:right-0 md:top-0 md:flex md:justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-black/50 backdrop-blur-[1px] transition-opacity"
        aria-label="Close audit panel"
        onClick={() => void handleCloseRequest()}
      />
      <aside
        className="relative z-10 flex h-[min(100dvh,100%)] w-full max-w-md flex-col border-slate-800 bg-slate-950 shadow-2xl md:h-full md:border-l"
        role="dialog"
        aria-modal="true"
        aria-labelledby="call-audit-drawer-title"
      >
        <header className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="min-w-0">
            <h2 id="call-audit-drawer-title" className="text-sm font-semibold text-slate-100">
              Call audit
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              <span className="font-medium text-slate-300">{row.isa_name ?? `User #${row.isa_user_id ?? "?"}`}</span>
              {" · "}
              <a className="text-sky-400 hover:underline" href={primaryHref} target="_blank" rel="noreferrer">
                {row.lead_phone ?? row.lead_email ?? `#${row.fub_person_id}`}
              </a>
              <FubLeadLink fubPersonId={row.fub_person_id} />
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  draft.auditStatus === "complete"
                    ? "bg-emerald-950/60 text-emerald-200 ring-1 ring-emerald-700/40"
                    : "bg-amber-950/50 text-amber-200 ring-1 ring-amber-700/40"
                }`}
              >
                {draft.auditStatus === "complete" ? "Complete" : "Draft"}
              </span>
              <span>
                Score <span className={ratingMeterClass(draft.computedFinalScore)}>{draft.computedFinalScore}</span>{" "}
                · {RATING_LABEL[draft.computedFinalRating]}
                {draft.suspiciousActivity ? (
                  <span
                    role="img"
                    aria-label="Suspicious activity flagged"
                    className="ms-1"
                    title="Suspicious activity flagged"
                  >
                    💩
                  </span>
                ) : null}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <button
              type="button"
              className="rounded-lg border border-rose-900/60 bg-rose-950/40 px-2 py-1 text-xs text-rose-100 hover:bg-rose-900/50"
              onClick={() => void handleClearAudit()}
            >
              Clear audit
            </button>
            <button
              type="button"
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
              onClick={() => void handleCloseRequest()}
            >
              Close
            </button>
          </div>
        </header>

        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2">
          <div className="flex items-center gap-2">
            <SemicircleGauge score={draft.computedFinalScore} />
            {draft.suspiciousActivity ? (
              <span
                role="img"
                aria-label="Suspicious activity flagged"
                className="text-xl leading-none"
                title="Suspicious activity flagged"
              >
                💩
              </span>
            ) : null}
            <div>
              <p className={`text-2xl font-bold tabular-nums ${ratingMeterClass(draft.computedFinalScore)}`}>
                {draft.computedFinalScore}
              </p>
              <p className="text-[11px] text-slate-500">{CALL_AUDIT_RATING_HELPER[draft.computedFinalRating]}</p>
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Score breakdown (0–100)</p>
            {normBreakdown ? (
              <div className="space-y-1">
                {(
                  [
                    ["Qual.", normBreakdown.normQualification, "bg-sky-500/80"],
                    ["Handoff", normBreakdown.normHandoff, "bg-violet-500/80"],
                    ["Transfer", normBreakdown.normTransfer, "bg-teal-500/80"],
                    ["Accent", normBreakdown.normAccentIntelligibility, "bg-amber-500/80"],
                    ["Pace", normBreakdown.normSpeakingSpeed, "bg-cyan-500/80"],
                    ["Sent.", normBreakdown.normSentiment, "bg-rose-500/80"],
                  ] as const
                ).map(([label, val, cls]) => (
                  <div key={label} className="flex items-center gap-1">
                    <span className="w-12 shrink-0 text-[10px] text-slate-500">{label}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                      <div className={`h-full rounded-full ${cls} transition-all duration-300`} style={{ width: `${val}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">Select all six scores to see normalized breakdown.</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-1 border-b border-slate-800/80 px-4 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {rec ? (
              <a
                className="font-medium text-sky-400 underline-offset-2 hover:underline"
                href={rec}
                target="_blank"
                rel="noreferrer"
              >
                Open recording
              </a>
            ) : (
              <span className="text-slate-500">No recording URL</span>
            )}
            <span className="text-slate-600">·</span>
            <span className="text-slate-500">
              {saveUi === "saving" ? "Saving…" : saveUi === "saved" ? "Saved" : saveUi === "error" ? "Save failed" : ""}
            </span>
            {saveUi === "error" ? (
              <button type="button" className="text-sky-400 underline" onClick={() => void persist({})}>
                Retry
              </button>
            ) : null}
          </div>
          {saveUi === "error" && saveError != null ? (
            <p className="text-[10px] leading-snug text-rose-400/90 break-all">{saveError}</p>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-8">
          <ScoreOnlyBlock
            title="Qualification Accuracy"
            weight="24%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA identify whether this was a legitimate opportunity worth agent time? Listen for motivation, timing, property or scenario details, buying or selling intent, budget or financing readiness when relevant, and whether the ISA asked enough questions to determine next-step value."
            anchors={LIKERT_ANCHORS_QUALIFICATION}
            score={draft.scoreQualification}
            onScore={(n) => void persist({ scoreQualification: n })}
            commentOn={cqOn}
            setCommentOn={(on) => {
              setCqOn(on);
              if (!on) void persist({ commentQualification: null });
            }}
            commentText={cqText}
            setCommentText={setCqText}
          />
          <ScoreOnlyBlock
            title="Handoff Quality"
            weight="20%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA leave the agent ready to act immediately? Listen for a clear summary, key prospect facts, timeline, objections, preferences, and whether the next person could continue smoothly without repeating the same questions."
            anchors={LIKERT_ANCHORS_HANDOFF}
            score={draft.scoreHandoff}
            onScore={(n) => void persist({ scoreHandoff: n })}
            commentOn={chOn}
            setCommentOn={(on) => {
              setChOn(on);
              if (!on) void persist({ commentHandoff: null });
            }}
            commentText={chText}
            setCommentText={setChText}
          />
          <ScoreOnlyBlock
            title="Transfer Execution"
            weight="18%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA maximize the outcome of the call? For live transfers, listen for whether the ISA secured willingness, connected cleanly, and introduced the agent well. For non-live outcomes, listen for whether the ISA set a specific next step and routed the lead appropriately instead of ending vaguely."
            anchors={LIKERT_ANCHORS_TRANSFER}
            score={draft.scoreTransfer}
            onScore={(n) => void persist({ scoreTransfer: n })}
            commentOn={ctOn}
            setCommentOn={(on) => {
              setCtOn(on);
              if (!on) void persist({ commentTransfer: null });
            }}
            commentText={ctText}
            setCommentText={setCtText}
          />
          <ScoreOnlyBlock
            title="Accent Clarity"
            weight="14%"
            tooltipTitle="What this measures"
            tooltipBody="Score how easy this ISA is for a typical U.S. caller to understand over the phone. Do not score based on whether the ISA sounds American. Score only whether the accent creates comprehension friction, repetition, or lost trust because the caller struggles to follow clearly."
            anchors={LIKERT_ANCHORS_ACCENT_CLARITY}
            score={draft.scoreAccentIntelligibility}
            onScore={(n) => void persist({ scoreAccentIntelligibility: n })}
            commentOn={caOn}
            setCommentOn={(on) => {
              setCaOn(on);
              if (!on) void persist({ commentAccentIntelligibility: null });
            }}
            commentText={caText}
            setCommentText={setCaText}
            reviewerNote="Evaluate clarity, not identity. Score only whether a typical U.S. prospect can understand the ISA easily on the phone."
          />
          <ScoreOnlyBlock
            title="Speaking Speed"
            weight="10%"
            tooltipTitle="What this measures"
            tooltipBody="Score the ISA’s pace based on listener perception only. Focus on whether the speed sounds natural, controlled, and easy for a U.S. prospect to follow. Too slow hurts momentum; too fast hurts clarity and rapport."
            anchors={LIKERT_ANCHORS_SPEAKING_SPEED}
            score={draft.scoreSpeakingSpeed}
            onScore={(n) => void persist({ scoreSpeakingSpeed: n })}
            commentOn={cspOn}
            setCommentOn={(on) => {
              setCspOn(on);
              if (!on) void persist({ commentSpeakingSpeed: null });
            }}
            commentText={cspText}
            setCommentText={setCspText}
          />
          <ScoreOnlyBlock
            title="Sentiment"
            weight="14%"
            tooltipTitle="What this measures"
            tooltipBody="Score the overall emotional tone of the ISA on the call. Focus on warmth, empathy, confidence, professionalism, and whether the tone helps the prospect feel comfortable and willing to continue."
            anchors={LIKERT_ANCHORS_SENTIMENT}
            score={draft.scoreSentiment}
            onScore={(n) => void persist({ scoreSentiment: n })}
            commentOn={csnOn}
            setCommentOn={(on) => {
              setCsnOn(on);
              if (!on) void persist({ commentSentiment: null });
            }}
            commentText={csnText}
            setCommentText={setCsnText}
          />

          {draft.auditStatus === "complete" ? (
            <div className="rounded-lg border border-amber-800/40 bg-amber-950/20 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1">
                  <h3 className="text-xs font-semibold text-amber-100/95">Suspicious Activity</h3>
                  <PlainInfoTooltip
                    label="Suspicious activity help"
                    body="Use when scores may not reflect genuine performance (metric gaming, non-substantive calls, or other manipulation). Flagging applies server-side penalties and leadership visibility."
                  />
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-snug text-amber-200/75">
                Reviewer note: evaluate evidence before flagging; this affects the ISA&apos;s QA record and escalation
                tracking.
              </p>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-amber-100/90">
                <input
                  type="checkbox"
                  className="rounded border-amber-700 bg-slate-900 text-amber-500"
                  checked={draft.suspiciousActivity}
                  onChange={(e) => {
                    const on = e.target.checked;
                    if (on) {
                      void persist({
                        suspiciousActivity: true,
                        suspiciousReason: draft.suspiciousReason ?? SUSPICIOUS_REASONS[0],
                      });
                    } else {
                      void persist({ suspiciousActivity: false });
                    }
                  }}
                />
                Flag Suspicious Activity
              </label>
              {draft.suspiciousActivity ? (
                <div className="mt-2 space-y-2">
                  <label className="block text-[10px] font-medium text-amber-100/85">
                    Reason (required)
                    <select
                      className="mt-1 w-full rounded-md border border-amber-800/60 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                      value={draft.suspiciousReason ?? SUSPICIOUS_REASONS[0]}
                      onChange={(e) => {
                        void persist({ suspiciousActivity: true, suspiciousReason: e.target.value });
                      }}
                    >
                      {SUSPICIOUS_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-amber-100/80">
                    <input
                      type="checkbox"
                      className="rounded border-amber-700 bg-slate-900 text-amber-500"
                      checked={susCommentOn}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setSusCommentOn(on);
                        if (!on) void persist({ suspiciousComment: null });
                      }}
                    />
                    Add suspicious-activity comment
                  </label>
                  {susCommentOn ? (
                    <textarea
                      className="min-h-[4rem] w-full rounded-md border border-amber-800/60 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-500/50 focus:outline-none focus:ring-1 focus:ring-amber-500/30"
                      placeholder="Optional detail for leadership (specific behavior, timing, or evidence)"
                      value={susCommentText}
                      onChange={(e) => setSusCommentText(e.target.value)}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900 text-sky-500"
                checked={ovOn}
                onChange={(e) => {
                  const on = e.target.checked;
                  setOvOn(on);
                  if (!on) void persist({ overallComment: null });
                }}
              />
              Add overall call note
            </label>
            {ovOn ? (
              <textarea
                className="mt-2 min-h-[5rem] w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-500/50 focus:outline-none focus:ring-1 focus:ring-sky-500/30"
                placeholder="Optional overall summary, coaching point, or context"
                value={ovText}
                onChange={(e) => setOvText(e.target.value)}
              />
            ) : null}
          </div>
        </div>
      </aside>
    </div>
  );
}

function ScoreOnlyBlock({
  title,
  weight,
  tooltipTitle,
  tooltipBody,
  anchors,
  score,
  onScore,
  commentOn,
  setCommentOn,
  commentText,
  setCommentText,
  reviewerNote,
}: {
  title: string;
  weight: string;
  tooltipTitle: string;
  tooltipBody: string;
  anchors: Record<number, string>;
  score: number | null;
  onScore: (n: number) => void;
  commentOn: boolean;
  setCommentOn: (on: boolean) => void;
  commentText: string;
  setCommentText: (s: string) => void;
  reviewerNote?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/30 p-3 shadow-inner shadow-black/20">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h3 className="text-xs font-semibold text-slate-200">
            {title}{" "}
            <span className="font-normal text-slate-500">({weight})</span>
          </h3>
          <AuditCategoryInfoTooltip label={`${title} scoring help`} title={tooltipTitle} body={tooltipBody} />
        </div>
      </div>
      {reviewerNote != null && reviewerNote.length > 0 ? (
        <p className="mt-1.5 text-[10px] leading-snug text-slate-500">{reviewerNote}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`${title} score`}>
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <button
            key={n}
            type="button"
            className={`min-w-[2rem] rounded-md border px-2 py-1 text-xs font-medium tabular-nums transition ${
              score === n
                ? "border-sky-500 bg-slate-800 text-sky-100 ring-1 ring-sky-500/40"
                : "border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200"
            }`}
            onClick={() => onScore(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <p className="mt-1.5 min-h-[2.5rem] text-[11px] leading-snug text-slate-500">
        {score != null ? anchors[score] ?? "" : "Pick a score to see the anchor."}
      </p>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
        <input
          type="checkbox"
          className="rounded border-slate-600 bg-slate-900 text-sky-500"
          checked={commentOn}
          onChange={(e) => setCommentOn(e.target.checked)}
        />
        Add comment
      </label>
      {commentOn ? (
        <textarea
          className="mt-2 min-h-[4rem] w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-500/50 focus:outline-none focus:ring-1 focus:ring-sky-500/30"
          placeholder="Optional coaching note for this category"
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
        />
      ) : null}
    </div>
  );
}
