/**
 * @file apps/web/src/pages/ManagerDashboard.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { FubLeadLink } from "../components/FubLeadLink.js";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { useSettings } from "../lib/settings.js";

const POLL_MS = 15_000;

type Overview = Awaited<ReturnType<typeof api.manager.overview>>;
type LbRow = Awaited<
  ReturnType<typeof api.manager.leaderboard>
>["rows"][number];
type FunnelResp = Awaited<ReturnType<typeof api.manager.funnel>>;
type ChannelsResp = Awaited<ReturnType<typeof api.manager.channels>>;
type HourlyResp = Awaited<ReturnType<typeof api.manager.hourly>>;
type SourcesResp = Awaited<ReturnType<typeof api.manager.sources>>;

type SortKey = keyof Pick<
  LbRow,
  | "name"
  | "dials"
  | "conversations"
  | "transfers"
  | "talk_time_seconds"
  | "connect_rate"
  | "transfer_rate"
  | "last_activity_at"
>;

function formatTalkSecs(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${m.toString().padStart(2, "0")}`;
}

function formatRelative(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  let sec = Math.floor((Date.now() - t) / 1000);
  if (sec < 0) sec = 0;
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function isStaleActivity(iso: string | null, staleMinutes = 30): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return true;
  return Date.now() - t > staleMinutes * 60 * 1000;
}

function hourLabelFromBucket(bucket: string): string {
  const seg = bucket.split("T")[1];
  if (!seg) return bucket;
  return seg.slice(0, 5);
}

/** Radial arc gauge — same strokeDasharray pattern as IsaCommunicationVolume. */
const TransferTargetGauge = memo(function TransferTargetGauge({
  transfers,
  target,
}: {
  transfers: number;
  target: number;
}) {
  const pct = target > 0 ? Math.min(1, transfers / target) : 0;
  const pctDisplay = Math.round(pct * 100);
  const strokeClass =
    pctDisplay < 40
      ? "stroke-red-500"
      : pctDisplay < 80
        ? "stroke-amber-400"
        : "stroke-emerald-400";
  const r = 22;
  const c = 2 * Math.PI * r;
  const dash = pct * c;
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative flex h-[120px] w-[120px] items-center justify-center">
        <svg width="120" height="120" viewBox="0 0 56 56" className="shrink-0">
          <circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            strokeWidth="4"
            className="stroke-slate-800"
          />
          <circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${c}`}
            transform="rotate(-90 28 28)"
            className={strokeClass}
          />
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-slate-100">
            {transfers}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-slate-500">
            / {target} goal
          </span>
        </div>
      </div>
      <span className="text-xs tabular-nums text-slate-400">{pctDisplay}%</span>
    </div>
  );
});

function ConnectRateBar({ rate }: { rate: number }) {
  const pct = Math.min(100, Math.max(0, rate * 100));
  return (
    <div className="flex min-w-[120px] items-center gap-2">
      <div className="h-2 w-full max-w-[100px] overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-sky-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-slate-300">
        {(rate * 100).toFixed(1)}%
      </span>
    </div>
  );
}

function SmsResponseRadial({ rate }: { rate: number }) {
  const pct = Math.min(1, Math.max(0, rate));
  const r = 15;
  const c = 2 * Math.PI * r;
  const dash = pct * c;
  return (
    <div className="flex flex-col items-center gap-1">
      <svg width="56" height="56" viewBox="0 0 40 40" className="shrink-0">
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          strokeWidth="3"
          className="stroke-slate-800"
        />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          transform="rotate(-90 20 20)"
          className="stroke-emerald-400"
        />
      </svg>
      <span className="text-center text-[11px] font-semibold tabular-nums text-slate-200">
        {(pct * 100).toFixed(1)}%
      </span>
      <span className="text-[9px] text-slate-500">SMS reply ratio</span>
    </div>
  );
}

const PRIMARY_FUNNEL_LABEL: Record<string, string> = {
  new_leads_dialed: "New leads dialed",
  conversations: "Conversations",
  transfers: "Transfers",
  stage_advanced: "Stage advanced",
};

function ManagerPipelineFunnel({ funnel }: { funnel: FunnelResp }) {
  const primary = funnel.primary;
  const max = Math.max(1, ...primary.map((p) => p.count));

  return (
    <div className="flex flex-wrap gap-6">
      <div className="min-w-[280px] flex-1">
        <h3 className="mb-3 text-sm font-semibold text-slate-200">
          ISA pipeline (today)
        </h3>
        <ol className="space-y-2" aria-label="Manager pipeline funnel">
          {primary.map((stage, idx) => {
            const ratio = stage.count / max;
            const barWidth =
              stage.count === 0 ? "0%" : `min(100%, max(4px, ${ratio * 100}%))`;
            const pct =
              stage.pct_to_next != null ? `${stage.pct_to_next.toFixed(1)}%` : "—";
            return (
              <li
                key={stage.key}
                className="grid grid-cols-[11rem_minmax(0,1fr)_4rem] items-center gap-2"
              >
                <div className="truncate text-xs font-medium text-slate-200">
                  {PRIMARY_FUNNEL_LABEL[stage.key] ?? stage.key}
                </div>
                <div className="flex h-7 w-full items-center rounded bg-slate-800/60">
                  <div
                    className="relative mx-auto h-full overflow-hidden rounded bg-slate-800/60 transition-[width]"
                    style={{ width: barWidth }}
                  >
                    <div className="h-full w-full bg-emerald-600/70" />
                  </div>
                </div>
                <div className="text-right text-xs tabular-nums text-slate-300">
                  {stage.count.toLocaleString()}
                  {idx < primary.length - 1 && (
                    <div className="text-[10px] text-slate-500">→ {pct}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <aside className="max-w-xs shrink-0 rounded-lg border border-dashed border-slate-700 bg-slate-900/40 p-3">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Informational only — not an ISA target
        </p>
        <ul className="mt-2 space-y-1 text-xs text-slate-400">
          {funnel.informational.map((row) => (
            <li key={row.key} className="flex justify-between gap-4">
              <span className="text-slate-500">
                {row.key === "appointments_set"
                  ? "Appointments set"
                  : row.key === "appointments_showed"
                    ? "Appointments showed (inferred)"
                    : row.key}
              </span>
              <span className="tabular-nums text-slate-300">{row.count}</span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

function responseSecondsToClass(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "text-slate-500";
  if (seconds < 300) return "text-emerald-400";
  if (seconds < 900) return "text-amber-300";
  if (seconds <= 1800) return "text-orange-400";
  return "text-red-400";
}

function formatResponseMmSs(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

type SpeedToLeadDetailResp = Awaited<
  ReturnType<typeof api.manager.speedToLeadDetail>
>;

function SpeedToLeadDetailModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [data, setData] = useState<SpeedToLeadDetailResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api.manager
      .speedToLeadDetail()
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch((err) => {
        if (!cancelled) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const formatUnix = (unix: number, tz: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(unix * 1000));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Speed to lead — today&apos;s cohort
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              MM:SS from FUB lead created → first stored call (smart-list cohort when
              configured).
            </p>
            {data && (
              <>
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  Window {data.window.from.slice(0, 16)}… →{" "}
                  {data.window.to_exclusive.slice(0, 16)}… ({data.app_tz}) · max{" "}
                  {data.speed_leads_max_age_days}d old
                  {data.speed_leads_list_filter_active &&
                    data.speed_leads_smart_list_id != null && (
                      <>
                        {" "}
                        · list #{data.speed_leads_smart_list_id}
                      </>
                    )}
                </p>
                {!data.speed_leads_list_filter_active && (
                  <p className="mt-1 text-[11px] text-amber-300/90">
                    Smart-list filter off (
                    <code className="rounded bg-slate-900 px-1">SPEED_LEADS_SMART_LIST_ID</code>{" "}
                    unset) — all leads in window qualify.
                  </p>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
          >
            ✕
          </button>
        </header>

        {error && (
          <div className="border-b border-red-900/60 bg-red-950/40 px-5 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && !data ? (
            <p className="text-center text-sm text-slate-500">Loading leads…</p>
          ) : data && data.rows.length === 0 ? (
            <p className="text-center text-sm text-slate-500">
              No leads in this cohort (check smart list sync and FUB created date in
              app timezone).
            </p>
          ) : data ? (
            <>
              {data.truncated && (
                <p className="mb-3 text-xs text-amber-300/90">
                  Showing the first {data.rows.length} leads only — cohort is larger.
                </p>
              )}
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3 font-medium">Lead</th>
                    <th className="py-2 pr-3 font-medium">Created (FUB)</th>
                    <th className="py-2 pr-3 font-medium">First call</th>
                    <th className="py-2 font-medium">Response</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr
                      key={row.fub_person_id}
                      className="border-b border-slate-800/80 align-top"
                    >
                      <td className="py-2 pr-3">
                        <span className="font-mono tabular-nums text-slate-200">
                          {row.fub_person_id}
                        </span>
                        <FubLeadLink fubPersonId={row.fub_person_id} />
                        {(row.phone || row.email) && (
                          <p className="mt-1 max-w-[220px] truncate text-[11px] text-slate-500">
                            {[row.phone, row.email].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-300">
                        {formatUnix(row.created_at_unix, data.app_tz)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-300">
                        {row.first_call_unix != null ? (
                          formatUnix(row.first_call_unix, data.app_tz)
                        ) : (
                          <span className="text-slate-500">Pending</span>
                        )}
                      </td>
                      <td
                        className={`py-2 font-mono font-semibold tabular-nums ${responseSecondsToClass(row.response_seconds)}`}
                      >
                        {formatResponseMmSs(row.response_seconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Avoid misleading “hot” color when the denominator is tiny. */
const SOURCE_COLOR_MIN_DIALS = 5;

type SourceRow = SourcesResp["rows"][number];

type SourceScatterRow = SourceRow & { dialsPlot: number };

function sourceTransferFill(row: SourceRow): string {
  if (row.dials < SOURCE_COLOR_MIN_DIALS) return "#64748b";
  const t = Math.min(1, row.transfer_rate * 25);
  const h = Math.round(250 - t * 130);
  const s = Math.round(55 + t * 15);
  const l = Math.round(48 + t * 12);
  return `hsl(${h} ${s}% ${l}%)`;
}

function SourceDotShape(props: {
  cx?: number;
  cy?: number;
  payload?: SourceScatterRow;
}) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  const r = Math.min(22, 8 + Math.sqrt(payload.conversations + 1));
  const fill = sourceTransferFill(payload);
  return (
    <g>
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={fill}
        fillOpacity={0.9}
        stroke="#0f172a"
        strokeWidth={1}
      />
    </g>
  );
}

function SourcePerformanceTooltip(props: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: SourceScatterRow }>;
}) {
  const { active, payload } = props;
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const connPct = (row.conversation_rate * 100).toFixed(1);
  const xferPct = (row.transfer_rate * 100).toFixed(1);
  return (
    <div className="max-w-xs rounded border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-lg">
      <p className="mb-2 font-semibold leading-snug text-slate-100">{row.source}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums text-slate-300">
        <dt className="text-slate-500">Dials</dt>
        <dd>{row.dials}</dd>
        <dt className="text-slate-500">Conversations</dt>
        <dd>{row.conversations}</dd>
        <dt className="text-slate-500">Transfers</dt>
        <dd>{row.transfers}</dd>
        <dt className="text-slate-500">Connect %</dt>
        <dd>{connPct}%</dd>
        <dt className="text-slate-500">Transfer %</dt>
        <dd>{xferPct}%</dd>
        <dt className="text-slate-500">Unique leads</dt>
        <dd>{row.unique_leads_dialed}</dd>
        <dt className="text-slate-500">Talk time</dt>
        <dd>{formatTalkSecs(row.talk_time_seconds)}</dd>
      </dl>
      {row.dials < SOURCE_COLOR_MIN_DIALS ? (
        <p className="mt-2 border-t border-slate-800 pt-2 text-[10px] leading-tight text-slate-500">
          Neutral dot color: fewer than {SOURCE_COLOR_MIN_DIALS} dials (transfer % is noisy).
        </p>
      ) : null}
    </div>
  );
}

export function ManagerDashboard() {
  const { settings } = useSettings();
  const isaDailyTransferGoal = settings.managerTargets.isaDailyTransferGoal;
  const teamDailyTransferTarget = settings.managerTargets.teamDailyTransferTarget;

  const [overview, setOverview] = useState<Overview | null>(null);
  const [leaderboard, setLeaderboard] = useState<LbRow[]>([]);
  const [funnel, setFunnel] = useState<FunnelResp | null>(null);
  const [channels, setChannels] = useState<ChannelsResp | null>(null);
  const [hourly, setHourly] = useState<HourlyResp | null>(null);
  const [sources, setSources] = useState<SourcesResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inferBusy, setInferBusy] = useState(false);
  const [inferMsg, setInferMsg] = useState<string | null>(null);
  const [speedDetailOpen, setSpeedDetailOpen] = useState(false);

  const [sortKey, setSortKey] = useState<SortKey>("transfers");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [o, l, f, ch, h, s] = await Promise.all([
        api.manager.overview(),
        api.manager.leaderboard(),
        api.manager.funnel(),
        api.manager.channels(),
        api.manager.hourly(),
        api.manager.sources(),
      ]);
      setOverview(o);
      setLeaderboard(l.rows);
      setFunnel(f);
      setChannels(ch);
      setHourly(h);
      setSources(s);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const teamAvgConversations = useMemo(() => {
    if (leaderboard.length === 0) return 0;
    const sum = leaderboard.reduce((a, r) => a + r.conversations, 0);
    return sum / leaderboard.length;
  }, [leaderboard]);

  const sortedLeaderboard = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const rows = [...leaderboard];
    rows.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = (a.name ?? "").localeCompare(b.name ?? "");
          break;
        case "last_activity_at": {
          const ta = a.last_activity_at
            ? Date.parse(a.last_activity_at)
            : 0;
          const tb = b.last_activity_at
            ? Date.parse(b.last_activity_at)
            : 0;
          cmp = ta - tb;
          break;
        }
        default: {
          const va = a[sortKey] as number;
          const vb = b[sortKey] as number;
          cmp = va - vb;
        }
      }
      return cmp * dir;
    });
    return rows;
  }, [leaderboard, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const paceChartData = useMemo(() => {
    if (!hourly?.hours.length || !overview) return [];
    let cumD = 0;
    let cumT = 0;
    const n = hourly.hours.length;
    const dialGoalEnd = Math.max(
      1,
      overview.dials_yesterday,
      overview.dials,
      Math.ceil(overview.dials * 1.25),
    );
    const xferGoalEnd = Math.max(1, overview.transfers, 5);
    return hourly.hours.map((h, i) => {
      cumD += h.dials;
      cumT += h.transfers;
      const t = (i + 1) / n;
      return {
        hourLabel: hourLabelFromBucket(h.hour_bucket),
        cumulativeDials: cumD,
        cumulativeTransfers: cumT,
        goalDials: t * dialGoalEnd,
        goalTransfers: t * xferGoalEnd,
      };
    });
  }, [hourly, overview]);

  const sourceScatter = useMemo(() => {
    if (!sources?.rows.length) {
      return {
        scatterData: [] as SourceScatterRow[],
        useLogX: false,
        medianDials: 0,
        medianTransfers: 0,
      };
    }
    const rows = sources.rows;
    const dialsPositive = rows.map((r) => r.dials).filter((d) => d > 0);
    const useLogX =
      dialsPositive.length >= 2 &&
      Math.max(...dialsPositive) / Math.min(...dialsPositive) > 50;
    const mid = (values: number[]): number => {
      if (values.length === 0) return 0;
      const s = [...values].sort((a, b) => a - b);
      const i = Math.floor(s.length / 2);
      return s.length % 2 === 1 ? s[i]! : (s[i - 1]! + s[i]!) / 2;
    };
    const medianDials = mid(rows.map((r) => r.dials));
    const medianTransfers = mid(rows.map((r) => r.transfers));
    const scatterData: SourceScatterRow[] = rows.map((r) => ({
      ...r,
      dialsPlot: useLogX ? Math.max(1, r.dials) : r.dials,
    }));
    return { scatterData, useLogX, medianDials, medianTransfers };
  }, [sources]);

  const speedDisplay = useMemo(() => {
    const avg = overview?.speed_to_lead_seconds_avg;
    if (avg == null || !Number.isFinite(avg)) {
      return { text: "--", cls: "text-slate-500" as const };
    }
    const m = Math.floor(avg / 60);
    const s = Math.floor(avg % 60);
    const text = `${m}:${s.toString().padStart(2, "0")}`;
    let cls: string;
    if (avg < 300) cls = "text-emerald-400";
    else if (avg <= 900) cls = "text-amber-300";
    else cls = "text-red-400";
    return { text, cls };
  }, [overview]);

  const handleInfer = async () => {
    setInferBusy(true);
    setInferMsg(null);
    try {
      const r = await api.manager.inferAppointments();
      setInferMsg(
        `Processed ${r.processed} · showed ${r.showed} · no-show ${r.noShow}`,
      );
      void refresh();
    } catch (err) {
      setInferMsg(getErrorMessage(err));
    } finally {
      setInferBusy(false);
    }
  };

  const dialDelta =
    overview != null ? overview.dials - overview.dials_yesterday : 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8">
        <header className="flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              ISA Manager View
            </h1>
            <p className="text-sm text-slate-400">
              Denver-day metrics · refreshes every {POLL_MS / 1000}s
            </p>
          </div>
          <button
            type="button"
            disabled={inferBusy}
            onClick={() => void handleInfer()}
            className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            {inferBusy ? "Inferring…" : "Infer appointment attendance"}
          </button>
        </header>
        {inferMsg && (
          <p className="text-xs text-slate-400" role="status">
            {inferMsg}
          </p>
        )}
        {error && (
          <div className="rounded-lg border border-rose-800 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </div>
        )}

        {/* Zone 1 — Command bar */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div
            className={`rounded-xl border border-slate-800 bg-slate-900/60 p-4 ${loading && !overview ? "animate-pulse" : ""}`}
          >
            <p className="text-xs uppercase tracking-wide text-slate-500">
              Dials today
            </p>
            {overview ? (
              <>
                <p className="mt-1 text-3xl font-bold tabular-nums">
                  {overview.dials.toLocaleString()}
                </p>
                <p
                  className={`mt-1 flex items-center gap-1 text-xs tabular-nums ${
                    dialDelta >= 0 ? "text-emerald-400" : "text-red-400"
                  }`}
                >
                  <span aria-hidden>{dialDelta >= 0 ? "↑" : "↓"}</span>
                  {dialDelta >= 0 ? "+" : ""}
                  {dialDelta} vs yesterday ({overview.dials_yesterday})
                </p>
              </>
            ) : (
              <div className="mt-2 h-12 rounded bg-slate-800/80" />
            )}
          </div>
          <div
            className={`rounded-xl border border-slate-800 bg-slate-900/60 p-4 ${loading && !overview ? "animate-pulse" : ""}`}
          >
            <p className="text-xs uppercase tracking-wide text-slate-500">
              Conversations today
            </p>
            {overview ? (
              <>
                <p className="mt-1 text-3xl font-bold tabular-nums">
                  {overview.conversations.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Connect rate{" "}
                  <span className="font-semibold text-slate-200">
                    {overview.connect_rate_percent != null
                      ? `${overview.connect_rate_percent.toFixed(1)}%`
                      : "—"}
                  </span>
                </p>
              </>
            ) : (
              <div className="mt-2 h-12 rounded bg-slate-800/80" />
            )}
          </div>
          <div
            className={`rounded-xl border border-slate-800 bg-slate-900/60 p-4 ${loading && !overview ? "animate-pulse" : ""}`}
          >
            <abbr
              className="block cursor-help text-xs uppercase tracking-wide text-slate-500 no-underline"
              title={
                "Raw count of transfer_events today (D1). This is not the same as ISA-successful tag tallies used elsewhere on the pace chart—compare side-by-side before inferring funnel health."
              }
            >
              Transfers today
            </abbr>
            {overview ? (
              <TransferTargetGauge
                transfers={overview.transfers}
                target={teamDailyTransferTarget}
              />
            ) : (
              <div className="mt-2 h-28 rounded bg-slate-800/80" />
            )}
          </div>
          <div
            className={`rounded-xl border border-slate-800 bg-slate-900/60 p-4 ${loading && !overview ? "animate-pulse" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs uppercase tracking-wide text-slate-500">
                Speed to lead (avg)
              </p>
              <button
                type="button"
                aria-label="View leads included in speed to lead average"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-700/60 text-slate-500 transition-colors hover:border-slate-600 hover:text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                onClick={() => setSpeedDetailOpen(true)}
              >
                <svg
                  aria-hidden
                  className="h-3.5 w-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </button>
            </div>
            {overview ? (
              <>
                <p
                  className={`mt-2 font-mono text-4xl font-bold tabular-nums ${speedDisplay.cls}`}
                >
                  {speedDisplay.text}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  FUB created → first call · today (
                  <span className="font-mono">{overview.app_tz}</span>)
                  {overview.speed_leads_list_filter_active &&
                    overview.speed_leads_smart_list_id != null && (
                      <> · smart list #{overview.speed_leads_smart_list_id}</>
                    )}
                  {" "}
                  · ≤{overview.speed_leads_max_age_days}d old
                </p>
              </>
            ) : (
              <div className="mt-2 h-12 rounded bg-slate-800/80" />
            )}
          </div>
        </section>

        <SpeedToLeadDetailModal
          open={speedDetailOpen}
          onClose={() => setSpeedDetailOpen(false)}
        />

        {/* Zone 2 — Leaderboard */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-200">
            ISA leaderboard
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs uppercase text-slate-500">
                  {(
                    [
                      ["name", "Name"],
                      ["dials", "Dials"],
                      ["conversations", "Convs"],
                      ["transfers", "Transfers"],
                      ["talk_time_seconds", "Talk"],
                      ["connect_rate", "Connect"],
                      ["transfer_rate", "Xfer rate"],
                      ["last_activity_at", "Last activity"],
                    ] as const
                  ).map(([key, label]) => (
                    <th key={key} className="px-2 py-2 font-medium">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-slate-300"
                        onClick={() => toggleSort(key)}
                      >
                        {label}
                        {sortKey === key ? (sortDir === "desc" ? " ▼" : " ▲") : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading && leaderboard.length === 0 ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 8 }).map((__, j) => (
                        <td key={j} className="px-2 py-2">
                          <div className="h-5 animate-pulse rounded bg-slate-800/80" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  sortedLeaderboard.map((row) => {
                    const stale = isStaleActivity(row.last_activity_at);
                    return (
                      <tr
                        key={row.isa_id}
                        className="border-b border-slate-800/80 hover:bg-slate-800/40"
                      >
                        <td className="px-2 py-2">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className={`inline-block h-2 w-2 rounded-full ${stale ? "bg-red-500" : "bg-emerald-500"}`}
                              title={stale ? "Stale (>30m)" : "Active"}
                              aria-hidden
                            />
                            {row.name ?? `ISA ${row.isa_id}`}
                          </span>
                        </td>
                        <td className="px-2 py-2 tabular-nums">{row.dials}</td>
                        <td
                          className={`px-2 py-2 tabular-nums ${row.conversations > teamAvgConversations ? "font-bold text-slate-50" : ""}`}
                        >
                          {row.conversations}
                        </td>
                        <td className="px-2 py-2">
                          {row.transfers >= isaDailyTransferGoal ? (
                            <span className="rounded-full bg-emerald-900/60 px-2 py-0.5 text-xs font-medium text-emerald-300">
                              {row.transfers}
                            </span>
                          ) : (
                            <span className="tabular-nums">{row.transfers}</span>
                          )}
                        </td>
                        <td className="px-2 py-2 tabular-nums">
                          {formatTalkSecs(row.talk_time_seconds)}
                        </td>
                        <td className="px-2 py-2">
                          <ConnectRateBar rate={row.connect_rate} />
                        </td>
                        <td
                          className={`px-2 py-2 tabular-nums ${
                            row.transfer_rate >= 0.2
                              ? "text-emerald-400"
                              : row.transfer_rate >= 0.1
                                ? "text-amber-300"
                                : "text-red-400"
                          }`}
                        >
                          {(row.transfer_rate * 100).toFixed(1)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-xs tabular-nums ${stale ? "text-red-400" : "text-slate-300"}`}
                        >
                          {formatRelative(row.last_activity_at)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Zone 3 & 4 */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 xl:col-span-2">
            <h2 className="mb-2 text-sm font-semibold text-slate-200">
              Pipeline funnel
            </h2>
            {funnel && !loading ? (
              <ManagerPipelineFunnel funnel={funnel} />
            ) : (
              <div className="h-56 animate-pulse rounded-lg bg-slate-800/60" />
            )}
          </section>
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold text-slate-200">
              Channel mixer
            </h2>
            {channels && channels.rows.length > 0 ? (
              <>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={channels.rows.slice(0, 16).map((r) => ({
                        ...r,
                        isaLabel: (r.name ?? `#${r.isa_id}`).slice(0, 16),
                      }))}
                      margin={{ left: 8, right: 8, top: 8, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                      <XAxis type="number" stroke="#94a3b8" />
                      <YAxis
                        type="category"
                        dataKey="isaLabel"
                        width={100}
                        stroke="#94a3b8"
                      />
                      <Tooltip
                        contentStyle={{
                          background: "#0f172a",
                          border: "1px solid #334155",
                        }}
                      />
                      <Legend />
                      <Bar
                        dataKey="calls"
                        stackId="mix"
                        fill="#3b82f6"
                        name="Calls"
                      />
                      <Bar
                        dataKey="sms"
                        stackId="mix"
                        fill="#22c55e"
                        name="SMS"
                      />
                      <Bar
                        dataKey="email"
                        stackId="mix"
                        fill="#a855f7"
                        name="Email"
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {channels.team_sms_response_rate != null && (
                  <div className="mt-4 flex justify-center border-t border-slate-800 pt-4">
                    <SmsResponseRadial rate={channels.team_sms_response_rate} />
                  </div>
                )}
              </>
            ) : loading ? (
              <div className="h-72 animate-pulse rounded-lg bg-slate-800/60" />
            ) : (
              <p className="text-sm text-slate-500">No channel data.</p>
            )}
          </section>
        </div>

        {/* Zone 5 */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold text-slate-200">
              Hourly pacing (08:00–18:00 Denver)
            </h2>
            <p className="mb-2 text-[11px] text-slate-500">
              Solid: cumulative dials / transfers · Dashed: linear goals · Shaded:
              gap vs dial goal
            </p>
            {paceChartData.length > 0 ? (
              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={paceChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis dataKey="hourLabel" stroke="#94a3b8" />
                    <YAxis stroke="#94a3b8" />
                    <Tooltip
                      contentStyle={{
                        background: "#0f172a",
                        border: "1px solid #334155",
                      }}
                    />
                    <Legend />
                    {paceChartData.slice(0, -1).map((row, i) => {
                      const next = paceChartData[i + 1];
                      if (!next) return null;
                      const hi = Math.max(row.cumulativeDials, row.goalDials);
                      const lo = Math.min(row.cumulativeDials, row.goalDials);
                      return (
                        <ReferenceArea
                          key={row.hourLabel}
                          x1={row.hourLabel}
                          x2={next.hourLabel}
                          y1={lo}
                          y2={hi}
                          strokeOpacity={0}
                          fill={
                            row.cumulativeDials >= row.goalDials
                              ? "rgba(34,197,94,0.18)"
                              : "rgba(239,68,68,0.18)"
                          }
                        />
                      );
                    })}
                    <Line
                      type="monotone"
                      dataKey="cumulativeDials"
                      name="Cumulative dials"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="goalDials"
                      name="Dial goal (linear)"
                      stroke="#64748b"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="cumulativeTransfers"
                      name="Cumulative transfers"
                      stroke="#22c55e"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="goalTransfers"
                      name="Transfer goal (linear)"
                      stroke="#78716c"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : loading ? (
              <div className="h-80 animate-pulse rounded-lg bg-slate-800/60" />
            ) : (
              <p className="text-sm text-slate-500">No hourly buckets.</p>
            )}
          </section>
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-sm font-semibold text-slate-200">
              Source performance
            </h2>
            {sources && sources.rows.length > 0 ? (
              <>
                <p className="mb-2 text-[11px] leading-relaxed text-slate-500">
                  Bubble area ∝ conversations (qualifying call length). Dot color ∝ transfer rate
                  (neutral if under {SOURCE_COLOR_MIN_DIALS} dials). Hover for full source name and
                  metrics.
                  {sourceScatter.useLogX ? (
                    <span className="block text-amber-200/90">
                      Log scale on dials to separate very high-volume sources from the long tail.
                    </span>
                  ) : null}
                </p>
                <p className="mb-2 font-mono text-[10px] text-slate-500">
                  {sources.window.from.slice(0, 16)}… → {sources.window.to_exclusive.slice(0, 16)}…
                </p>
                <div className="h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart
                      margin={{ top: 32, right: 20, bottom: 28, left: 12 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                      <XAxis
                        type="number"
                        dataKey={sourceScatter.useLogX ? "dialsPlot" : "dials"}
                        name="Dials"
                        stroke="#94a3b8"
                        scale={sourceScatter.useLogX ? "log" : "linear"}
                        domain={sourceScatter.useLogX ? [1, "auto"] : ["auto", "auto"]}
                        tickFormatter={(v: number) =>
                          sourceScatter.useLogX && v >= 1000
                            ? `${Math.round(v / 1000)}k`
                            : String(v)
                        }
                        label={{
                          value: sourceScatter.useLogX
                            ? "Dials (today, log scale)"
                            : "Dials (today)",
                          position: "bottom",
                          offset: 12,
                          fill: "#94a3b8",
                          fontSize: 11,
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="transfers"
                        name="Transfers"
                        stroke="#94a3b8"
                        allowDecimals={false}
                        label={{
                          value: "Transfers (today)",
                          angle: -90,
                          position: "insideLeft",
                          fill: "#94a3b8",
                          fontSize: 11,
                        }}
                      />
                      <ZAxis
                        type="number"
                        dataKey="conversations"
                        range={[60, 400]}
                        name="Conversations"
                      />
                      {sourceScatter.medianDials > 0 ? (
                        <ReferenceLine
                          x={sourceScatter.useLogX ? Math.max(1, sourceScatter.medianDials) : sourceScatter.medianDials}
                          stroke="#475569"
                          strokeDasharray="5 5"
                          label={{
                            value: "Median dials",
                            position: "top",
                            fill: "#64748b",
                            fontSize: 10,
                          }}
                        />
                      ) : null}
                      {sourceScatter.medianTransfers > 0 ? (
                        <ReferenceLine
                          y={sourceScatter.medianTransfers}
                          stroke="#475569"
                          strokeDasharray="5 5"
                          label={{
                            value: "Median transfers",
                            position: "right",
                            fill: "#64748b",
                            fontSize: 10,
                          }}
                        />
                      ) : null}
                      <Tooltip
                        cursor={{ strokeDasharray: "3 3" }}
                        content={<SourcePerformanceTooltip />}
                      />
                      <Scatter
                        name="Sources"
                        data={sourceScatter.scatterData}
                        fill="#6366f1"
                        shape={(p: unknown) => (
                          <SourceDotShape
                            {...(p as {
                              cx?: number;
                              cy?: number;
                              payload?: SourceScatterRow;
                            })}
                          />
                        )}
                      />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </>
            ) : loading ? (
              <div className="h-80 animate-pulse rounded-lg bg-slate-800/60" />
            ) : (
              <p className="text-sm text-slate-500">No source breakdown.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
