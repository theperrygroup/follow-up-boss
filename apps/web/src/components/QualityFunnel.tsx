import { useEffect, useMemo, useState } from "react";
import type { QualityFunnelResponse, QualityStage } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { TrendArrow } from "./TrendSparkline.js";

interface Props {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

/** Minimum visible width (% of the bar track) for a verified bar that has a real, nonzero count. */
const VERIFIED_MIN_WIDTH_PCT = 2;
/** Width of the placeholder bar for `pending` stages — wide enough to read the label, narrow enough to look ghosted. */
const PENDING_FIXED_WIDTH_PCT = 15;

/**
 * Transfer-quality funnel.
 *
 * Renders the 12 catalog stages from `quality_stages` (seeded by
 * migration `0007_quality_stage_catalog.sql` + the copy update in
 * `0010_quality_funnel_stage_copy.sql`) as a vertically stacked
 * funnel. Bar widths are proportional to the stage-1 (Transfer made)
 * count so the manager sees the fall-off shape at a glance; the bar
 * **only encodes count/top**, so two equal counts look equally wide
 * regardless of position in the funnel.
 *
 * Verified stages (1-4) come from live D1 counts via
 * `GET /api/stats/quality-funnel`. Pending stages (5-12) render an
 * honest "Not tracked yet" placeholder so the funnel never silently
 * shows 0% for a stage we just don't ingest yet (the catalog hint +
 * source explain why).
 *
 * The "Stage-to-stage drop-off" panel below the funnel is a per-
 * transition view: each consecutive verified pair becomes a 100%-
 * stacked teal/coral bar showing how many of stage N reached stage
 * N+1 versus how many fell out. It's collapsed by default so the
 * funnel itself stays above the fold.
 */
export function QualityFunnel({ fromIso, toIso, isaIds }: Props) {
  const [data, setData] = useState<QualityFunnelResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [showFallout, setShowFallout] = useState<boolean>(false);
  const isaIdsKey = isaIds.join(",");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api
      .qualityFunnel(fromIso, toIso, { isaIds })
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso, isaIdsKey]);

  const top = useMemo(() => {
    if (!data) return 0;
    const first = data.stages.find(
      (s) => s.status === "verified" && s.count !== null,
    );
    return first?.count ?? 0;
  }, [data]);

  const fallout = useMemo(() => buildFalloutRows(data?.stages ?? []), [data]);

  if (loading && !data) {
    return <div className="h-72 animate-pulse rounded-xl bg-slate-900/60" />;
  }
  if (error) {
    return (
      <div className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-sm text-rose-300">
        Quality funnel error: {error}
      </div>
    );
  }
  if (!data || data.stages.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No quality data available. Confirm migration 0007_quality_stage_catalog
        has been applied.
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

      <header className="mb-3">
        <h3 className="text-base font-semibold text-slate-100">
          Transfer quality funnel
        </h3>
        <p className="mt-0.5 text-xs leading-snug text-slate-400">
          Verified stages compute counts from D1; pending stages show
          &ldquo;Not tracked yet&rdquo; until the corresponding FUB signal is
          ingested.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-slate-200">
            Min qualifying call duration:&nbsp;
            <strong className="font-semibold">
              {data.min_call_duration_seconds}s
            </strong>
          </span>
          {data.qa_approved_required && (
            <span className="inline-flex items-center rounded-full border border-amber-700 bg-amber-900/30 px-2 py-0.5 text-amber-200">
              QA-approved transfers only
            </span>
          )}
        </div>
        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          Verified bar widths are scaled to stage 1 (Transfer made). When later
          stages match that count, bars look equally wide&mdash;compare the
          numeric counts and the conversion % from the previous stage.
        </p>
      </header>

      <ol className="space-y-1.5" aria-label="Transfer quality funnel stages">
        {data.stages.map((stage) => (
          <FunnelRow key={stage.key} stage={stage} top={top} />
        ))}
      </ol>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <button
          type="button"
          onClick={() => setShowFallout((v) => !v)}
          className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-300 hover:text-slate-100"
          aria-expanded={showFallout}
        >
          <span>Stage-to-stage drop-off</span>
          <span aria-hidden className="text-slate-500">
            {showFallout ? "▾" : "▸"}
          </span>
        </button>
        {showFallout && (
          <div className="mt-3">
            {fallout.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No verified consecutive stage pair has nonzero counts in this
                range yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {fallout.map((row) => (
                  <FalloutBar key={row.fromKey} row={row} />
                ))}
              </ul>
            )}
            <p className="mt-2 text-[11px] leading-snug text-slate-500">
              Teal = converted to the next stage; coral = fell out. Pairs that
              include a pending stage are skipped because &ldquo;not
              tracked&rdquo; is not the same as &ldquo;fell out&rdquo;.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

interface FunnelRowProps {
  stage: QualityStage;
  top: number;
}

function FunnelRow({ stage, top }: FunnelRowProps) {
  const verified = stage.status === "verified";
  const hasCount = verified && stage.count !== null;
  const widthPct = computeWidthPct(stage, top);
  const fromTopPct =
    hasCount && top > 0 ? (stage.count! / top) * 100 : null;
  const fromPrevPct =
    stage.rate_from_previous !== null ? stage.rate_from_previous * 100 : null;

  const tooltipLines: string[] = [
    `${stage.ord}. ${stage.label}`,
    hasCount
      ? `Count: ${stage.count!.toLocaleString()}`
      : "Count: Not tracked yet",
  ];
  if (fromPrevPct !== null) {
    tooltipLines.push(`From previous: ${fromPrevPct.toFixed(1)}%`);
  }
  if (fromTopPct !== null) {
    tooltipLines.push(`From top (stage 1): ${fromTopPct.toFixed(1)}%`);
  }
  tooltipLines.push(`Source: ${stage.source}`);
  if (!verified) {
    tooltipLines.push(
      "This stage is not yet tracked in the dashboard. Configure a signal source to enable it.",
    );
  }
  if (stage.hint) {
    tooltipLines.push(stage.hint);
  }
  const tooltip = tooltipLines.join("\n");

  return (
    <li
      className="grid grid-cols-[10rem_minmax(0,1fr)_8rem] items-center gap-3"
      title={tooltip}
    >
      <div
        className={`truncate text-sm ${
          verified ? "font-semibold text-slate-100" : "text-slate-400"
        }`}
      >
        <span className="mr-1 text-slate-500 tabular-nums">{stage.ord}.</span>
        {stage.label}
      </div>

      <div
        className={`relative h-7 overflow-hidden rounded ${
          verified ? "bg-emerald-950/40" : "bg-slate-800/60"
        }`}
      >
        <div
          className={`h-full rounded transition-[width] duration-200 ease-out ${
            verified
              ? hasCount && stage.count! > 0
                ? "bg-emerald-500/80"
                : "bg-emerald-700/30"
              : "bg-slate-700/40"
          }`}
          style={{ width: `${widthPct}%` }}
          aria-hidden
        />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-2 text-xs">
          <span
            className={`tabular-nums ${
              verified
                ? hasCount && stage.count! > 0
                  ? "font-semibold text-slate-50"
                  : "text-slate-300"
                : "italic text-slate-400"
            }`}
          >
            {hasCount
              ? stage.count!.toLocaleString()
              : verified
                ? "0"
                : "Not tracked yet"}
          </span>
          <span className="flex items-center gap-1.5 text-slate-200">
            {fromPrevPct !== null && (
              <span
                className="tabular-nums"
                aria-label={`Conversion from previous stage ${fromPrevPct.toFixed(1)} percent`}
              >
                {fromPrevPct.toFixed(1)}%
              </span>
            )}
            {verified ? (
              <TrendArrow direction={stage.trend_direction} />
            ) : (
              <span
                aria-hidden
                className="text-[10px] text-slate-500"
                title="Pending FUB ingestion"
              >
                ●
              </span>
            )}
          </span>
        </div>
      </div>

      <div
        className="truncate text-[11px] text-slate-500"
        title={stage.source}
      >
        {verified ? (
          stage.source
        ) : (
          <em className="not-italic text-slate-600">{stage.source}</em>
        )}
      </div>
    </li>
  );
}

interface FalloutRow {
  fromKey: string;
  fromOrd: number;
  fromLabel: string;
  toLabel: string;
  fromCount: number;
  toCount: number;
  convertedPct: number;
  fellOutPct: number;
}

function buildFalloutRows(stages: QualityStage[]): FalloutRow[] {
  const out: FalloutRow[] = [];
  for (let i = 0; i < stages.length - 1; i++) {
    const a = stages[i]!;
    const b = stages[i + 1]!;
    if (
      a.status !== "verified" ||
      b.status !== "verified" ||
      a.count === null ||
      b.count === null ||
      a.count <= 0
    ) {
      continue;
    }
    const ratio = Math.max(0, Math.min(1, b.count / a.count));
    out.push({
      fromKey: `${a.key}_to_${b.key}`,
      fromOrd: a.ord,
      fromLabel: a.label,
      toLabel: b.label,
      fromCount: a.count,
      toCount: b.count,
      convertedPct: ratio * 100,
      fellOutPct: (1 - ratio) * 100,
    });
  }
  return out;
}

function FalloutBar({ row }: { row: FalloutRow }) {
  const tooltip = [
    `${row.fromLabel} → ${row.toLabel}`,
    `Converted: ${row.toCount.toLocaleString()} (${row.convertedPct.toFixed(1)}%)`,
    `Fell out: ${(row.fromCount - row.toCount).toLocaleString()} (${row.fellOutPct.toFixed(1)}%)`,
  ].join("\n");
  return (
    <li className="grid grid-cols-[10rem_minmax(0,1fr)] items-center gap-3" title={tooltip}>
      <div className="truncate text-xs text-slate-300">
        <span className="mr-1 text-slate-500 tabular-nums">{row.fromOrd}→{row.fromOrd + 1}.</span>
        {row.fromLabel}
        <span className="text-slate-600"> → </span>
        {row.toLabel}
      </div>
      <div className="relative h-5 overflow-hidden rounded bg-slate-800">
        <div className="flex h-full w-full">
          <div
            className="flex h-full items-center justify-start bg-emerald-500/80 px-1.5 text-[10px] font-semibold text-slate-50 tabular-nums"
            style={{ width: `${row.convertedPct}%` }}
          >
            {row.convertedPct >= 12
              ? `Converted ${row.convertedPct.toFixed(1)}%`
              : null}
          </div>
          <div
            className="flex h-full items-center justify-end bg-rose-500/70 px-1.5 text-[10px] font-semibold text-slate-50 tabular-nums"
            style={{ width: `${row.fellOutPct}%` }}
          >
            {row.fellOutPct >= 12
              ? `Fell out ${row.fellOutPct.toFixed(1)}%`
              : null}
          </div>
        </div>
      </div>
    </li>
  );
}

function computeWidthPct(stage: QualityStage, top: number): number {
  if (stage.status !== "verified") {
    return PENDING_FIXED_WIDTH_PCT;
  }
  if (stage.count === null) {
    return PENDING_FIXED_WIDTH_PCT;
  }
  if (top <= 0) {
    return stage.count > 0 ? 100 : VERIFIED_MIN_WIDTH_PCT;
  }
  const raw = (stage.count / top) * 100;
  if (stage.count <= 0) return VERIFIED_MIN_WIDTH_PCT;
  return Math.min(100, Math.max(VERIFIED_MIN_WIDTH_PCT, raw));
}
