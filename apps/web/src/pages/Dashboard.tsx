import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { NavLink } from "react-router-dom";
import { computeKpiPatternAlerts } from "@fub-isa/shared";
import type {
  AgentReceiveLeaderboardRow,
  IsaRow,
  KpiSummary,
  PaceChartMetric,
  PaceResponse,
  QaSummaryResponse,
  ReceivingAgentLeaderboardDiagnostics,
  TransferEventDetail,
  TransferQaStatus,
  TransferReconciliation,
} from "@fub-isa/shared/types";
import { AgentReceiveLeaderboard } from "../components/AgentReceiveLeaderboard.js";
import { useAuth } from "../components/AuthGate.js";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { KpiPatternAlerts } from "../components/KpiPatternAlerts.js";
import { KpiStrip } from "../components/KpiStrip.js";
import { IsaCommunicationVolume } from "../components/IsaCommunicationVolume.js";
import { IsaPipelineSnapshot } from "../components/IsaPipelineSnapshot.js";
import { Leaderboard } from "../components/Leaderboard.js";
import { LiveFeed } from "../components/LiveFeed.js";
import { ManageIsasModal } from "../components/ManageIsasModal.js";
import { BackfillTransferEventsButton } from "../components/BackfillTransferEventsButton.js";
import { ReconcileButton } from "../components/ReconcileButton.js";
import { TransferTable } from "../components/TransferTable.js";
import { RangeControls, defaultRange, type RangeState } from "../components/RangeControls.js";
import { HourlyHeatmap } from "../components/HourlyHeatmap.js";
import { TransferHandoffFunnel } from "../components/TransferHandoffFunnel.js";
import { SettingsModal } from "../components/SettingsModal.js";
import { QaSummaryPanel } from "../components/QaSummaryPanel.js";
import { ValidationPanel } from "../components/ValidationPanel.js";
import { downloadKpiDefinitionsFile } from "../lib/kpiDefinitionsExport.js";
import { inputValueToIso, localToInputValue } from "../lib/dates.js";
import {
  initialPaceViewPresetFromStorage,
  initialPaceWindowFromStorage,
  maxWeeksForPreset,
  PACE_VIEW_PRESET_LABELS,
  paceWindowFromPreset,
  rangeSpanWeeks,
  storePaceViewPreset,
  type PaceViewPresetId,
  type PaceWindow,
} from "../lib/paceViewPresets.js";

const TransferPaceChart = lazy(() =>
  import("../components/TransferPaceChart.js").then((m) => ({
    default: m.TransferPaceChart,
  })),
);

const ChartFallback = (
  <div className="h-80 rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
);

/** ~30h window → treat as “single calendar day” for empty-state hints (DST-safe slack). */
const SHORT_RANGE_MS = 30 * 60 * 60 * 1000;

function rangeSpanMs(fromIso: string, toIso: string): number {
  return Math.abs(new Date(toIso).getTime() - new Date(fromIso).getTime());
}

/** Sum of per-tag first-application counts shown on the KPI strip (excludes meta fields). */
function kpiTagHitsTotal(summary: KpiSummary): number {
  return (
    summary.successful +
    summary.attempted_unavailable +
    summary.unsuccessful +
    summary.working +
    summary.recycled +
    summary.viewed +
    summary.handoff
  );
}

export function Dashboard() {
  const [range, setRange] = useState<RangeState>(() => defaultRange());
  const [paceWindow, setPaceWindow] = useState<PaceWindow>(() => initialPaceWindowFromStorage());
  const [paceMetric, setPaceMetric] = useState<PaceChartMetric>("successful");
  const [paceViewPresetId, setPaceViewPresetId] = useState<PaceViewPresetId>(() =>
    initialPaceViewPresetFromStorage(),
  );
  const [isas, setIsas] = useState<IsaRow[]>([]);
  const [summary, setSummary] = useState<KpiSummary | null>(null);
  const [pace, setPace] = useState<PaceResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<
    Awaited<ReturnType<typeof api.leaderboard>>["rows"]
  >([]);
  const [agentLeaderboard, setAgentLeaderboard] = useState<AgentReceiveLeaderboardRow[]>([]);
  const [agentLeaderboardDiag, setAgentLeaderboardDiag] =
    useState<ReceivingAgentLeaderboardDiagnostics | null>(null);
  const [details, setDetails] = useState<TransferEventDetail[]>([]);
  const [qaSummary, setQaSummary] = useState<QaSummaryResponse | null>(null);
  const [reconciliation, setReconciliation] = useState<TransferReconciliation | null>(
    null,
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [paceLoading, setPaceLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);
  const [exportFromIso, setExportFromIso] = useState<string>(range.fromIso);
  const [exportToIso, setExportToIso] = useState<string>(range.toIso);
  const auth = useAuth();

  const loadActiveIsas = useCallback(() => {
    let cancelled = false;
    api
      .isas()
      .then((r) => {
        if (!cancelled) setIsas(r.rows);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return loadActiveIsas();
  }, [loadActiveIsas]);

  const isaIdsKey = range.isaIds.join(",");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReconciliation(null);

    const endpointKeys = [
      "summary",
      "leaderboard",
      "transferEvents",
      "qaSummary",
      "reconciliation",
    ] as const;

    const promises = [
      api.summary(range.fromIso, range.toIso, { isaIds: range.isaIds }),
      api.leaderboard(range.fromIso, range.toIso, {
        isaIds: range.isaIds,
        granularity: range.granularity,
      }),
      api.transferEvents({
        from: range.fromIso,
        to: range.toIso,
        isaIds: range.isaIds,
      }),
      api.qaSummary(range.fromIso, range.toIso, { isaIds: range.isaIds }),
      api.reconciliation(range.fromIso, range.toIso, { isaIds: range.isaIds }),
    ];

    void Promise.allSettled(promises).then((settled) => {
      if (cancelled) return;

      const failures = settled
        .map((r, i) =>
          r.status === "rejected"
            ? `${endpointKeys[i]!}: ${getErrorMessage(r.reason)}`
            : null,
        )
        .filter((x): x is string => x != null);

      if (failures.length > 0) {
        setError(failures.join("; "));
        setLoading(false);
        return;
      }

      const [s, lb, det, qa, recon] = settled.map(
        (r) => (r as PromiseFulfilledResult<unknown>).value,
      ) as [
        KpiSummary,
        Awaited<ReturnType<typeof api.leaderboard>>,
        Awaited<ReturnType<typeof api.transferEvents>>,
        QaSummaryResponse,
        TransferReconciliation,
      ];

      setSummary(s);
      setLeaderboard(lb.rows);
      setAgentLeaderboard(lb.agent_rows);
      setAgentLeaderboardDiag(lb.agent_leaderboard_diagnostics ?? null);
      setDetails(det.rows);
      setQaSummary(qa);
      setReconciliation(recon);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [range.fromIso, range.toIso, range.granularity, isaIdsKey]);

  const paceWindowKey = `${paceWindow.fromIso}|${paceWindow.toIso}|${paceWindow.granularity}`;

  useEffect(() => {
    let cancelled = false;
    setPaceLoading(true);

    void api
      .pace({
        from: paceWindow.fromIso,
        to: paceWindow.toIso,
        granularity: paceWindow.granularity,
        isaIds: range.isaIds,
        metric: paceMetric,
      })
      .then((p) => {
        if (cancelled) return;
        setPace(p);
        setPaceLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError((prev) =>
          prev ? `${prev}; pace: ${getErrorMessage(err)}` : `pace: ${getErrorMessage(err)}`,
        );
        setPace(null);
        setPaceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [paceWindowKey, paceMetric, isaIdsKey]);

  const trimPaceRangeToMaxWeeks = useCallback(() => {
    const maxWeeks = maxWeeksForPreset(paceViewPresetId);
    setPaceWindow((w) => {
      const to = new Date(w.toIso);
      const from = new Date(to);
      from.setDate(from.getDate() - maxWeeks * 7 + 1);
      from.setHours(0, 0, 0, 0);
      return { ...w, fromIso: from.toISOString(), toIso: w.toIso };
    });
  }, [paceViewPresetId]);

  const paceWindowWeeks = useMemo(
    () => rangeSpanWeeks(paceWindow.fromIso, paceWindow.toIso),
    [paceWindow.fromIso, paceWindow.toIso],
  );

  const paceRangeExceedsPresetMax = useMemo(
    () => paceWindowWeeks > maxWeeksForPreset(paceViewPresetId) + 0.5,
    [paceWindowWeeks, paceViewPresetId],
  );

  const paceSectionSubtitle = useMemo(() => {
    const g = paceWindow.granularity === "hour" ? "Hourly" : "Daily";
    const windowLabel = `${new Date(paceWindow.fromIso).toLocaleString()} → ${new Date(paceWindow.toIso).toLocaleString()}`;
    if (paceMetric === "handoff") {
      return `${g} buckets from handoff (ISA-HANDOFF) first-occurrence log — ${windowLabel}. ISA leaderboard below uses the KPI date range${range.isaIds.length ? " (selected ISAs)" : ""} and successful-transfer semantics.`;
    }
    return `${g} pace for this chart window only — ${windowLabel}. KPI tiles above use the range in the header.`;
  }, [paceMetric, paceWindow, range.isaIds.length]);

  const paceChartTitle =
    paceMetric === "handoff" ? "ISA Live Handoff Volume Pace" : "ISA Live Transfer Volume Pace";

  const refreshTransferQaSlice = useCallback(async () => {
    try {
      const [det, qa, recon] = await Promise.all([
        api.transferEvents({
          from: range.fromIso,
          to: range.toIso,
          isaIds: range.isaIds,
        }),
        api.qaSummary(range.fromIso, range.toIso, { isaIds: range.isaIds }),
        api.reconciliation(range.fromIso, range.toIso, { isaIds: range.isaIds }),
      ]);
      setDetails(det.rows);
      setQaSummary(qa);
      setReconciliation(recon);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, [range.fromIso, range.toIso, range.isaIds]);

  const handleQaStatusChange = useCallback(
    async (transferId: number, qaStatus: TransferQaStatus) => {
      const previous = details;
      setDetails((rows) =>
        rows.map((row) =>
          row.id === transferId
            ? {
                ...row,
                qa_status: qaStatus,
                qa_status_at: new Date().toISOString(),
              }
            : row,
        ),
      );
      try {
        const updated = await api.updateTransferQaStatus(transferId, qaStatus);
        setDetails((rows) =>
          rows.map((row) =>
            row.id === transferId
              ? {
                  ...row,
                  qa_status: updated.qa_status,
                  qa_status_at: updated.qa_status_at,
                }
              : row,
          ),
        );
        try {
          const qa = await api.qaSummary(range.fromIso, range.toIso, {
            isaIds: range.isaIds,
          });
          setQaSummary(qa);
        } catch {
          // non-fatal; table row already updated
        }
      } catch (err) {
        setDetails(previous);
        setError(getErrorMessage(err));
      }
    },
    [details, range.fromIso, range.toIso, range.isaIds],
  );

  const rangeLabel = useMemo(() => {
    return `${new Date(range.fromIso).toLocaleString()} → ${new Date(range.toIso).toLocaleString()}`;
  }, [range.fromIso, range.toIso]);

  const kpiPatternAlerts = useMemo(
    () => computeKpiPatternAlerts(summary, reconciliation),
    [summary, reconciliation],
  );

  const handleExportKpiDefinitions = useCallback(() => {
    downloadKpiDefinitionsFile(rangeLabel);
  }, [rangeLabel]);
  const exportFromInput = useMemo(
    () => localToInputValue(new Date(exportFromIso)),
    [exportFromIso],
  );
  const exportToInput = useMemo(() => localToInputValue(new Date(exportToIso)), [exportToIso]);

  const openExportModal = useCallback(() => {
    setExportFromIso(range.fromIso);
    setExportToIso(range.toIso);
    setExportOpen(true);
  }, [range.fromIso, range.toIso]);

  const handleExportCsv = useCallback(async () => {
    setError(null);
    if (new Date(exportFromIso) > new Date(exportToIso)) {
      setError("Export `from` must be earlier than `to`.");
      return;
    }
    setExportingCsv(true);
    try {
      await api.downloadTransferEventsCsv({
        from: exportFromIso,
        to: exportToIso,
        isaIds: range.isaIds,
      });
      setExportOpen(false);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setExportingCsv(false);
    }
  }, [exportFromIso, exportToIso, range.isaIds]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            ISA Live Transfer Dashboard
          </h1>
          <p className="text-sm text-slate-400">
            Follow Up Boss · {rangeLabel}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <ReconcileButton />
          <button
            onClick={() => setManageOpen(true)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Manage ISAs
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Settings
          </button>
          {auth && auth.email !== "auth-disabled" && auth.email !== "dev@local" && (
            <button
              onClick={() => {
                void auth.signOut();
              }}
              title={`Signed in as ${auth.email}`}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      <RangeControls value={range} onChange={setRange} isas={isas} />

      {!loading && summary && !error && kpiTagHitsTotal(summary) === 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-800/50 bg-amber-950/35 px-3 py-2 text-xs leading-snug text-amber-100/90"
        >
          <p className="font-medium text-amber-200">No KPI counts in this date range</p>
          <ul className="mt-1.5 list-inside list-disc space-y-1 text-amber-100/85">
            <li>
              Tiles and charts use <strong>first-time</strong> ISA tag applications from{" "}
              <code className="rounded bg-amber-950/80 px-1">tag_event_log</code>.{" "}
              <strong>Recent tag state changes</strong> reads{" "}
              <code className="rounded bg-amber-950/80 px-1">tag_events</code> (current FUB state),
              so it can move on quiet days when nothing new qualifies as a first occurrence here.
            </li>
            {rangeSpanMs(range.fromIso, range.toIso) <= SHORT_RANGE_MS && (
              <li>
                This range is about one day or less — try preset <strong>7 days</strong> or{" "}
                <strong>30 days</strong>.
              </li>
            )}
            {range.isaIds.length > 0 && (
              <li>
                ISA chips restrict totals to the selection — use <strong>All ISAs</strong> to match
                team-wide numbers.
              </li>
            )}
            <li>
              KPI rows join the ISA roster synced from FUB — anyone not listed under{" "}
              <strong>Manage ISAs</strong> is excluded until synced.
            </li>
            <li>
              <strong>Local dev:</strong> if this DB has few <code className="rounded bg-amber-950/80 px-1">tag_event_log</code> rows,
              run migrations and ingest webhooks or backfills; KPIs won&apos;t match production until the log is populated.
            </li>
          </ul>
        </div>
      )}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-slate-300">ISA KPIs</h2>
          <button
            type="button"
            onClick={handleExportKpiDefinitions}
            className="text-xs font-medium text-sky-400/90 underline-offset-2 hover:text-sky-300 hover:underline"
          >
            Export definitions
          </button>
        </div>
        <p className="text-[11px] text-slate-500">
          Manager reference: hover or focus the info icons. On touch devices, tap an icon to open;
          tap outside or press Escape to close.
        </p>
        <KpiStrip summary={summary} loading={loading} fromIso={range.fromIso} />
        <KpiPatternAlerts alerts={kpiPatternAlerts} />
      </section>

      <IsaCommunicationVolume toIso={range.toIso} isaIds={range.isaIds} />

      <IsaPipelineSnapshot isaIds={range.isaIds} />

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <SectionTitle subtitle={paceSectionSubtitle}>{paceChartTitle}</SectionTitle>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 text-slate-400">
              <span className="text-slate-500">Metric</span>
              <select
                value={paceMetric}
                onChange={(e) => setPaceMetric(e.target.value as PaceChartMetric)}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
              >
                <option value="successful">Transfer Successful</option>
                <option value="handoff">Handoff</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-slate-400">
              <span className="text-slate-500">View preset</span>
              <select
                value={paceViewPresetId}
                onChange={(e) => {
                  const id = e.target.value as PaceViewPresetId;
                  setPaceViewPresetId(id);
                  storePaceViewPreset(id);
                  setPaceWindow(paceWindowFromPreset(id));
                }}
                className="max-w-[220px] rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
              >
                {(Object.keys(PACE_VIEW_PRESET_LABELS) as PaceViewPresetId[]).map((id) => (
                  <option key={id} value={id}>
                    {PACE_VIEW_PRESET_LABELS[id]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Suspense fallback={ChartFallback}>
            <TransferPaceChart
              data={pace}
              loading={paceLoading}
              responsibleEmail={auth?.email ?? null}
              viewPreset={paceViewPresetId}
              rangeExceedsMaxWeeks={paceRangeExceedsPresetMax}
              maxTrimWeeks={maxWeeksForPreset(paceViewPresetId)}
              onTrimRange={trimPaceRangeToMaxWeeks}
            />
          </Suspense>
        </div>
        <div className="space-y-4">
          <LiveFeed />
          <p className="text-center">
            <NavLink
              to="/live-activity"
              className="text-xs font-medium text-sky-400/90 underline-offset-2 hover:text-sky-300 hover:underline"
            >
              Open full-screen live view →
            </NavLink>
          </p>
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle
          subtitle={
            paceMetric === "handoff"
              ? "Counts and sparklines are Transfer Successful (unchanged). Pace chart metric toggle above does not alter this table."
              : undefined
          }
        >
          {range.isaIds.length === 0
            ? "ISA leaderboard (all active ISAs)"
            : "ISA leaderboard (selected ISAs)"}
        </SectionTitle>
        <Leaderboard rows={leaderboard} fromIso={range.fromIso} />
        <SectionTitle>Receiving agents leaderboard</SectionTitle>
        <AgentReceiveLeaderboard
          rows={agentLeaderboard}
          diagnostics={agentLeaderboardDiag}
          fromIso={range.fromIso}
          toIso={range.toIso}
          isaIds={range.isaIds}
          sharedReconciliation={reconciliation}
        />
      </section>

      <section className="space-y-3">
        <SectionTitle subtitle="Hours 8–20 America/Denver (working-day window). Triangles in each cell show OLS trend across calendar days in the range.">
          Hourly heatmap
        </SectionTitle>
        <HourlyHeatmap
          fromIso={range.fromIso}
          toIso={range.toIso}
          isaIds={range.isaIds}
        />
      </section>

      <section className="space-y-3">
        <SectionTitle subtitle="Combined live transfer and handoff cohort from D1; pending stages show ‘Pending FUB ingestion’ until the corresponding webhook or cron signal lands. Use warnings for map gaps.">
          Transfer &amp; handoff performance funnel
        </SectionTitle>
        <TransferHandoffFunnel fromIso={range.fromIso} toIso={range.toIso} isaIds={range.isaIds} />
      </section>

      <section className="space-y-3">
        <SectionTitle subtitle="Roll-up of QA labels on transfer_events in range (ISA roster join; respects ISA chips). Not the same cohort as the KPI successful tile — that tile uses tag_event_log first-occurrence.">
          QA summary
        </SectionTitle>
        <QaSummaryPanel data={qaSummary} loading={loading} />
      </section>

      <section className="space-y-3">
        <SectionTitle
          subtitle="Rows from transfer_events in range (mostly opened when FUB reported ISA_TRANSFER_SUCCESSFUL as a newly added tag). Fewer rows than the KPI when historical log rows never opened TE — reconciliation taggedWithoutTransferEvent counts the gap."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <BackfillTransferEventsButton
                fromIso={range.fromIso}
                toIso={range.toIso}
                isaIds={range.isaIds}
                onAfterApply={() => void refreshTransferQaSlice()}
              />
              <button
                onClick={openExportModal}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Export CSV
              </button>
            </div>
          }
        >
          Transfer detail
        </SectionTitle>
        <TransferTable rows={details} onQaStatusChange={handleQaStatusChange} />
      </section>

      <ValidationPanel fromIso={range.fromIso} toIso={range.toIso} isaIds={range.isaIds} />

      {error && (
        <div className="fixed bottom-4 right-4 rounded-lg border border-red-700 bg-red-950/80 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      <ManageIsasModal
        open={manageOpen}
        onClose={() => {
          setManageOpen(false);
          loadActiveIsas();
        }}
      />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {exportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !exportingCsv) {
              setExportOpen(false);
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
            <header className="border-b border-slate-800 p-4">
              <h2 className="text-lg font-semibold text-slate-100">Export transfer detail</h2>
              <p className="mt-1 text-xs text-slate-400">
                Choose the export date range. ISA filters follow the current selection (
                {range.isaIds.length === 0
                  ? "all ISAs"
                  : `${range.isaIds.length} selected ISA${range.isaIds.length === 1 ? "" : "s"}`}
                ).
              </p>
            </header>
            <section className="space-y-3 p-4">
              <label className="flex flex-col gap-1 text-xs uppercase tracking-wider text-slate-400">
                <span>From</span>
                <input
                  type="datetime-local"
                  value={exportFromInput}
                  onChange={(event) => setExportFromIso(inputValueToIso(event.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs uppercase tracking-wider text-slate-400">
                <span>To</span>
                <input
                  type="datetime-local"
                  value={exportToInput}
                  onChange={(event) => setExportToIso(inputValueToIso(event.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                />
              </label>
            </section>
            <footer className="flex items-center justify-end gap-2 border-t border-slate-800 p-4">
              <button
                onClick={() => setExportOpen(false)}
                disabled={exportingCsv}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleExportCsv()}
                disabled={exportingCsv}
                className="rounded-lg border border-emerald-700 bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {exportingCsv ? "Exporting..." : "Download CSV"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionTitle({
  children,
  subtitle,
  action,
}: {
  children: React.ReactNode;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">{children}</h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
