import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type {
  AgentReceiveLeaderboardRow,
  IsaRow,
  KpiSummary,
  PaceResponse,
  TransferEventDetail,
  TransferQaStatus,
} from "@fub-isa/shared/types";
import { AgentReceiveLeaderboard } from "../components/AgentReceiveLeaderboard.js";
import { useAuth } from "../components/AuthGate.js";
import { api } from "../lib/api.js";
import { KpiStrip } from "../components/KpiStrip.js";
import { Leaderboard } from "../components/Leaderboard.js";
import { LiveFeed } from "../components/LiveFeed.js";
import { ManageIsasModal } from "../components/ManageIsasModal.js";
import { ReconcileButton } from "../components/ReconcileButton.js";
import { TransferTable } from "../components/TransferTable.js";
import { RangeControls, defaultRange, type RangeState } from "../components/RangeControls.js";
import { HourlyHeatmap } from "../components/HourlyHeatmap.js";
import { QualityFunnel } from "../components/QualityFunnel.js";
import { SettingsModal } from "../components/SettingsModal.js";
import { ValidationPanel } from "../components/ValidationPanel.js";

const TransferPaceChart = lazy(() =>
  import("../components/TransferPaceChart.js").then((m) => ({
    default: m.TransferPaceChart,
  })),
);

const ChartFallback = (
  <div className="h-80 rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
);

export function Dashboard() {
  const [range, setRange] = useState<RangeState>(() => defaultRange());
  const [isas, setIsas] = useState<IsaRow[]>([]);
  const [summary, setSummary] = useState<KpiSummary | null>(null);
  const [pace, setPace] = useState<PaceResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<
    Awaited<ReturnType<typeof api.leaderboard>>["rows"]
  >([]);
  const [agentLeaderboard, setAgentLeaderboard] = useState<AgentReceiveLeaderboardRow[]>([]);
  const [details, setDetails] = useState<TransferEventDetail[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const auth = useAuth();

  const loadActiveIsas = useCallback(() => {
    let cancelled = false;
    api
      .isas()
      .then((r) => {
        if (!cancelled) setIsas(r.rows);
      })
      .catch((err) => !cancelled && setError((err as Error).message));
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
    Promise.all([
      api.summary(range.fromIso, range.toIso),
      api.pace({
        from: range.fromIso,
        to: range.toIso,
        granularity: range.granularity,
        isaIds: range.isaIds,
      }),
      api.leaderboard(range.fromIso, range.toIso, {
        isaIds: range.isaIds,
        granularity: range.granularity,
      }),
      api.transferEvents({
        from: range.fromIso,
        to: range.toIso,
        isaIds: range.isaIds,
      }),
    ])
      .then(([s, p, lb, det]) => {
        if (cancelled) return;
        setSummary(s);
        setPace(p);
        setLeaderboard(lb.rows);
        setAgentLeaderboard(lb.agent_rows);
        setDetails(det.rows);
      })
      .catch((err) => !cancelled && setError((err as Error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [range.fromIso, range.toIso, range.granularity, isaIdsKey]);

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
      } catch (err) {
        setDetails(previous);
        setError((err as Error).message);
      }
    },
    [details],
  );

  const rangeLabel = useMemo(() => {
    return `${new Date(range.fromIso).toLocaleString()} → ${new Date(range.toIso).toLocaleString()}`;
  }, [range.fromIso, range.toIso]);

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

      <KpiStrip summary={summary} loading={loading} />

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <SectionTitle
            subtitle={`${summary?.successful ?? 0} successful transfers in range — ${
              range.granularity === "hour" ? "Hourly" : "Daily"
            } pace, normalized to transfers per day`}
          >
            ISA Live Transfer Pace
          </SectionTitle>
          <Suspense fallback={ChartFallback}>
            <TransferPaceChart data={pace} loading={loading && !pace} />
          </Suspense>
          <SectionTitle>ISA leaderboard (selected ISAs)</SectionTitle>
          <Leaderboard rows={leaderboard} />
          <SectionTitle>Receiving agents leaderboard</SectionTitle>
          <AgentReceiveLeaderboard
            rows={agentLeaderboard}
            fromIso={range.fromIso}
            toIso={range.toIso}
          />
        </div>
        <div className="space-y-4">
          <LiveFeed />
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle subtitle="Hour-of-day in America/Denver. Triangles in each cell show OLS trend across calendar days in the range.">
          Hourly heatmap
        </SectionTitle>
        <HourlyHeatmap
          fromIso={range.fromIso}
          toIso={range.toIso}
          isaIds={range.isaIds}
        />
      </section>

      <section className="space-y-3">
        <SectionTitle subtitle="Verified stages compute counts from D1; pending stages show 'Pending FUB ingestion' until the corresponding signal lands.">
          Transfer quality funnel
        </SectionTitle>
        <QualityFunnel fromIso={range.fromIso} toIso={range.toIso} />
      </section>

      <section className="space-y-3">
        <SectionTitle>Transfer detail</SectionTitle>
        <TransferTable rows={details} onQaStatusChange={handleQaStatusChange} />
      </section>

      <ValidationPanel fromIso={range.fromIso} toIso={range.toIso} />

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
    </div>
  );
}

function SectionTitle({
  children,
  subtitle,
}: {
  children: React.ReactNode;
  subtitle?: string;
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold">{children}</h2>
      {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
    </div>
  );
}
