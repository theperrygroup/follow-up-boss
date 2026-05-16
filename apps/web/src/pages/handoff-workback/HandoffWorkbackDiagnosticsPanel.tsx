/**
 * @file apps/web/src/pages/handoff-workback/HandoffWorkbackDiagnosticsPanel.tsx
 * @purpose Hephaestus ISA dashboard — Handoff Workback data-quality / attribution diagnostics (schema v3+).
 * @connections HandoffWorkbackPage.tsx, @fub-isa/shared/types
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { HandoffAgentWorkbackDiagnostics } from "@fub-isa/shared/types";

export function HandoffWorkbackDiagnosticsPanel(props: {
  diagnostics: HandoffAgentWorkbackDiagnostics;
}) {
  const { diagnostics } = props;
  const t = diagnostics.receiving_tier_cohort;
  const total = Math.max(
    1,
    t.confirmed + t.snapshot + t.inferred + t.unresolved,
  );

  return (
    <section
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      aria-labelledby="workback-diagnostics-heading"
    >
      <h2
        id="workback-diagnostics-heading"
        className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400"
      >
        Workback diagnostics
      </h2>
      <p className="mb-3 text-xs text-slate-500">
        Cohort-level mix for how receiving agents were attributed, plus how many
        members match funnel stage 2 (received). P90 uses{" "}
        <strong className="text-slate-300">{diagnostics.percentile_interpolation}</strong>{" "}
        interpolation on sorted first-outbound delays (see definitions).
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-xs text-slate-500">Receiving tier (cohort)</dt>
          <dd className="mt-1 space-y-0.5 tabular-nums text-slate-200">
            <div>
              Confirmed: {t.confirmed}{" "}
              <span className="text-slate-500">
                ({Math.round((100 * t.confirmed) / total)}%)
              </span>
            </div>
            <div>
              Snapshot: {t.snapshot}{" "}
              <span className="text-slate-500">
                ({Math.round((100 * t.snapshot) / total)}%)
              </span>
            </div>
            <div>
              Inferred: {t.inferred}{" "}
              <span className="text-slate-500">
                ({Math.round((100 * t.inferred) / total)}%)
              </span>
            </div>
            <div>
              Unresolved: {t.unresolved}{" "}
              <span className="text-slate-500">
                ({Math.round((100 * t.unresolved) / total)}%)
              </span>
            </div>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Funnel stage 2 (received)</dt>
          <dd className="mt-1 text-2xl font-semibold text-sky-300 tabular-nums">
            {diagnostics.funnel_stage2_received_count}
          </dd>
          <p className="mt-1 text-xs text-slate-500">
            Should track attribution confidence; large gaps vs cohort size warrant
            checking webhook coverage for assignments and transfer events.
          </p>
        </div>
      </dl>
    </section>
  );
}
