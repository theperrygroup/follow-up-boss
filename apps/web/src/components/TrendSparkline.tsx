/**
 * @file apps/web/src/components/TrendSparkline.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { TrendDirection } from "@fub-isa/shared/types";

interface Props {
  values: Array<number | null>;
  direction: TrendDirection | null;
  width?: number;
  height?: number;
  /** Hex color for the sparkline polyline. Falls back to slate-300. */
  stroke?: string;
}

/**
 * Compact inline-SVG sparkline rendered next to a leaderboard row's
 * trend arrow. Renders the smoothed-pace samples as a polyline; gaps
 * are kept as gaps (no interpolation) by splitting `values` into
 * non-null contiguous segments. The arrow + slope colour is the
 * single source of UI truth for direction; the polyline only shows
 * the shape.
 */
export function TrendSparkline({
  values,
  direction,
  width = 64,
  height = 18,
  stroke,
}: Props) {
  const segments = splitNonNull(values);
  const allNumeric = values.filter(
    (v): v is number => v !== null && Number.isFinite(v),
  );
  if (segments.length === 0 || allNumeric.length < 2) {
    return (
      <div
        aria-hidden
        className="inline-flex items-center justify-center"
        style={{ width, height }}
      >
        <span className="text-xs text-slate-600">—</span>
      </div>
    );
  }
  const min = Math.min(...allNumeric);
  const max = Math.max(...allNumeric);
  const span = max - min === 0 ? 1 : max - min;
  const stepX = values.length > 1 ? width / (values.length - 1) : width;
  const lineColor = stroke ?? colorForDirection(direction);
  const srSummary = `Sparkline: ${allNumeric.length} points, min ${min.toFixed(2)}, max ${max.toFixed(2)}, direction ${direction ?? "unknown"}.`;

  return (
    <>
      <span className="sr-only">{srSummary}</span>
      <svg
      role="img"
      aria-label={`trend ${direction ?? "unknown"}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="inline-block align-middle"
    >
      {segments.map((seg, idx) => {
        const path = seg
          .map(([i, v], j) => {
            const x = i * stepX;
            const y = height - ((v - min) / span) * (height - 2) - 1;
            return `${j === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ");
        return (
          <path
            key={idx}
            d={path}
            stroke={lineColor}
            strokeWidth={1.25}
            fill="none"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        );
      })}
    </svg>
    </>
  );
}

interface Props2 {
  direction: TrendDirection | null;
}

export function TrendArrow({ direction }: Props2) {
  if (!direction) {
    return <span className="text-xs text-slate-600">—</span>;
  }
  if (direction === "up") {
    return (
      <span
        className="inline-flex items-center text-xs font-medium text-emerald-400"
        title="trending up"
      >
        ▲
      </span>
    );
  }
  if (direction === "down") {
    return (
      <span
        className="inline-flex items-center text-xs font-medium text-rose-400"
        title="trending down"
      >
        ▼
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center text-xs font-medium text-slate-400"
      title="flat"
    >
      ●
    </span>
  );
}

function splitNonNull(
  values: Array<number | null>,
): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  let cur: Array<[number, number]> = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || !Number.isFinite(v)) {
      if (cur.length > 0) {
        out.push(cur);
        cur = [];
      }
      continue;
    }
    cur.push([i, v]);
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function colorForDirection(direction: TrendDirection | null): string {
  if (direction === "up") return "#34d399";
  if (direction === "down") return "#fb7185";
  if (direction === "flat") return "#94a3b8";
  return "#475569";
}
