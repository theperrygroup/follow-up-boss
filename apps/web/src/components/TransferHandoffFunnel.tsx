/**
 * @file apps/web/src/components/TransferHandoffFunnel.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useMemo, useState } from "react";
import type {
  FunnelByIsaSegment,
  FunnelCohortPerson,
  FunnelEntryKind,
  FunnelStage,
  FunnelWarning,
  TransferHandoffFunnelResponse,
} from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { colorForIsa } from "./paceChartColors.js";

interface Props {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

/**
 * Transfer & handoff performance funnel.
 *
 * Replaces the legacy `QualityFunnel`. Renders a vertical SVG funnel
 * silhouette where each stage row is a centered bar whose **width** reflects
 * the cohort fraction (`count / cohort_total`), with a **4px minimum** when
 * `count > 0` so tiny stages stay clickable. Tooltip states the exact share.
 * Each bar
 * is split into per-ISA color segments via `colorForIsa` so the manager
 * can read individual contributions at a glance, and (when `entryKind`
 * is `both`) each ISA segment is further sub-divided into a darker live
 * micro-band and a lighter handoff micro-band.
 *
 * Hover any bar for a per-stage tooltip; click to open the side panel
 * with the cohort persons that reached that stage. The warnings pill
 * (red badge in the header) opens a modal listing every anomaly the
 * Worker detected for this range.
 */
export function TransferHandoffFunnel({ fromIso, toIso, isaIds }: Props) {
  const [data, setData] = useState<TransferHandoffFunnelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [entryKind, setEntryKind] = useState<FunnelEntryKind>("both");
  const [warnings, setWarnings] = useState<FunnelWarning[]>([]);
  const [showWarnings, setShowWarnings] = useState(false);
  const [activeStage, setActiveStage] = useState<FunnelStage | null>(null);

  const isaIdsKey = isaIds.join(",");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api
      .transferHandoffFunnel({ from: fromIso, to: toIso, isaIds, entryKind })
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso, isaIdsKey, entryKind]);

  useEffect(() => {
    let cancelled = false;
    api
      .funnelWarnings({ from: fromIso, to: toIso, isaIds })
      .then((r) => {
        if (!cancelled) setWarnings(r.warnings);
      })
      .catch(() => {
        /* warnings are best-effort */
      });
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso, isaIdsKey]);

  const cohortTotal = data?.cohort_total ?? 0;

  if (loading && !data) {
    return <div className="h-72 animate-pulse rounded-xl bg-slate-900/60" />;
  }
  if (error) {
    return (
      <div className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-sm text-rose-300">
        Funnel error: {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No funnel data available.
      </div>
    );
  }

  return (
    <div
      className={`relative rounded-xl border border-slate-800 bg-slate-900/60 p-4 ${
        loading ? "pointer-events-none opacity-60" : ""
      }`}
    >
      {loading && (
        <div
          className="absolute right-2 top-2 z-10 rounded border border-slate-600 bg-slate-900/90 px-2 py-0.5 text-[10px] text-slate-300"
          aria-live="polite"
        >
          Updating…
        </div>
      )}

      <header className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-100">
            Transfer &amp; handoff performance funnel
          </h3>
          <p className="mt-0.5 text-xs leading-snug text-slate-400">
            Every live transfer and handoff in this range tracked from ISA
            entry to receiving-agent acceptance, qualifying call, appointment,
            contract, close, and commission.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-slate-200">
              Cohort:&nbsp;<strong>{cohortTotal.toLocaleString()}</strong>
              <span className="text-slate-500">
                ({data.cohort_total_live} live · {data.cohort_total_handoff} handoff)
              </span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-slate-200">
              Min call duration:&nbsp;
              <strong>{data.min_call_duration_seconds}s</strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-slate-200">
              Dedup:&nbsp;<strong>{data.entry_dedup_rule.replace("_", " ")}</strong>
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <EntryKindToggle value={entryKind} onChange={setEntryKind} />
          <button
            type="button"
            onClick={() => setShowWarnings(true)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
              warnings.length === 0
                ? "border-slate-700 bg-slate-800/60 text-slate-400"
                : "border-rose-700 bg-rose-950/50 text-rose-200 hover:bg-rose-900/60"
            }`}
            aria-label={`Open funnel warnings (${warnings.length})`}
          >
            <svg
              aria-hidden
              className="h-3.5 w-3.5 shrink-0 text-current"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
              />
            </svg>
            Warnings ({warnings.length})
          </button>
        </div>
      </header>

      <ol className="space-y-1.5" aria-label="Transfer & handoff funnel stages">
        {data.stages.map((stage) => (
          <FunnelRow
            key={stage.key}
            stage={stage}
            cohortTotal={cohortTotal}
            entryKind={entryKind}
            onClick={() => setActiveStage(stage)}
          />
        ))}
      </ol>

      <IsaLegend isas={data.isas} />

      {showWarnings && (
        <WarningsModal
          warnings={warnings}
          onClose={() => setShowWarnings(false)}
        />
      )}
      {activeStage && (
        <CohortDrillDownPanel
          stage={activeStage}
          fromIso={fromIso}
          toIso={toIso}
          isaIds={isaIds}
          entryKind={entryKind}
          onClose={() => setActiveStage(null)}
        />
      )}
    </div>
  );
}

function EntryKindToggle({
  value,
  onChange,
}: {
  value: FunnelEntryKind;
  onChange: (v: FunnelEntryKind) => void;
}) {
  const options: Array<{ id: FunnelEntryKind; label: string }> = [
    { id: "both", label: "Both" },
    { id: "live", label: "Live" },
    { id: "handoff", label: "Handoff" },
  ];
  return (
    <div className="inline-flex rounded-full border border-slate-700 bg-slate-800/60 p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`rounded-full px-2.5 py-1 transition ${
            value === o.id
              ? "bg-emerald-700/80 font-semibold text-emerald-50"
              : "text-slate-300 hover:text-slate-100"
          }`}
          aria-pressed={value === o.id}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface FunnelRowProps {
  stage: FunnelStage;
  cohortTotal: number;
  entryKind: FunnelEntryKind;
  onClick: () => void;
}

function FunnelRow({ stage, cohortTotal, entryKind, onClick }: FunnelRowProps) {
  const ratio = cohortTotal > 0 ? stage.count / cohortTotal : 0;
  const sharePct = ratio * 100;
  /** Cohort-accurate share in tooltip; bar uses CSS min width when nonzero. */
  const barWidthCss =
    stage.count === 0 ? "0%" : `min(100%, max(4px, ${sharePct}%))`;
  const fromPrev =
    stage.rate_from_previous != null
      ? `${(stage.rate_from_previous * 100).toFixed(1)}%`
      : "—";
  const fromTop =
    stage.rate_from_entry != null
      ? `${(stage.rate_from_entry * 100).toFixed(1)}%`
      : "—";

  const segments = stage.byIsa;

  const tooltipLines = [
    `${stage.ord}. ${stage.label}`,
    `Count: ${stage.count.toLocaleString()} (live ${stage.count_live} · handoff ${stage.count_handoff})`,
    cohortTotal > 0
      ? `Cohort share: ${sharePct.toFixed(2)}% (bar width ≥4px when count > 0 for visibility)`
      : "Cohort share: —",
    `From previous stage: ${fromPrev}`,
    `From entry: ${fromTop}`,
    `Source: ${stage.source}`,
    stage.hint,
  ].join("\n");

  return (
    <li className="grid grid-cols-[10rem_minmax(0,1fr)_8rem] items-center gap-3">
      <div className="truncate text-sm font-medium text-slate-100" title={stage.label}>
        <span className="mr-1 text-slate-500 tabular-nums">{stage.ord}.</span>
        {stage.label}
      </div>

      <button
        type="button"
        onClick={onClick}
        className="group relative h-7 w-full overflow-visible rounded bg-slate-800/60 px-0 hover:ring-2 hover:ring-emerald-500/50"
        title={tooltipLines}
        aria-label={`Open ${stage.label} cohort drill-down`}
      >
        {/* Centered bar to give a true funnel silhouette. */}
        <div
          className="relative mx-auto h-full overflow-hidden rounded transition-[width] duration-200 ease-out"
          style={{ width: barWidthCss }}
        >
          <SegmentedBar segments={segments} entryKind={entryKind} />
          {stage.count === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-[10px] italic text-slate-500">
              0
            </div>
          )}
        </div>
      </button>

      <div className="flex flex-col items-end gap-0 text-right">
        <span className="text-xs font-semibold text-slate-100 tabular-nums">
          {stage.count.toLocaleString()}
        </span>
        <span
          className="text-[10px] text-slate-400 tabular-nums"
          title="Conversion from previous stage"
        >
          {fromPrev}
          <span className="mx-1 text-slate-600">·</span>
          {fromTop}
        </span>
        <span
          className="text-[10px] text-slate-500"
          title="Live vs handoff sub-counts"
        >
          live {stage.count_live} · handoff {stage.count_handoff}
        </span>
      </div>
    </li>
  );
}

function SegmentedBar({
  segments,
  entryKind,
}: {
  segments: FunnelByIsaSegment[];
  entryKind: FunnelEntryKind;
}) {
  const total = segments.reduce((acc, s) => acc + s.count, 0);
  if (total === 0) {
    return <div className="h-full w-full bg-emerald-600/20" />;
  }
  return (
    <div className="flex h-full w-full">
      {segments.map((seg) => {
        const segPct = (seg.count / total) * 100;
        const color = colorForIsa(seg.isa_user_id || 0);
        if (entryKind !== "both") {
          return (
            <div
              key={`${seg.isa_user_id}-${seg.isa_name}`}
              className="h-full"
              style={{ width: `${segPct}%`, backgroundColor: color }}
              title={`${seg.isa_name ?? "Unknown"}: ${seg.count}`}
            />
          );
        }
        const liveRatio = seg.count > 0 ? seg.count_live / seg.count : 0;
        return (
          <div
            key={`${seg.isa_user_id}-${seg.isa_name}`}
            className="flex h-full"
            style={{ width: `${segPct}%` }}
            title={`${seg.isa_name ?? "Unknown"}: ${seg.count} (live ${seg.count_live} · handoff ${seg.count_handoff})`}
          >
            <div
              className="h-full"
              style={{
                width: `${liveRatio * 100}%`,
                backgroundColor: color,
              }}
            />
            <div
              className="h-full opacity-60"
              style={{
                width: `${(1 - liveRatio) * 100}%`,
                backgroundColor: color,
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

function IsaLegend({
  isas,
}: {
  isas: TransferHandoffFunnelResponse["isas"];
}) {
  if (isas.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
      {isas.map((i) => (
        <span key={`${i.isa_user_id}-${i.isa_name}`} className="inline-flex items-center gap-1">
          <span
            aria-hidden
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: colorForIsa(i.isa_user_id || 0) }}
          />
          <span className="text-slate-300">{i.isa_name ?? "Unattributed"}</span>
          <span className="tabular-nums text-slate-500">{i.total}</span>
        </span>
      ))}
    </div>
  );
}

function WarningsModal({
  warnings,
  onClose,
}: {
  warnings: FunnelWarning[];
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[80vh] w-full max-w-xl overflow-auto rounded-xl border border-slate-700 bg-slate-900 p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <h4 className="text-base font-semibold text-slate-100">
            Funnel warnings ({warnings.length})
          </h4>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            Close
          </button>
        </div>
        {warnings.length === 0 ? (
          <p className="mt-4 text-sm text-emerald-300">
            All clear — no anomalies detected for this range.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {warnings.map((w) => (
              <li
                key={w.kind}
                className="rounded border border-rose-800/60 bg-rose-950/30 p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-rose-200">
                    {w.kind}
                  </span>
                  <span className="text-xs text-rose-300 tabular-nums">
                    {w.count}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-snug text-rose-100/80">
                  {w.detail}
                </p>
                {w.sample_ids.length > 0 && (
                  <p className="mt-2 break-all text-[10px] text-rose-300/70">
                    Sample IDs: {w.sample_ids.join(", ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function CohortDrillDownPanel({
  stage,
  fromIso,
  toIso,
  isaIds,
  entryKind,
  onClose,
}: {
  stage: FunnelStage;
  fromIso: string;
  toIso: string;
  isaIds: number[];
  entryKind: FunnelEntryKind;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<FunnelCohortPerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError(null);
    api
      .transferHandoffFunnelCohort({
        from: fromIso,
        to: toIso,
        stageKey: stage.key,
        isaIds,
        entryKind,
      })
      .then((r) => {
        if (!cancelled) setRows(r.rows);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [stage.key, fromIso, toIso, isaIds.join(","), entryKind]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/60"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-lg flex-col border-l border-slate-700 bg-slate-900 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between border-b border-slate-800 p-4">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">
              Cohort at stage {stage.ord}
            </p>
            <h4 className="text-base font-semibold text-slate-100">
              {stage.label}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            Close
          </button>
        </header>
        <div className="flex-1 overflow-auto p-4">
          {error ? (
            <p className="text-sm text-rose-300">Failed to load: {error}</p>
          ) : !rows ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-slate-400">No cohort persons.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {rows.map((r) => (
                <li
                  key={r.fub_person_id}
                  className="rounded border border-slate-800 bg-slate-800/40 p-3"
                >
                  <div className="flex items-center justify-between">
                    <a
                      href={`https://app.followupboss.com/2/people/view/${r.fub_person_id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs text-emerald-300 hover:underline"
                    >
                      #{r.fub_person_id}
                    </a>
                    <span className="text-[10px] uppercase tracking-wide text-slate-500">
                      {r.entry_kind}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    ISA:&nbsp;
                    <span className="text-slate-100">
                      {r.isa_name ?? "Unattributed"}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Entered:{" "}
                    <span className="text-slate-300 tabular-nums">
                      {new Date(r.entry_at).toLocaleString()}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Pipeline stage:{" "}
                    <span className="text-slate-300">
                      {r.current_pipeline_stage ?? "—"}
                    </span>
                    <span className="mx-2 text-slate-600">·</span>
                    Lead stage:{" "}
                    <span className="text-slate-300">
                      {r.current_lead_stage ?? "—"}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
