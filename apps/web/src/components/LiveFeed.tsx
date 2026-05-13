import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TAG_COLORS, TAG_LABELS } from "@fub-isa/shared/tags";
import { api, type RecentEventsRow } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { fubLeadUrl } from "../lib/fub.js";
import { FubLeadLink } from "./FubLeadLink.js";
import { PlainInfoTooltip } from "./PlainInfoTooltip.js";

/** Matches `RECENT_EVENTS_CALL_LOOKBACK_DAYS` in the API (outbound call join window). */
const OUTBOUND_CALL_LOOKBACK_LABEL = "14d";

const RECENT_TAG_STATE_HELP =
  "Leads that currently carry an ISA tag, for assignees on the active ISA roster (Manage ISAs) only, " +
  "ordered by the last time that tag appeared in our state table. Removed tags disappear here; if a tag is " +
  "re-applied later, it shows with the newer time—not necessarily a brand-new lead. Outbound call length is " +
  `the latest dial to that lead in the last ${OUTBOUND_CALL_LOOKBACK_LABEL} (preferring the ISA on the row ` +
  "when known). Recording links may require an active Follow Up Boss browser session. Scroll the list to load " +
  "older rows when available.";

/**
 * Outbound talk-time badge colors (auditor buckets).
 * API `callFilter=conversation` uses **90–300s** only (first orange + green); see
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

export type LiveFeedVariant = "panel" | "hud";

export interface LiveFeedProps {
  /** Embedded dashboard column vs full-page HUD layout */
  variant?: LiveFeedVariant;
  /** Max rows from `recentEvents` (default 30 panel, 64 hud) */
  limit?: number;
}

const POLL_MS = 8000;

export function LiveFeed({ variant = "panel", limit: limitProp }: LiveFeedProps) {
  const pageSize = limitProp ?? (variant === "hud" ? 64 : 30);
  const [headRows, setHeadRows] = useState<RecentEventsRow[]>([]);
  const [tailRows, setTailRows] = useState<RecentEventsRow[]>([]);
  const [page0HasMore, setPage0HasMore] = useState(false);
  const [lastAppendHasMore, setLastAppendHasMore] = useState(false);
  const [conversationOnly, setConversationOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const displayRows = useMemo(
    () => mergeDisplayRows(headRows, tailRows),
    [headRows, tailRows],
  );

  const canLoadMore = tailRows.length === 0 ? page0HasMore : lastAppendHasMore;

  const listRef = useRef<HTMLUListElement | null>(null);
  const sentinelRef = useRef<HTMLLIElement | null>(null);
  const loadingMoreRef = useRef(false);

  const scrollStateRef = useRef({
    canLoadMore,
    displayRows,
    conversationOnly,
    pageSize,
  });
  scrollStateRef.current = { canLoadMore, displayRows, conversationOnly, pageSize };

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    const { canLoadMore: more, displayRows: rows, conversationOnly: conv, pageSize: ps } =
      scrollStateRef.current;
    if (!more) return;
    const last = rows[rows.length - 1];
    if (!last) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const r = await api.recentEvents({
        limit: ps,
        beforeOccurredAt: last.occurred_at,
        beforeId: last.id,
        ...(conv ? { callFilter: "conversation" as const } : {}),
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
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    setTailRows([]);
    setLastAppendHasMore(false);

    const tick = async () => {
      try {
        const r = await api.recentEvents({
          limit: pageSize,
          ...(conversationOnly ? { callFilter: "conversation" as const } : {}),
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
  }, [pageSize, conversationOnly]);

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
    io.observe(sentinel);
    return () => {
      io.disconnect();
    };
  }, [loadMore, conversationOnly, pageSize, loading, canLoadMore]);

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

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex flex-wrap items-center gap-2">
          {title}
          <PlainInfoTooltip
            label={
              variant === "hud" ? "About live activity" : "About recent tag state changes"
            }
            body={RECENT_TAG_STATE_HELP}
          />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              className="rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500/40"
              checked={conversationOnly}
              onChange={(e) => setConversationOnly(e.target.checked)}
            />
            <span title="Outbound calls between 90 seconds and 5 minutes (latest dial in the 14d window)">
              90s–5 min outbound only
            </span>
          </label>
          <span className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            polling every 8s
          </span>
        </div>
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
          displayRows.map((r) => {
            const primaryHref = r.lead_url ?? fubLeadUrl(r.fub_person_id);
            const badge = outboundCallBadge(
              r.last_outbound_fub_call_id,
              r.last_outbound_duration_seconds,
            );
            const transcript = r.last_outbound_transcript?.trim() ?? "";
            const hasTranscript = transcript.length > 0;
            const callTs =
              r.last_outbound_called_at != null && r.last_outbound_called_at.length > 0
                ? new Date(r.last_outbound_called_at).toLocaleString()
                : null;
            const rec = r.last_outbound_recording_url?.trim();
            return (
              <li
                key={r.id}
                className="rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: `${TAG_COLORS[r.tag]}20`,
                      color: TAG_COLORS[r.tag],
                    }}
                  >
                    {TAG_LABELS[r.tag]}
                  </span>
                  <span className="text-xs text-slate-500">
                    {new Date(r.occurred_at).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-slate-200">
                  <span className="font-medium">{r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}</span>{" "}
                  touched lead{" "}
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
          })}
        {!loading && displayRows.length === 0 && (
          <li className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            No events yet.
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
  );
}
