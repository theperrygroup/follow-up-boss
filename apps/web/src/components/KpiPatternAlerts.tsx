/**
 * @file apps/web/src/components/KpiPatternAlerts.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { PatternAlert } from "@fub-isa/shared";

interface Props {
  alerts: PatternAlert[];
}

export function KpiPatternAlerts({ alerts }: Props) {
  if (alerts.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {alerts.map((a) => (
        <div
          key={a.id}
          role="status"
          className={
            a.severity === "alert"
              ? "rounded-lg border border-amber-600/50 bg-amber-950/40 px-2.5 py-1.5 text-xs text-amber-100"
              : "rounded-lg border border-slate-600/50 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-200"
          }
        >
          {a.message}
        </div>
      ))}
    </div>
  );
}
