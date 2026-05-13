import type { HandoffAccent, QualificationAccent, TransferAccent } from "@fub-isa/shared/call-audit-score";
import {
  CALL_AUDIT_RATING_HELPER,
  categoryWeightedBreakdown,
} from "@fub-isa/shared/call-audit-score";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CallAuditApiResponse, type CallAuditPutPatch, type RecentEventsRow } from "../lib/api.js";
import { fubLeadUrl } from "../lib/fub.js";
import { AuditCategoryInfoTooltip } from "./AuditCategoryInfoTooltip.js";
import { FubLeadLink } from "./FubLeadLink.js";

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

const ACCENT_QUAL: ReadonlyArray<{ v: QualificationAccent; label: string; dot: string }> = [
  { v: "good", label: "Good", dot: "bg-emerald-400" },
  { v: "bad", label: "Bad", dot: "bg-rose-400" },
  { v: "unclear", label: "Unclear", dot: "bg-amber-400" },
];

const ACCENT_HANDOFF: ReadonlyArray<{ v: HandoffAccent; label: string; dot: string }> = [
  { v: "agent_ready", label: "Agent-ready", dot: "bg-emerald-400" },
  { v: "partially_ready", label: "Partially ready", dot: "bg-sky-400" },
  { v: "missing_key_context", label: "Missing key context", dot: "bg-amber-400" },
  { v: "poor_notes_or_summary", label: "Poor notes or summary", dot: "bg-rose-400" },
];

const ACCENT_TRANSFER: ReadonlyArray<{ v: TransferAccent; label: string; dot: string }> = [
  { v: "live_transfer_completed", label: "Live transfer completed", dot: "bg-emerald-400" },
  { v: "good_delayed_handoff", label: "Good delayed handoff", dot: "bg-sky-400" },
  { v: "follow_up_set", label: "Follow-up set", dot: "bg-amber-400" },
  { v: "opportunity_lost", label: "Opportunity lost", dot: "bg-rose-500" },
];

const RATING_LABEL: Record<CallAuditApiResponse["computedFinalRating"], string> = {
  excellent: "Excellent",
  strong: "Strong",
  needs_coaching: "Needs Coaching",
  high_risk: "High Risk",
};

function ratingMeterClass(score: number): string {
  if (score >= 90) return "text-emerald-300";
  if (score >= 75) return "text-sky-300";
  if (score >= 60) return "text-amber-300";
  return "text-rose-300";
}

function SemicircleGauge({ score }: { score: number }) {
  const s = Math.max(0, Math.min(100, score));
  const arcLen = 157;
  const dash = (s / 100) * arcLen;
  const stroke =
    s >= 90 ? "#6ee7b7" : s >= 75 ? "#7dd3fc" : s >= 60 ? "#fcd34d" : "#fb7185";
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
  onSaved: (a: CallAuditApiResponse) => void;
}

export function CallAuditDrawer({ row, feedTab, serverAudit, onClose, onSaved }: CallAuditDrawerProps) {
  const fubCallId = row.last_outbound_fub_call_id!;
  const primaryHref = row.lead_url ?? fubLeadUrl(row.fub_person_id);

  const [draft, setDraft] = useState<CallAuditApiResponse>(() =>
    serverAudit != null
      ? serverAudit
      : {
          fubCallId,
          auditorEmail: "",
          feedContext: feedTab,
          openedFromTagEventId: row.id,
          callCalledAt: row.last_outbound_called_at,
          scoreQualification: null,
          accentQualification: null,
          commentQualification: null,
          scoreHandoff: null,
          accentHandoff: null,
          commentHandoff: null,
          scoreTransfer: null,
          accentTransfer: null,
          commentTransfer: null,
          overallComment: null,
          computedFinalScore: 0,
          computedFinalRating: "high_risk",
          auditStatus: "draft",
          createdAt: "",
          updatedAt: "",
        },
  );

  useEffect(() => {
    if (serverAudit != null) {
      setDraft(serverAudit);
    }
  }, [serverAudit]);

  const [cqOn, setCqOn] = useState(() => (serverAudit?.commentQualification?.length ?? 0) > 0);
  const [chOn, setChOn] = useState(() => (serverAudit?.commentHandoff?.length ?? 0) > 0);
  const [ctOn, setCtOn] = useState(() => (serverAudit?.commentTransfer?.length ?? 0) > 0);
  const [ovOn, setOvOn] = useState(() => (serverAudit?.overallComment?.length ?? 0) > 0);

  const [cqText, setCqText] = useState(serverAudit?.commentQualification ?? "");
  const [chText, setChText] = useState(serverAudit?.commentHandoff ?? "");
  const [ctText, setCtText] = useState(serverAudit?.commentTransfer ?? "");
  const [ovText, setOvText] = useState(serverAudit?.overallComment ?? "");

  const saveSeq = useRef(0);
  const [saveUi, setSaveUi] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const persist = useCallback(
    async (patch: CallAuditPutPatch) => {
      const n = ++saveSeq.current;
      setSaveUi("saving");
      try {
        const out = await api.putCallAudit(fubCallId, {
          feedContext: feedTab,
          openedFromTagEventId: row.id,
          callCalledAt: row.last_outbound_called_at,
          ...patch,
        });
        if (n !== saveSeq.current) return;
        setDraft(out);
        onSaved(out);
        setSaveUi("saved");
        window.setTimeout(() => {
          if (n === saveSeq.current) setSaveUi("idle");
        }, 1800);
      } catch {
        if (n !== saveSeq.current) return;
        setSaveUi("error");
      }
    },
    [fubCallId, feedTab, row.id, row.last_outbound_called_at, onSaved],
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
    if (!ovOn) return;
    const t = window.setTimeout(() => {
      void persist({ overallComment: ovText.trim() || null });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [ovText, ovOn, persist]);

  const flushTextThenClose = useCallback(async () => {
    const patch: CallAuditPutPatch = {};
    if (cqOn) patch.commentQualification = cqText.trim() || null;
    if (chOn) patch.commentHandoff = chText.trim() || null;
    if (ctOn) patch.commentTransfer = ctText.trim() || null;
    if (ovOn) patch.overallComment = ovText.trim() || null;
    if (Object.keys(patch).length > 0) {
      try {
        const out = await api.putCallAudit(fubCallId, {
          feedContext: feedTab,
          openedFromTagEventId: row.id,
          callCalledAt: row.last_outbound_called_at,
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
    ovOn,
    cqText,
    chText,
    ctText,
    ovText,
    fubCallId,
    feedTab,
    row.id,
    row.last_outbound_called_at,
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

  const breakdown = categoryWeightedBreakdown({
    scoreQualification: draft.scoreQualification,
    scoreHandoff: draft.scoreHandoff,
    scoreTransfer: draft.scoreTransfer,
    accentQualification: draft.accentQualification,
    accentHandoff: draft.accentHandoff,
    accentTransfer: draft.accentTransfer,
  });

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
              </span>
            </div>
          </div>
          <button
            type="button"
            className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            onClick={() => void handleCloseRequest()}
          >
            Close
          </button>
        </header>

        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2">
          <div className="flex items-center gap-2">
            <SemicircleGauge score={draft.computedFinalScore} />
            <div>
              <p className={`text-2xl font-bold tabular-nums ${ratingMeterClass(draft.computedFinalScore)}`}>
                {draft.computedFinalScore}
              </p>
              <p className="text-[11px] text-slate-500">{CALL_AUDIT_RATING_HELPER[draft.computedFinalRating]}</p>
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Weighted mix</p>
            {breakdown ? (
              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <span className="w-20 shrink-0 text-[10px] text-slate-500">Qualification</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-sky-500/80 transition-all duration-300"
                      style={{ width: `${breakdown.qualification}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-20 shrink-0 text-[10px] text-slate-500">Handoff</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-violet-500/80 transition-all duration-300"
                      style={{ width: `${breakdown.handoff}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-20 shrink-0 text-[10px] text-slate-500">Transfer</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-teal-500/80 transition-all duration-300"
                      style={{ width: `${breakdown.transfer}%` }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">Select all three scores to preview the mix.</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800/80 px-4 py-2 text-[11px]">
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
            <button
              type="button"
              className="text-sky-400 underline"
              onClick={() => void persist({})}
            >
              Retry
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-8">
          <CategoryBlock
            title="Qualification Accuracy"
            weight="40%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA identify whether this was a legitimate opportunity worth agent time? Listen for motivation, timing, property or scenario details, buying or selling intent, budget or financing readiness when relevant, and whether the ISA asked enough questions to determine next-step value."
            anchors={LIKERT_ANCHORS_QUALIFICATION}
            score={draft.scoreQualification}
            onScore={(n) => void persist({ scoreQualification: n })}
            accents={ACCENT_QUAL}
            accent={draft.accentQualification}
            onAccent={(v) => void persist({ accentQualification: v })}
            commentOn={cqOn}
            setCommentOn={(on) => {
              setCqOn(on);
              if (!on) void persist({ commentQualification: null });
            }}
            commentText={cqText}
            setCommentText={setCqText}
          />
          <CategoryBlock
            title="Handoff Quality"
            weight="35%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA leave the agent ready to act immediately? Listen for a clear summary, key prospect facts, timeline, objections, preferences, and whether the next person could continue smoothly without repeating the same questions."
            anchors={LIKERT_ANCHORS_HANDOFF}
            score={draft.scoreHandoff}
            onScore={(n) => void persist({ scoreHandoff: n })}
            accents={ACCENT_HANDOFF}
            accent={draft.accentHandoff}
            onAccent={(v) => void persist({ accentHandoff: v })}
            commentOn={chOn}
            setCommentOn={(on) => {
              setChOn(on);
              if (!on) void persist({ commentHandoff: null });
            }}
            commentText={chText}
            setCommentText={setChText}
          />
          <CategoryBlock
            title="Transfer Execution"
            weight="25%"
            tooltipTitle="What this measures"
            tooltipBody="Did the ISA maximize the outcome of the call? For live transfers, listen for whether the ISA secured willingness, connected cleanly, and introduced the agent well. For non-live outcomes, listen for whether the ISA set a specific next step and routed the lead appropriately instead of ending vaguely."
            anchors={LIKERT_ANCHORS_TRANSFER}
            score={draft.scoreTransfer}
            onScore={(n) => void persist({ scoreTransfer: n })}
            accents={ACCENT_TRANSFER}
            accent={draft.accentTransfer}
            onAccent={(v) => void persist({ accentTransfer: v })}
            commentOn={ctOn}
            setCommentOn={(on) => {
              setCtOn(on);
              if (!on) void persist({ commentTransfer: null });
            }}
            commentText={ctText}
            setCommentText={setCtText}
          />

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

function CategoryBlock<T extends string>({
  title,
  weight,
  tooltipTitle,
  tooltipBody,
  anchors,
  score,
  onScore,
  accents,
  accent,
  onAccent,
  commentOn,
  setCommentOn,
  commentText,
  setCommentText,
}: {
  title: string;
  weight: string;
  tooltipTitle: string;
  tooltipBody: string;
  anchors: Record<number, string>;
  score: number | null;
  onScore: (n: number) => void;
  accents: ReadonlyArray<{ v: T; label: string; dot: string }>;
  accent: T | null;
  onAccent: (v: T) => void;
  commentOn: boolean;
  setCommentOn: (on: boolean) => void;
  commentText: string;
  setCommentText: (s: string) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/30 p-3 shadow-inner shadow-black/20">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h3 className="text-xs font-semibold text-slate-200">
            {title}{" "}
            <span className="font-normal text-slate-500">({weight})</span>
          </h3>
          <AuditCategoryInfoTooltip
            label={`${title} scoring help`}
            title={tooltipTitle}
            body={tooltipBody}
          />
        </div>
      </div>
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
      <p className="mt-2 text-[10px] font-medium uppercase tracking-wide text-slate-500">Accent</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {accents.map((a) => (
          <button
            key={a.v}
            type="button"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
              accent === a.v
                ? "border-sky-500/60 bg-slate-800 text-slate-100 ring-1 ring-sky-500/30"
                : "border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600"
            }`}
            onClick={() => onAccent(a.v)}
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${a.dot}`} aria-hidden />
            {a.label}
          </button>
        ))}
      </div>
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
