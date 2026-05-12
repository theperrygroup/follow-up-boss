import { LiveFeed } from "../components/LiveFeed.js";

/**
 * Full-page “HUD” for the same D1-backed stream as the dashboard sidebar:
 * recent ISA tag appearances (polls `recentEvents`, not a FUB websocket).
 */
export function IsaLiveHudPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-100">ISA live activity</h1>
        <p className="max-w-3xl text-sm text-slate-400">
          Real-time view of leads that currently carry an ISA workflow tag, as recorded in
          this dashboard&apos;s database from Follow Up Boss webhooks. Refreshes on a short
          interval; use this tab as an operations wall alongside KPIs on the main dashboard.
        </p>
      </header>

      <LiveFeed variant="hud" />
    </div>
  );
}
