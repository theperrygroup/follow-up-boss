/**
 * @file apps/web/src/components/IsaCommunicationVolume.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { memo, useCallback, useEffect, useRef, useState } from "react";
import type {
  CommunicationVolumePeriod,
  CommunicationVolumeResponse,
  CommunicationVolumeRow,
} from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { PlainInfoTooltip } from "./PlainInfoTooltip.js";

/** Session-only so each visit starts expanded unless collapsed in-tab (plan: gauge discoverability). */
const COLLAPSE_STORAGE_KEY = "hephaestus_comm_volume_collapsed";

const COMM_VOLUME_STAR_INFO_BODY =
  "The amber star means this ISA is ranked #1 on that channel (calls, emails, or SMS) among all ISAs shown in this section for the Period you pick (Day or Week) and the same local calendar window described below. More than one ISA can show a star if they tie for the highest count. Stars compare peer counts only; they are not the dial caps or targets, and they are separate from the emerald highlight on the card, which reflects combined volume across all three channels.";

function channelStarTitle(
  period: CommunicationVolumePeriod,
  channel: "calls" | "emails" | "sms",
): string {
  const windowWord = period === "week" ? "week" : "day";
  const channelLabel =
    channel === "calls" ? "calls" : channel === "emails" ? "emails" : "SMS";
  return `#1 on ${channelLabel} for the selected ${windowWord} among ISAs shown here. Ties share #1.`;
}

type MetricKey = "calls_made" | "emails_sent" | "sms_sent";

function readCollapsed(): boolean {
  try {
    return sessionStorage.getItem(COLLAPSE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(v: boolean): void {
  try {
    sessionStorage.setItem(COLLAPSE_STORAGE_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Competition ranking (1 = best); ties share rank. */
function competitionRanks(rows: CommunicationVolumeRow[], key: MetricKey): Map<number, number> {
  const sorted = [...rows].sort((a, b) => b[key] - a[key]);
  const map = new Map<number, number>();
  let rank = 1;
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    if (i > 0 && r[key] < sorted[i - 1]![key]) rank = i + 1;
    map.set(r.isa_user_id, rank);
  }
  return map;
}

function totalRankMap(rows: CommunicationVolumeRow[]): Map<number, number> {
  const enriched = rows.map((r) => ({
    id: r.isa_user_id,
    tot: r.calls_made + r.emails_sent + r.sms_sent,
  }));
  const sorted = [...enriched].sort((a, b) => b.tot - a.tot);
  const map = new Map<number, number>();
  let rank = 1;
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    if (i > 0 && r.tot < sorted[i - 1]!.tot) rank = i + 1;
    map.set(r.id, rank);
  }
  return map;
}

function metricTier(
  rank: number,
  n: number,
): "leader" | "mid" | "low" {
  if (n <= 1) return "mid";
  if (rank === 1) return "leader";
  if (rank === n) return "low";
  return "mid";
}

const RadialGauge = memo(function RadialGauge({
  label,
  value,
  max,
  tier,
  showStar,
  starTitle,
}: {
  label: string;
  value: number;
  max: number;
  tier: "leader" | "mid" | "low";
  showStar: boolean;
  starTitle?: string;
}) {
  const overCap = max > 0 && value > max;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  const r = 15;
  const c = 2 * Math.PI * r;
  const dash = pct * c;
  const stroke =
    tier === "leader"
      ? "stroke-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.35)]"
      : tier === "low"
        ? "stroke-orange-500"
        : "stroke-sky-400";

  return (
    <div className="flex flex-col items-center gap-0.5">
      <div className="relative flex h-11 w-11 items-center justify-center">
        {showStar && (
          <span
            className="absolute -right-0.5 -top-0.5 text-[11px] text-amber-300 drop-shadow"
            title={starTitle ?? "Rank #1 on this channel among ISAs shown here."}
          >
            ★
          </span>
        )}
        <svg width="44" height="44" viewBox="0 0 40 40" className="shrink-0">
          <circle
            cx="20"
            cy="20"
            r={r}
            fill="none"
            strokeWidth="3"
            className="stroke-slate-800 text-slate-800"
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
            className={stroke}
          />
        </svg>
      </div>
      <span className="text-[9px] uppercase tracking-wide text-slate-500">{label}</span>
      <span className="text-sm font-semibold tabular-nums text-slate-100 transition-all duration-300">
        {value.toLocaleString()}
        {overCap ? (
          <span className="mt-0.5 block text-center text-[9px] font-normal normal-case text-amber-400/95">
            Above cap {max.toLocaleString()}
          </span>
        ) : null}
      </span>
    </div>
  );
});

const IsaCommCard = memo(function IsaCommCard({
  row,
  gaugeMax,
  callsR,
  emailsR,
  smsR,
  overallR,
  n,
  teamLeaderId,
  compact,
  volumePeriod,
}: {
  row: CommunicationVolumeRow;
  gaugeMax: { calls: number; emails: number; sms: number };
  callsR: Map<number, number>;
  emailsR: Map<number, number>;
  smsR: Map<number, number>;
  overallR: Map<number, number>;
  n: number;
  teamLeaderId: number | null;
  compact: boolean;
  volumePeriod: CommunicationVolumePeriod;
}) {
  const cr = callsR.get(row.isa_user_id) ?? n;
  const er = emailsR.get(row.isa_user_id) ?? n;
  const sr = smsR.get(row.isa_user_id) ?? n;
  const or = overallR.get(row.isa_user_id) ?? n;

  const ct = metricTier(cr, n);
  const et = metricTier(er, n);
  const st = metricTier(sr, n);
  const ot = metricTier(or, n);

  const isTeamLeader = teamLeaderId === row.isa_user_id && n > 1;

  const cardRing =
    ot === "leader"
      ? "ring-1 ring-emerald-500/45 shadow-lg shadow-emerald-950/30 bg-slate-900/75"
      : ot === "low"
        ? "ring-1 ring-orange-600/35 bg-slate-900/55"
        : "border border-slate-800 bg-slate-900/60";

  const lift = isTeamLeader ? "shadow-xl shadow-emerald-950/40 scale-[1.02]" : "shadow-sm";

  return (
    <div
      className={`rounded-xl p-3 backdrop-blur transition-transform duration-300 ${cardRing} ${lift} ${
        compact ? "" : "p-4"
      }`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-100">
            {row.isa_name ?? `ISA ${row.isa_user_id}`}
          </p>
          <p className="text-[10px] text-slate-500">
            Overall #{or} of {n}
            {isTeamLeader ? (
              <span className="ml-1.5 text-emerald-400/90">· Team lead</span>
            ) : null}
          </p>
        </div>
      </div>
      <div
        className={`flex justify-around gap-2 ${compact ? "pt-1" : "pt-2"}`}
      >
        <RadialGauge
          label="Calls"
          value={row.calls_made}
          max={gaugeMax.calls}
          tier={ct}
          showStar={cr === 1 && n > 1}
          starTitle={channelStarTitle(volumePeriod, "calls")}
        />
        <RadialGauge
          label="Emails"
          value={row.emails_sent}
          max={gaugeMax.emails}
          tier={et}
          showStar={er === 1 && n > 1}
          starTitle={channelStarTitle(volumePeriod, "emails")}
        />
        <RadialGauge
          label="SMS"
          value={row.sms_sent}
          max={gaugeMax.sms}
          tier={st}
          showStar={sr === 1 && n > 1}
          starTitle={channelStarTitle(volumePeriod, "sms")}
        />
      </div>
    </div>
  );
});

export function IsaCommunicationVolume({
  toIso,
  isaIds,
}: {
  toIso: string;
  isaIds: number[];
}) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [period, setPeriod] = useState<CommunicationVolumePeriod>("day");
  const [data, setData] = useState<CommunicationVolumeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const fetchIsaIds = isaIds.length > 0 ? isaIds : undefined;
      const res = await api.communicationVolume({
        to: toIso,
        period,
        isaIds: fetchIsaIds,
      });
      setData(res);
      setLastOkAt(Date.now());
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [toIso, period, isaIds]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const clockIv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clockIv);
  }, []);

  useEffect(() => {
    const visibleMs = 45_000;
    const hiddenMs = 300_000;

    const clearPoll = () => {
      if (pollRef.current != null) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };

    const arm = () => {
      clearPoll();
      const ms = document.visibilityState === "hidden" ? hiddenMs : visibleMs;
      pollRef.current = setInterval(() => void load(), ms);
    };

    const onVis = () => {
      arm();
      void load();
    };

    arm();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      clearPoll();
    };
  }, [load]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    writeCollapsed(next);
  };

  const rows = data?.rows ?? [];
  const n = rows.length;
  const callsR = competitionRanks(rows, "calls_made");
  const emailsR = competitionRanks(rows, "emails_sent");
  const smsR = competitionRanks(rows, "sms_sent");
  const overallR = totalRankMap(rows);

  let teamLeaderId: number | null = null;
  if (rows.length > 0) {
    const sorted = [...rows].sort(
      (a, b) =>
        b.calls_made +
        b.emails_sent +
        b.sms_sent -
        (a.calls_made + a.emails_sent + a.sms_sent),
    );
    teamLeaderId = sorted[0]!.isa_user_id;
  }

  const totals =
    data != null
      ? rows.reduce(
          (acc, r) => {
            acc.calls += r.calls_made;
            acc.emails += r.emails_sent;
            acc.sms += r.sms_sent;
            return acc;
          },
          { calls: 0, emails: 0, sms: 0 },
        )
      : { calls: 0, emails: 0, sms: 0 };

  const singleId = isaIds.length === 1 ? isaIds[0]! : null;
  const featuredRow = singleId != null ? rows.find((r) => r.isa_user_id === singleId) : null;

  const secsAgo =
    lastOkAt != null ? Math.max(0, Math.floor((now - lastOkAt) / 1000)) : null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleCollapsed}
            className="flex items-center gap-2 text-left text-sm font-medium text-slate-300 hover:text-slate-100"
            aria-expanded={!collapsed}
          >
            <span className="text-slate-500 transition-transform duration-200">
              {collapsed ? "▸" : "▾"}
            </span>
            ISA Communication Volume
          </button>
          <PlainInfoTooltip
            label="About communication volume stars"
            body={COMM_VOLUME_STAR_INFO_BODY}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <span className="flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/50 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            {secsAgo != null ? `Last updated: ${secsAgo}s ago` : loading ? "Loading…" : "—"}
          </span>
          {!collapsed && (
            <label className="flex items-center gap-2 text-slate-400">
              <span className="text-slate-500">Period</span>
              <select
                value={period}
                onChange={(e) =>
                  setPeriod(e.target.value === "week" ? "week" : "day")
                }
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
              >
                <option value="day">Day</option>
                <option value="week">Week</option>
              </select>
            </label>
          )}
        </div>
      </div>

      {collapsed && (
        <div className="space-y-2">
          {error && (
            <div className="rounded-lg border border-rose-800/60 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}
          {!error && data && (
            <p className="text-xs leading-snug text-slate-400">
              <span className="font-medium text-slate-300">
                {period === "week" ? "Week" : "Day"} totals
              </span>
              <span className="tabular-nums text-slate-200">
                {" "}
                · Calls {totals.calls.toLocaleString()} · Emails {totals.emails.toLocaleString()} · SMS{" "}
                {totals.sms.toLocaleString()}
              </span>
              <span className="text-slate-500"> · Click to expand for per-ISA gauges.</span>
            </p>
          )}
          {!error && !data && loading && (
            <p className="text-xs text-slate-500">Loading communication stats…</p>
          )}
          {(!data || error) && (
            <p className="text-[11px] text-slate-600">
              Click the header to show per-ISA radial gauges.
            </p>
          )}
        </div>
      )}

      {!collapsed && (
        <>
          <p className="text-[11px] leading-snug text-slate-500">
            Based on the <strong className="font-medium text-slate-400">end date</strong> of the
            range above (not the full range span).{" "}
            {period === "week"
              ? "Week = 7 local calendar days ending on that date."
              : "Day = single local calendar day containing that date."}
          </p>

          {error && (
            <div className="rounded-lg border border-rose-800/60 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {data && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 backdrop-blur">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Team totals</p>
              <div className="mt-2 grid grid-cols-3 gap-3 text-center sm:flex sm:justify-around">
                <div>
                  <p className="text-[10px] text-slate-500">Calls</p>
                  <p className="tabular-nums text-lg font-semibold text-slate-100">
                    {totals.calls.toLocaleString()}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500">Emails</p>
                  <p className="tabular-nums text-lg font-semibold text-slate-100">
                    {totals.emails.toLocaleString()}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500">SMS</p>
                  <p className="tabular-nums text-lg font-semibold text-slate-100">
                    {totals.sms.toLocaleString()}
                  </p>
                </div>
              </div>
            </div>
          )}

          {loading && !data ? (
            <p className="text-xs text-slate-500">Loading communication stats…</p>
          ) : null}

          {data && singleId != null && !featuredRow && (
            <p className="text-xs text-amber-200/85">
              Selected ISA is not on the active roster — open Manage ISAs or pick another chip.
            </p>
          )}

          {data && featuredRow != null && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-400">Featured ISA</p>
              <div className="rounded-xl border border-sky-800/40 bg-slate-900/65 p-4 shadow-md backdrop-blur">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold text-slate-100">
                      {featuredRow.isa_name ?? `ISA ${featuredRow.isa_user_id}`}
                    </p>
                    <p className="text-xs text-slate-500">
                      Rank #{overallR.get(featuredRow.isa_user_id) ?? n} of {n} by combined volume
                    </p>
                  </div>
                  <span className="rounded-full border border-slate-600 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300">
                    #
                    {overallR.get(featuredRow.isa_user_id) ?? n}{" "}
                    <span className="text-slate-500">/ {n}</span>
                  </span>
                </div>
                <div className="flex flex-wrap justify-around gap-6">
                  <RadialGauge
                    label="Calls made"
                    value={featuredRow.calls_made}
                    max={data.gauge_max.calls}
                    tier={metricTier(callsR.get(featuredRow.isa_user_id) ?? n, n)}
                    showStar={(callsR.get(featuredRow.isa_user_id) ?? n) === 1 && n > 1}
                    starTitle={channelStarTitle(period, "calls")}
                  />
                  <RadialGauge
                    label="Emails sent"
                    value={featuredRow.emails_sent}
                    max={data.gauge_max.emails}
                    tier={metricTier(emailsR.get(featuredRow.isa_user_id) ?? n, n)}
                    showStar={(emailsR.get(featuredRow.isa_user_id) ?? n) === 1 && n > 1}
                    starTitle={channelStarTitle(period, "emails")}
                  />
                  <RadialGauge
                    label="SMS sent"
                    value={featuredRow.sms_sent}
                    max={data.gauge_max.sms}
                    tier={metricTier(smsR.get(featuredRow.isa_user_id) ?? n, n)}
                    showStar={(smsR.get(featuredRow.isa_user_id) ?? n) === 1 && n > 1}
                    starTitle={channelStarTitle(period, "sms")}
                  />
                </div>
              </div>
            </div>
          )}

          {data && (featuredRow == null || isaIds.length !== 1) && n > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {rows.map((row) => (
                <IsaCommCard
                  key={row.isa_user_id}
                  row={row}
                  gaugeMax={data.gauge_max}
                  callsR={callsR}
                  emailsR={emailsR}
                  smsR={smsR}
                  overallR={overallR}
                  n={n}
                  teamLeaderId={teamLeaderId}
                  compact
                  volumePeriod={period}
                />
              ))}
            </div>
          )}

          {data && n === 0 && (
            <p className="text-xs text-slate-500">
              No active ISAs match this selection — open Manage ISAs or widen chips.
            </p>
          )}
        </>
      )}
    </section>
  );
}
