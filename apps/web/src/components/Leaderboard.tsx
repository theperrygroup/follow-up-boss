/**
 * @file apps/web/src/components/Leaderboard.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { LeaderboardRow } from "@fub-isa/shared/types";
import { TrendArrow, TrendSparkline } from "./TrendSparkline.js";
import { colorForIsa } from "./paceChartColors.js";
import { isHistoryBootstrapped } from "../lib/historyBootstrapped.js";

interface Props {
  rows: LeaderboardRow[];
  /** ISO start of the active range. Drives the history-bootstrapped notice. */
  fromIso?: string;
}

/**
 * ISA leaderboard. Pace/day, %-of-target, trend arrow + sparkline
 * are all derived on the server from the same `computeIsaPace`
 * pipeline that powers the main chart, so this table can never
 * disagree with it. Sorting falls back to total successful (the
 * canonical "generated transfers" count) so a row with a strong
 * trend but few transfers does not jump above a heavyweight ISA.
 */
export function Leaderboard({ rows, fromIso }: Props) {
  const bootstrapped = isHistoryBootstrapped(fromIso);
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-500">
        No ISAs are marked active. Open <span className="font-medium text-slate-300">Manage ISAs</span> and toggle Active on the ISAs you want to see here — receiving agents and sync placeholders stay hidden.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
      {bootstrapped && (
        <div
          title="This range extends past the 30-day webhook log retention window. Counts before that date are imported from current tag state and may not reflect true first-time applications."
          className="flex items-center gap-1.5 border-b border-amber-500/20 bg-amber-500/5 px-4 py-1.5 text-[11px] uppercase tracking-wider text-amber-300"
        >
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-300" />
          history-bootstrapped — counts before 30 days ago are approximate
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-4 py-2 text-left">ISA</th>
            <th className="px-3 py-2 text-right">Successful</th>
            <th className="px-3 py-2 text-right" title="Successful / day in range">
              Pace/day
            </th>
            <th
              className="px-3 py-2 text-right"
              title="Pace ÷ target threshold. Cell shows one decimal; hover for two decimals."
            >
              % of target
            </th>
            <th className="px-3 py-2 text-left" title="OLS slope on smoothed pace">
              Trend
            </th>
            <th className="px-3 py-2 text-right">Realtor Unavail.</th>
            <th className="px-3 py-2 text-right">Unsuccessful</th>
            <th className="px-3 py-2 text-right">Working</th>
            <th className="px-3 py-2 text-right">Recycled</th>
            <th className="px-3 py-2 text-right">Viewed</th>
            <th className="px-3 py-2 text-right" title="Non–live-transfer handoff">
              Handoff
            </th>
            <th className="px-3 py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => {
            const sparkColor = r.isa_user_id ? colorForIsa(r.isa_user_id) : undefined;
            const pctOfTargetClass = pctClass(r.pct_of_target);
            return (
              <tr
                key={`${r.isa_user_id}-${idx}`}
                className="border-t border-slate-800 hover:bg-slate-900/40"
              >
                <td className="px-4 py-2 font-medium">
                  {r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-emerald-400">
                  {r.successful}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.transfers_per_day === null
                    ? <span className="text-slate-500">—</span>
                    : r.transfers_per_day.toFixed(2)}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${pctOfTargetClass}`}
                  title={
                    r.pct_of_target == null
                      ? undefined
                      : `${(r.pct_of_target * 100).toFixed(2)}% (exact)`
                  }
                >
                  {r.pct_of_target === null
                    ? <span className="text-slate-500">—</span>
                    : `${(r.pct_of_target * 100).toFixed(1)}%`}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <TrendArrow direction={r.trend_direction} />
                    <TrendSparkline
                      values={r.sparkline}
                      direction={r.trend_direction}
                      stroke={sparkColor}
                    />
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-amber-400">
                  {r.attempted_unavailable}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-red-400">
                  {r.unsuccessful}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.working}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.recycled}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                  {r.viewed}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                  {r.handoff}
                </td>
                <td className="px-3 py-2 text-right tabular-nums font-semibold">
                  {r.total_touches}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function pctClass(pct: number | null): string {
  if (pct === null) return "text-slate-500";
  if (pct < 0.6) return "text-rose-400";
  if (pct < 1) return "text-amber-300";
  return "text-emerald-400";
}
