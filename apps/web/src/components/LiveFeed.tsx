/**
 * @file apps/web/src/components/LiveFeed.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TAG_COLORS, TAG_LABELS } from "@fub-isa/shared/tags";
import type { IsaRow } from "@fub-isa/shared/types";
import {
  api,
  type CallAuditApiResponse,
  type IsaSuspiciousRollup,
  type RecentEventsCallFilter,
  type RecentEventsRow,
} from "../lib/api.js";
import {
  buildIsaCoachingCardsForRoster,
  collectDistinctAuditors,
  collectDistinctDays,
  collectDistinctIsaKeys,
  computeAuditHeaderMetrics,
  computeDailyRawAvgByDay,
  countRowsByIsaUserId,
  DEFAULT_AUDIT_LIST_FILTER,
  filterRowsByAuditChips,
  type AuditListFilter,
  type AuditLookbackDays,
  type IsaCoachingRow,
} from "../lib/callAuditSummary.js";
import {
  endOfTodayLocal,
  inputValueToIso,
  localToInputValue,
  startOfTodayLocal,
} from "../lib/dates.js";
import { getErrorMessage } from "../lib/errors.js";
import { fubLeadUrl } from "../lib/fub.js";
import { FubLeadLink } from "./FubLeadLink.js";
import { PlainInfoTooltip } from "./PlainInfoTooltip.js";
import { CallAuditDrawer } from "./CallAuditDrawer.js";
import { CallAuditSummaryHeader } from "./CallAuditSummaryHeader.js";

/** Matches `RECENT_EVENTS_CALL_LOOKBACK_DAYS` in the API (outbound call join window). */
const OUTBOUND_CALL_LOOKBACK_LABEL = "14d";

const RECENT_TAG_STATE_HELP =
  "Leads that currently carry an ISA tag, for assignees on the active ISA roster (Manage ISAs) only, " +
  "ordered by the last time that tag appeared in our state table. Removed tags disappear here; if a tag is " +
  "re-applied later, it shows with the newer time—not necessarily a brand-new lead. Outbound call length is " +
  `the latest dial to that lead in the last ${OUTBOUND_CALL_LOOKBACK_LABEL} (preferring the ISA on the row ` +
  "when known). Recording links may require an active Follow Up Boss browser session. Scroll the list to load " +
  "older rows when available.";

const HISTORICAL_RANGE_NOTE =
  "Historical filters rows by when that tag state last changed in the window. Outbound badges still use the latest dial in the rolling " +
  `${OUTBOUND_CALL_LOOKBACK_LABEL} from now (not tied to the window dates).`;

/**
 * Outbound talk-time badge colors (auditor buckets).
 * API duration filters: `callFilter=outbound_30_90` for 30s up to (not including) 90s;
 * `callFilter=conversation` for 90–300s; see `RECENT_EVENTS_OUTBOUND_30_90_*` and
 * `RECENT_EVENTS_CONVERSATION_*` in `apps/api/src/lib/recent-events-call-fields.ts`.
 */
function formatCallDurationMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/**
 * Auditor color buckets: under 60s red, 60–120 yellow, 120s–3m orange, 3–5m green, over 5m orange.
 * No qualifying outbound in the API window: neutral. Zero-duration outbound: red.
 */
function outboundCallBadge(
  lastCallId: number | null,
  durationSeconds: number | null,
): { label: string; className: string } {
  if (lastCallId == null) {
    return {
      label: `No outbound (${OUTBOUND_CALL_LOOKBACK_LABEL})`,
      className: "border-slate-600 bg-slate-900/80 text-slate-500",
    };
  }
  const d = Math.max(0, Math.floor(durationSeconds ?? 0));
  const label = formatCallDurationMmSs(d);
  if (d < 60) {
    return {
      label,
      className: "border-red-600/70 bg-red-950/50 text-red-300",
    };
  }
  if (d < 120) {
    return {
      label,
      className: "border-amber-500/60 bg-amber-950/40 text-amber-200",
    };
  }
  if (d < 180) {
    return {
      label,
      className: "border-orange-500/60 bg-orange-950/35 text-orange-200",
    };
  }
  if (d < 300) {
    return {
      label,
      className: "border-emerald-600/60 bg-emerald-950/40 text-emerald-200",
    };
  }
  return {
    label,
    className: "border-orange-500/60 bg-orange-950/35 text-orange-200",
  };
}

function downloadTranscriptFile(text: string, baseName: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${baseName}-transcript.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

function mergeDisplayRows(head: RecentEventsRow[], tail: RecentEventsRow[]): RecentEventsRow[] {
  const seen = new Set<number>();
  const out: RecentEventsRow[] = [];
  for (const r of head) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  }
  for (const r of tail) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  }
  return out;
}

function rollingDaysDraft(daysMinusOne: number): { fromIso: string; toIso: string } {
  const end = endOfTodayLocal();
  const start = new Date(end);
  start.setDate(start.getDate() - daysMinusOne);
  start.setHours(0, 0, 0, 0);
  return { fromIso: start.toISOString(), toIso: end.toISOString() };
}

const HISTORICAL_PRESETS: Array<{ id: string; label: string; build: () => { fromIso: string; toIso: string } }> = [
  {
    id: "today",
    label: "Today",
    build: () => ({
      fromIso: startOfTodayLocal().toISOString(),
      toIso: endOfTodayLocal().toISOString(),
    }),
  },
  {
    id: "yesterday",
    label: "Yesterday",
    build: () => {
      const start = startOfTodayLocal();
      start.setDate(start.getDate() - 1);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    },
  },
  { id: "7d", label: "7 days", build: () => rollingDaysDraft(6) },
  { id: "30d", label: "30 days", build: () => rollingDaysDraft(29) },
  { id: "90d", label: "90 days", build: () => rollingDaysDraft(89) },
];

function formatRangeSummary(fromIso: string, toIso: string): string {
  const a = new Date(fromIso);
  const b = new Date(toIso);
  return `${a.toLocaleString()} — ${b.toLocaleString()}`;
}

function LiveFeedEventRow({
  r,
  audit,
  onOpenAudit,
}: {
  r: RecentEventsRow;
  audit: CallAuditApiResponse | null | undefined;
  onOpenAudit: (row: RecentEventsRow) => void;
}) {
  const primaryHref = r.lead_url ?? fubLeadUrl(r.fub_person_id);
  const badge = outboundCallBadge(r.last_outbound_fub_call_id, r.last_outbound_duration_seconds);
  const transcript = r.last_outbound_transcript?.trim() ?? "";
  const hasTranscript = transcript.length > 0;
  const callTs =
    r.last_outbound_called_at != null && r.last_outbound_called_at.length > 0
      ? new Date(r.last_outbound_called_at).toLocaleString()
      : null;
  const rec = r.last_outbound_recording_url?.trim();
  const callId = r.last_outbound_fub_call_id;
  const canAudit = callId != null;

  const ratingBadgeClass =
    audit?.auditStatus === "complete"
      ? audit.computedFinalRating === "excellent"
        ? "border-emerald-700/50 bg-emerald-950/40 text-emerald-200"
        : audit.computedFinalRating === "strong"
          ? "border-sky-700/50 bg-sky-950/40 text-sky-200"
          : audit.computedFinalRating === "acceptable"
            ? "border-teal-700/50 bg-teal-950/40 text-teal-200"
            : audit.computedFinalRating === "needs_coaching"
              ? "border-amber-700/50 bg-amber-950/40 text-amber-200"
              : "border-rose-700/50 bg-rose-950/40 text-rose-200"
      : audit != null
        ? "border-amber-800/50 bg-amber-950/30 text-amber-100"
        : "";

  return (
    <li className="rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
            style={{
              backgroundColor: `${TAG_COLORS[r.tag]}20`,
              color: TAG_COLORS[r.tag],
            }}
          >
            {TAG_LABELS[r.tag]}
          </span>
          {audit != null && ratingBadgeClass ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium tabular-nums ${ratingBadgeClass}`}
              title={`Last updated ${new Date(audit.updatedAt).toLocaleString()} by ${audit.auditorEmail}`}
            >
              QA {audit.computedFinalScore}
              {audit.suspiciousActivity ? (
                <span role="img" aria-label="Suspicious activity flagged" title="Suspicious activity flagged">
                  {" "}
                  💩
                </span>
              ) : null}
              {audit.auditStatus === "draft" ? " · Draft" : ""}
            </span>
          ) : null}
        </div>
        <span className="text-xs text-slate-500">{new Date(r.occurred_at).toLocaleString()}</span>
      </div>
      <p className="mt-1 text-slate-200">
        <span className="font-medium">{r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}</span> touched lead{" "}
        <a
          className="text-sky-400 underline-offset-2 hover:underline"
          href={primaryHref}
          target="_blank"
          rel="noreferrer"
        >
          {r.lead_phone ?? r.lead_email ?? `#${r.fub_person_id}`}
        </a>
        <FubLeadLink fubPersonId={r.fub_person_id} />
        {r.lead_source ? ` · ${r.lead_source}` : ""}
      </p>
      {audit != null ? (
        <p className="mt-0.5 text-[10px] text-slate-500">
          <span className="text-slate-400">{audit.auditorEmail}</span>
          {" · "}
          {audit.auditStatus === "complete" ? "Complete" : "Draft"}
          {" · "}
          {new Date(audit.updatedAt).toLocaleString()}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2 text-xs">
        <span
          className={`inline-flex items-center rounded border px-2 py-0.5 font-mono tabular-nums ${badge.className}`}
          title="Outbound call talk time (latest in lookback window)"
        >
          {badge.label}
        </span>
        {callTs != null ? (
          <span className="text-slate-500" title="When that outbound call started">
            Call {callTs}
          </span>
        ) : null}
        {rec ? (
          <a
            className="font-medium text-sky-400 underline-offset-2 hover:underline"
            href={rec}
            target="_blank"
            rel="noreferrer"
            title="Opens FUB-hosted recording; may require login"
          >
            Recording
          </a>
        ) : r.last_outbound_fub_call_id != null ? (
          <span className="text-slate-600">No recording URL</span>
        ) : null}
        {canAudit ? (
          <button
            type="button"
            className="ml-auto rounded-md border border-sky-800/60 bg-sky-950/40 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-900/50"
            onClick={() => onOpenAudit(r)}
          >
            Audit
          </button>
        ) : (
          <span className="ml-auto text-[10px] text-slate-600" title="No outbound call id in this window">
            No call to audit
          </span>
        )}
      </div>
      {hasTranscript ? (
        <details className="mt-2 text-xs text-slate-400">
          <summary className="cursor-pointer select-none text-slate-400 hover:text-slate-300">
            Full transcript
          </summary>
          <div className="mt-2 space-y-2">
            <button
              type="button"
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
              onClick={() =>
                downloadTranscriptFile(
                  transcript,
                  `lead-${r.fub_person_id}-call-${r.last_outbound_fub_call_id ?? "unknown"}`,
                )
              }
            >
              Download .txt
            </button>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded border border-slate-800 bg-slate-950/90 p-2 text-[11px] leading-relaxed text-slate-300">
              {transcript}
            </pre>
          </div>
        </details>
      ) : null}
    </li>
  );
}

export type LiveFeedVariant = "panel" | "hud";

export interface LiveFeedProps {
  /** Embedded dashboard column vs full-page HUD layout */
  variant?: LiveFeedVariant;
  /** Max rows from `recentEvents` (default 30 panel, 64 hud) */
  limit?: number;
}

type FeedTab = "live" | "historical";

function recentEventsCallFilterParam(
  filter: RecentEventsCallFilter,
): { callFilter: "conversation" | "outbound_30_90" } | Record<string, never> {
  if (filter === "all") return {};
  return { callFilter: filter };
}

function parseIsaUserIdsFromUrl(): number[] {
  if (typeof window === "undefined") return [];
  const raw = new URLSearchParams(window.location.search).get("isa");
  if (raw == null || raw.trim().length === 0) return [];
  const ids: number[] = [];
  for (const part of raw.split(",")) {
    const n = Number.parseInt(part.trim(), 10);
    if (Number.isInteger(n) && n > 0) ids.push(n);
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

function syncIsaFilterToUrl(ids: number[]): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (ids.length === 0) params.delete("isa");
  else params.set("isa", ids.join(","));
  const qs = params.toString();
  const path = window.location.pathname;
  window.history.replaceState(null, "", qs.length > 0 ? `${path}?${qs}` : path);
}

function recentEventsIsaParam(
  isaUserIds: number[],
): { isaUserIds?: number[] } | Record<string, never> {
  if (isaUserIds.length === 0) return {};
  return { isaUserIds };
}

type IsaRosterState =
  | { kind: "pending" }
  | { kind: "ready"; rows: IsaRow[] }
  | { kind: "unavailable" };

const POLL_MS = 8000;

export function LiveFeed({ variant = "panel", limit: limitProp }: LiveFeedProps) {
  const pageSize = limitProp ?? (variant === "hud" ? 64 : 30);
  const [feedTab, setFeedTab] = useState<FeedTab>("live");

  const defaultDraft = useMemo(() => rollingDaysDraft(6), []);
  const [fromInput, setFromInput] = useState(() => localToInputValue(new Date(defaultDraft.fromIso)));
  const [toInput, setToInput] = useState(() => localToInputValue(new Date(defaultDraft.toIso)));
  const [committedRange, setCommittedRange] = useState<{ fromIso: string; toIso: string } | null>(null);

  const [headRows, setHeadRows] = useState<RecentEventsRow[]>([]);
  const [tailRows, setTailRows] = useState<RecentEventsRow[]>([]);
  const [page0HasMore, setPage0HasMore] = useState(false);
  const [lastAppendHasMore, setLastAppendHasMore] = useState(false);
  const [durationCallFilter, setDurationCallFilter] = useState<RecentEventsCallFilter>("all");
  const [selectedIsaUserIds, setSelectedIsaUserIds] = useState<number[]>(() =>
    parseIsaUserIdsFromUrl(),
  );
  const selectedIsaKey = selectedIsaUserIds.join(",");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [auditsByCallId, setAuditsByCallId] = useState(() => new Map<number, CallAuditApiResponse | null>());
  const [auditFilter, setAuditFilter] = useState<AuditListFilter>(DEFAULT_AUDIT_LIST_FILTER);
  const [auditLookbackDays, setAuditLookbackDays] = useState<AuditLookbackDays>(30);
  const [auditDrawerRow, setAuditDrawerRow] = useState<RecentEventsRow | null>(null);
  const [isaSuspiciousRollups, setIsaSuspiciousRollups] = useState<Record<string, IsaSuspiciousRollup>>({});
  const auditDrawerCallIdRef = useRef<number | null>(null);
  const [isaRosterState, setIsaRosterState] = useState<IsaRosterState>({ kind: "pending" });
  const [isaCoachingRows, setIsaCoachingRows] = useState<IsaCoachingRow[]>([]);
  const [coachingRefreshNonce, setCoachingRefreshNonce] = useState(0);

  useEffect(() => {
    auditDrawerCallIdRef.current = auditDrawerRow?.last_outbound_fub_call_id ?? null;
  }, [auditDrawerRow]);

  useEffect(() => {
    let cancelled = false;
    void api
      .isas()
      .then((r) => {
        if (cancelled) return;
        const rows = r.rows.filter(
          (x) => x.active === 1 && (x.departed_at == null || x.departed_at.length === 0),
        );
        setIsaRosterState({ kind: "ready", rows });
      })
      .catch(() => {
        if (!cancelled) setIsaRosterState({ kind: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const displayRows = useMemo(
    () => mergeDisplayRows(headRows, tailRows),
    [headRows, tailRows],
  );

  const filteredDisplayRows = useMemo(
    () => filterRowsByAuditChips(displayRows, auditsByCallId, auditFilter),
    [displayRows, auditsByCallId, auditFilter],
  );

  const headerMetrics = useMemo(
    () => computeAuditHeaderMetrics(filteredDisplayRows, auditsByCallId, auditLookbackDays),
    [filteredDisplayRows, auditsByCallId, auditLookbackDays],
  );

  useEffect(() => {
    let cancelled = false;
    void api
      .isaCoachingSummaries({ lookbackDays: auditLookbackDays })
      .then((r) => {
        if (!cancelled) setIsaCoachingRows(r.rows);
      })
      .catch(() => {
        /* keep prior rows on failure */
      });
    return () => {
      cancelled = true;
    };
  }, [auditLookbackDays, coachingRefreshNonce]);

  const auditDailyTrend = useMemo(
    () => computeDailyRawAvgByDay(filteredDisplayRows, auditsByCallId, 14),
    [filteredDisplayRows, auditsByCallId],
  );

  const coachingCards = useMemo(
    () =>
      buildIsaCoachingCardsForRoster(
        isaRosterState.kind === "ready" ? isaRosterState.rows : null,
        isaCoachingRows,
      ),
    [isaRosterState, isaCoachingRows],
  );

  const leadCountsByIsa = useMemo(() => countRowsByIsaUserId(filteredDisplayRows), [filteredDisplayRows]);

  const auditorFilterOptions = useMemo(
    () => collectDistinctAuditors(displayRows, auditsByCallId),
    [displayRows, auditsByCallId],
  );
  const isaFilterOptions = useMemo(() => collectDistinctIsaKeys(displayRows), [displayRows]);
  const dayFilterOptions = useMemo(() => collectDistinctDays(displayRows), [displayRows]);

  const onAuditSaved = useCallback((a: CallAuditApiResponse | null) => {
    const cid = auditDrawerCallIdRef.current;
    setAuditsByCallId((prev) => {
      const next = new Map(prev);
      if (a == null) {
        if (cid != null) next.set(cid, null);
        return next;
      }
      next.set(a.fubCallId, a);
      return next;
    });
    setCoachingRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const ids = [
      ...new Set(
        displayRows
          .map((r) => r.last_outbound_fub_call_id)
          .filter((x): x is number => x != null && x > 0),
      ),
    ];
    if (ids.length === 0) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void api
        .callAuditsBatch(ids)
        .then((res) => {
          if (cancelled) return;
          setAuditsByCallId((prev) => {
            const next = new Map(prev);
            for (const id of ids) {
              next.set(id, res.audits[String(id)] ?? null);
            }
            return next;
          });
          setIsaSuspiciousRollups(res.isaSuspiciousRollups ?? {});
        })
        .catch(() => {
          /* ignore */
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [displayRows]);

  const canLoadMore = tailRows.length === 0 ? page0HasMore : lastAppendHasMore;

  const listRef = useRef<HTMLUListElement | null>(null);
  const sentinelRef = useRef<HTMLLIElement | null>(null);
  const loadingMoreRef = useRef(false);
  /** Live/historical feed sentinel observer — refreshed after append so IO fires when sentinel stays visible. */
  const feedScrollObserverRef = useRef<IntersectionObserver | null>(null);

  const scrollStateRef = useRef({
    feedTab,
    canLoadMore,
    displayRows,
    durationCallFilter,
    selectedIsaUserIds,
    pageSize,
    historicalRange: committedRange,
  });
  scrollStateRef.current = {
    feedTab,
    canLoadMore,
    displayRows,
    durationCallFilter,
    selectedIsaUserIds,
    pageSize,
    historicalRange: committedRange,
  };

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    const {
      canLoadMore: more,
      displayRows: rows,
      durationCallFilter: durationFilter,
      selectedIsaUserIds: isaIds,
      pageSize: ps,
      feedTab: tab,
      historicalRange,
    } = scrollStateRef.current;
    if (!more) return;
    const last = rows[rows.length - 1];
    if (!last) return;
    if (tab === "historical" && historicalRange == null) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const r = await api.recentEvents({
        limit: ps,
        beforeOccurredAt: last.occurred_at,
        beforeId: last.id,
        ...recentEventsCallFilterParam(durationFilter),
        ...recentEventsIsaParam(isaIds),
        ...(tab === "historical" && historicalRange != null
          ? {
              fromOccurredAt: historicalRange.fromIso,
              toOccurredAt: historicalRange.toIso,
            }
          : {}),
      });
      setTailRows((prev) => {
        const ids = new Set(prev.map((x) => x.id));
        const add = r.rows.filter((x) => !ids.has(x.id));
        return [...prev, ...add];
      });
      setLastAppendHasMore(r.hasMore);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
      // IntersectionObserver does not fire again if the sentinel remains intersecting after
      // new rows mount above it. Re-observe after commit so chained pages load.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const io = feedScrollObserverRef.current;
          const el = sentinelRef.current;
          if (!io || !el || loadingMoreRef.current) return;
          if (!scrollStateRef.current.canLoadMore) return;
          io.unobserve(el);
          io.observe(el);
        });
      });
    }
  }, []);

  useEffect(() => {
    if (feedTab !== "live") return;
    let cancelled = false;
    let timer: number | undefined;
    setTailRows([]);
    setLastAppendHasMore(false);
    setLoading(true);

    const tick = async () => {
      try {
        const r = await api.recentEvents({
          limit: pageSize,
          ...recentEventsCallFilterParam(durationCallFilter),
          ...recentEventsIsaParam(selectedIsaUserIds),
        });
        if (!cancelled) {
          setHeadRows(r.rows);
          setPage0HasMore(r.hasMore);
          setTailRows((prev) => {
            const headIds = new Set(r.rows.map((x) => x.id));
            return prev.filter((x) => !headIds.has(x.id));
          });
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = window.setTimeout(tick, POLL_MS);
        }
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [feedTab, pageSize, durationCallFilter, selectedIsaKey]);

  useEffect(() => {
    if (feedTab !== "historical") return;
    if (committedRange == null) {
      setLoading(false);
      setHeadRows([]);
      setTailRows([]);
      setPage0HasMore(false);
      setLastAppendHasMore(false);
      return;
    }
    let cancelled = false;
    setTailRows([]);
    setLastAppendHasMore(false);
    setLoading(true);

    void (async () => {
      try {
        const r = await api.recentEvents({
          limit: pageSize,
          fromOccurredAt: committedRange.fromIso,
          toOccurredAt: committedRange.toIso,
          ...recentEventsCallFilterParam(durationCallFilter),
          ...recentEventsIsaParam(selectedIsaUserIds),
        });
        if (!cancelled) {
          setHeadRows(r.rows);
          setPage0HasMore(r.hasMore);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [feedTab, committedRange, pageSize, durationCallFilter, selectedIsaKey]);

  useEffect(() => {
    const root = listRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || loading) return;

    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((e) => e.isIntersecting);
        if (!hit) return;
        const s = scrollStateRef.current;
        if (!s.canLoadMore || loadingMoreRef.current) return;
        void loadMore();
      },
      { root, rootMargin: "120px", threshold: 0 },
    );
    feedScrollObserverRef.current = io;
    io.observe(sentinel);
    return () => {
      feedScrollObserverRef.current = null;
      io.disconnect();
    };
  }, [loadMore, durationCallFilter, selectedIsaKey, pageSize, loading, canLoadMore, feedTab, committedRange]);

  const rosterForIsaChips =
    isaRosterState.kind === "ready" ? isaRosterState.rows : [];

  const toggleIsaFilter = (fubUserId: number) => {
    setSelectedIsaUserIds((prev) => {
      const set = new Set(prev);
      if (set.has(fubUserId)) set.delete(fubUserId);
      else set.add(fubUserId);
      const next = [...set].sort((a, b) => a - b);
      syncIsaFilterToUrl(next);
      return next;
    });
  };

  const clearIsaFilter = () => {
    setSelectedIsaUserIds([]);
    syncIsaFilterToUrl([]);
  };

  const applyHistoricalPreset = (build: () => { fromIso: string; toIso: string }) => {
    const { fromIso, toIso } = build();
    setFromInput(localToInputValue(new Date(fromIso)));
    setToInput(localToInputValue(new Date(toIso)));
    setCommittedRange({ fromIso, toIso });
    setError(null);
  };

  const loadHistoricalFromInputs = () => {
    try {
      const fromIso = inputValueToIso(fromInput);
      const toIso = inputValueToIso(toInput);
      if (new Date(fromIso).getTime() > new Date(toIso).getTime()) {
        setError("Start must be before end.");
        return;
      }
      setError(null);
      setCommittedRange({ fromIso, toIso });
    } catch {
      setError("Invalid date values.");
    }
  };

  const title =
    variant === "hud" ? (
      <h3 className="text-base font-semibold uppercase tracking-wider text-slate-200">
        Live activity
      </h3>
    ) : (
      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
        Recent tag state changes
      </h3>
    );

  const listMaxClass =
    variant === "hud" ? "max-h-[min(85vh,56rem)]" : "max-h-96";

  const tooltipBody = RECENT_TAG_STATE_HELP;

  const emptyMessage =
    filteredDisplayRows.length === 0 && displayRows.length > 0
      ? "No rows match the audit filters. Clear filters to see all loaded activity."
      : feedTab === "historical" && committedRange == null
        ? "Pick a preset or set the range below, then Load range."
        : feedTab === "historical"
          ? "No events in this window."
          : "No events yet.";

  const openHeaderAudit =
    auditDrawerRow?.last_outbound_fub_call_id != null
      ? auditsByCallId.get(auditDrawerRow.last_outbound_fub_call_id) ?? null
      : null;

  return (
    <>
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-col gap-3">
          <CallAuditSummaryHeader
            metrics={headerMetrics}
            openAudit={openHeaderAudit}
            openIsaUserId={auditDrawerRow?.isa_user_id ?? null}
            coachingCards={coachingCards}
            leadCountsByIsa={leadCountsByIsa}
            filters={auditFilter}
            onFiltersChange={setAuditFilter}
            auditorOptions={auditorFilterOptions}
            isaOptions={isaFilterOptions}
            dayOptions={dayFilterOptions}
            isaSuspiciousRollups={isaSuspiciousRollups}
            auditLookbackDays={auditLookbackDays}
            onAuditLookbackDaysChange={setAuditLookbackDays}
            auditDailyTrend={auditDailyTrend}
          />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex flex-wrap items-center gap-2">
            {title}
            <PlainInfoTooltip
              label={variant === "hud" ? "About live activity" : "About recent tag state changes"}
              body={tooltipBody}
            />
          </div>
          <div
            className="inline-flex shrink-0 rounded-full border border-slate-700/90 bg-slate-950/80 p-0.5 shadow-inner shadow-black/30 ring-1 ring-white/5"
            role="tablist"
            aria-label="Feed mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === "live"}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                feedTab === "live"
                  ? "bg-gradient-to-b from-emerald-500/25 to-emerald-600/15 text-emerald-100 shadow-sm ring-1 ring-emerald-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
              onClick={() => setFeedTab("live")}
            >
              Live
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === "historical"}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                feedTab === "historical"
                  ? "bg-gradient-to-b from-sky-500/25 to-sky-600/15 text-sky-100 shadow-sm ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
              onClick={() => setFeedTab("historical")}
            >
              Historical
            </button>
          </div>
        </div>

        {feedTab === "historical" ? (
          <div className="rounded-lg border border-slate-800/90 bg-gradient-to-br from-slate-950/90 via-slate-900/60 to-slate-950/80 p-3 shadow-inner shadow-black/20 ring-1 ring-slate-700/40">
            <p className="mb-2 text-[11px] leading-snug text-slate-500">{HISTORICAL_RANGE_NOTE}</p>
            <div className="flex flex-wrap gap-2">
              {HISTORICAL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="rounded-full border border-slate-600/80 bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-sky-100"
                  onClick={() => applyHistoricalPreset(p.build)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
              <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-[11px] text-slate-500">
                From
                <input
                  type="datetime-local"
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500/60 focus:outline-none focus:ring-1 focus:ring-sky-500/30"
                  value={fromInput}
                  onChange={(e) => setFromInput(e.target.value)}
                />
              </label>
              <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-[11px] text-slate-500">
                To
                <input
                  type="datetime-local"
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500/60 focus:outline-none focus:ring-1 focus:ring-sky-500/30"
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="rounded-lg bg-gradient-to-b from-sky-600 to-sky-700 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-sky-900/40 ring-1 ring-sky-400/30 transition hover:from-sky-500 hover:to-sky-600"
                onClick={() => loadHistoricalFromInputs()}
              >
                Load range
              </button>
            </div>
            {committedRange != null ? (
              <p className="mt-2 text-xs font-medium text-slate-400">
                Showing{" "}
                <span className="text-slate-200">{formatRangeSummary(committedRange.fromIso, committedRange.toIso)}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500/40"
                checked={durationCallFilter === "outbound_30_90"}
                onChange={(e) => {
                  if (e.target.checked) setDurationCallFilter("outbound_30_90");
                  else setDurationCallFilter("all");
                }}
              />
              <span title="Outbound calls from 30 seconds up to but not including 90 seconds (latest dial in the 14d window)">
                30s–{"<"}90s outbound only
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
              <input
                type="checkbox"
                className="rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500/40"
                checked={durationCallFilter === "conversation"}
                onChange={(e) => {
                  if (e.target.checked) setDurationCallFilter("conversation");
                  else setDurationCallFilter("all");
                }}
              />
              <span title="Outbound calls between 90 seconds and 5 minutes (latest dial in the 14d window)">
                90s–5 min outbound only
              </span>
            </label>
          </div>
          {feedTab === "live" ? (
            <span className="flex items-center gap-2 text-xs text-slate-500">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
              polling every 8s
            </span>
          ) : (
            <span className="text-xs text-slate-500">Loads on demand (no polling)</span>
          )}
        </div>
        {rosterForIsaChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
              ISA
            </span>
            {rosterForIsaChips.map((isa) => {
              const selected = selectedIsaUserIds.includes(isa.fub_user_id);
              const label = isa.name ?? `User #${isa.fub_user_id}`;
              return (
                <button
                  key={isa.fub_user_id}
                  type="button"
                  aria-pressed={selected}
                  title={`Filter to ${label}`}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    selected
                      ? "border-sky-500/60 bg-sky-900/50 text-sky-100"
                      : "border-slate-700 bg-slate-900/80 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                  }`}
                  onClick={() => toggleIsaFilter(isa.fub_user_id)}
                >
                  {label}
                </button>
              );
            })}
            {selectedIsaUserIds.length > 0 ? (
              <button
                type="button"
                className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-500 hover:text-slate-300"
                onClick={clearIsaFilter}
              >
                Clear ISA filter
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {error && (
        <p className="mt-2 rounded bg-red-900/40 px-2 py-1 text-xs text-red-300">{error}</p>
      )}
      <ul
        ref={listRef}
        className={`mt-3 space-y-2 overflow-y-auto pr-1 ${listMaxClass}`}
      >
        {loading && (
          <li className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            Loading…
          </li>
        )}
        {!loading &&
          filteredDisplayRows.map((r) => (
            <LiveFeedEventRow
              key={r.id}
              r={r}
              audit={
                r.last_outbound_fub_call_id != null
                  ? auditsByCallId.get(r.last_outbound_fub_call_id)
                  : undefined
              }
              onOpenAudit={setAuditDrawerRow}
            />
          ))}
        {!loading && filteredDisplayRows.length === 0 && (
          <li className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            {emptyMessage}
          </li>
        )}
        {!loading && canLoadMore ? (
          <li
            ref={sentinelRef}
            className="list-none py-2 text-center text-xs text-slate-500"
            aria-hidden
          >
            {loadingMore ? "Loading older…" : "Scroll for more"}
          </li>
        ) : null}
      </ul>
    </div>
    {auditDrawerRow != null && auditDrawerRow.last_outbound_fub_call_id != null ? (
      <CallAuditDrawer
        row={auditDrawerRow}
        feedTab={feedTab}
        serverAudit={auditsByCallId.get(auditDrawerRow.last_outbound_fub_call_id)}
        onClose={() => setAuditDrawerRow(null)}
        onSaved={onAuditSaved}
      />
    ) : null}
  </>
  );
}
