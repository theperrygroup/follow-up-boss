import { useEffect, useState } from "react";
import type { QualityFunnelResponse, QualityStage } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { TrendArrow } from "./TrendSparkline.js";

interface Props {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

/**
 * Transfer-quality funnel.
 *
 * The list of stages comes from the `quality_stages` table seeded by
 * migration `0007_quality_stage_catalog.sql`. Verified stages render
 * a real count + conversion rate + OLS trend; pending stages are
 * not implemented in the Worker yet — we show a neutral "Not tracked
 * yet" line with the catalog hint (not a live sync health signal).
 *
 * Visually, each stage row is a horizontal bar whose width is
 * proportional to the count relative to the first verified stage
 * (`transfer_made`) — that gives the manager an intuitive "this
 * stage drops off N% from the top of the funnel" read. Pending
 * stages render a flat ghost bar so the funnel still has a shape.
 */
export function QualityFunnel({ fromIso, toIso, isaIds }: Props) {
  const [data, setData] = useState<QualityFunnelResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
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

  const top =
    data.stages.find((s) => s.status === "verified" && s.count !== null)?.count ?? 0;

  return (
    <div
      className={`relative rounded-xl border border-slate-800 bg-slate-900/60 p-3 ${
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
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
        <span>
          Min qualifying call duration:{" "}
          <strong className="text-slate-200">
            {data.min_call_duration_seconds}s
          </strong>
        </span>
        {data.qa_approved_required && (
          <span className="rounded-full border border-amber-700 bg-amber-900/30 px-2 py-0.5 text-amber-200">
            QA-approved transfers only
          </span>
        )}
      </div>
      <p className="mb-2 text-[11px] leading-snug text-slate-500">
        Verified bar widths are scaled to stage 1 (Transfer made). When later stages match that count,
        bars look equally wide—compare the numeric counts and the conversion % from the previous stage.
      </p>
      <ul className="space-y-1">
        {data.stages.map((stage) => (
          <FunnelRow key={stage.key} stage={stage} top={top} />
        ))}
      </ul>
    </div>
  );
}

function FunnelRow({ stage, top }: { stage: QualityStage; top: number }) {
  const verified = stage.status === "verified";
  const widthPct =
    verified && stage.count !== null && top > 0
      ? Math.max(2, (stage.count / top) * 100)
      : 18;
  const barColor = verified ? "bg-emerald-700/40" : "bg-slate-800";
  const barInner = verified ? "bg-emerald-500/70" : "bg-slate-700/40";
  return (
    <li className="flex items-center gap-3">
      <div className="w-44 truncate text-sm text-slate-200" title={stage.hint}>
        <span className="mr-1 text-slate-500">{stage.ord}.</span>
        {stage.label}
      </div>
      <div className={`relative h-7 flex-1 rounded ${barColor}`}>
        <div
          className={`h-7 rounded ${barInner}`}
          style={{ width: `${widthPct}%`, transition: "width 200ms ease" }}
          title={stage.hint}
        />
        <div className="absolute inset-0 flex items-center justify-between px-2 text-xs">
          <span className="text-slate-200">
            {verified
              ? stage.count?.toLocaleString() ?? "0"
              : "Not tracked yet"}
          </span>
          <span className="flex items-center gap-2 text-slate-300">
            {stage.rate_from_previous !== null && (
              <span title="Conversion from previous verified stage">
                {(stage.rate_from_previous * 100).toFixed(1)}%
              </span>
            )}
            {verified && <TrendArrow direction={stage.trend_direction} />}
          </span>
        </div>
      </div>
      <div className="w-32 truncate text-xs text-slate-500" title={stage.source}>
        {verified ? stage.source : <em>{stage.source.split(":")[0]}</em>}
      </div>
    </li>
  );
}
