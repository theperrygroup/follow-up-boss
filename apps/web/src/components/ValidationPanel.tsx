/**
 * @file apps/web/src/components/ValidationPanel.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useState } from "react";
import type { ValidationReport } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

interface Props {
  fromIso: string;
  toIso: string;
  isaIds: number[];
}

/**
 * Collapsed-footer "validation panel" shown at the bottom of the
 * dashboard. Renders the live audit report from
 * `GET /api/admin/validation`, which is the human-readable
 * equivalent of the calculation logic that powers the rest of the
 * page.
 *
 * Implementation notes:
 *  - Lazy by default: collapsed state means we never fetch unless
 *    the user expands the panel. Once expanded we refetch whenever
 *    the range changes so the live numbers (reconciliation, settings
 *    snapshot) match what the rest of the dashboard sees.
 *  - The settings snapshot inside the report can drift from
 *    `useSettings()` if an admin saves new values mid-poll; we trust
 *    the validation route's snapshot since it is computed against
 *    the same `loadSettings()` helper as the chart routes.
 */
export function ValidationPanel({ fromIso, toIso, isaIds }: Props) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isaIdsKey = isaIds.join(",");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReport(null);
    api
      .validation(fromIso, toIso, { isaIds })
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getErrorMessage(err));
          setReport(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, fromIso, toIso, isaIdsKey]);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm text-slate-300 hover:bg-slate-900/40"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <span className="text-slate-100">Validation &amp; calculation audit</span>
          <span className="hidden text-xs text-slate-500 sm:inline">
            Per-chart formulas, reconciliation, and conflict-resolution log
          </span>
        </span>
        <span className="text-xs text-slate-400">{open ? "Hide ▾" : "Show ▸"}</span>
      </button>

      {open && (
        <div className="border-t border-slate-800 p-4">
          {loading && <div className="text-sm text-slate-500">Loading report…</div>}
          {error && (
            <div className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-300">
              Validation unavailable: {error}
            </div>
          )}
          {report && !error && <ValidationReportBody report={report} />}
        </div>
      )}
    </section>
  );
}

function ValidationReportBody({ report }: { report: ValidationReport }) {
  return (
    <div className="space-y-6 text-sm">
      <Confirmation report={report} />
      <SettingsSnapshot report={report} />
      <Reconciliation report={report} />
      <TagIntegritySection report={report} />
      <IsaOutcomesSection report={report} />
      <Findings report={report} />
      <ConflictLog report={report} />
      <p className="text-xs text-slate-500">
        Generated {new Date(report.generated_at).toLocaleString()} for{" "}
        {new Date(report.reconciliation.from).toLocaleDateString()} →{" "}
        {new Date(report.reconciliation.to).toLocaleDateString()}.
      </p>
    </div>
  );
}

function Confirmation({ report }: { report: ValidationReport }) {
  return (
    <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3">
      <div className="text-xs uppercase tracking-wider text-emerald-300">
        Confirmation
      </div>
      <p className="mt-1 text-sm text-emerald-100">{report.confirmation}</p>
    </div>
  );
}

function SettingsSnapshot({ report }: { report: ValidationReport }) {
  const s = report.settings;
  const items: Array<[string, string]> = [
    ["Min daily transfers", String(s.minDailyTransfers)],
    ["Target daily transfers", String(s.targetDailyTransfers)],
    ["Stretch", String(s.stretchDailyTransfers)],
    ["Exceptional", String(s.exceptionalDailyTransfers)],
    ["Min call duration", `${s.minCallDurationSeconds}s`],
    ["QA-approved required", s.qaApprovedRequiredForFunnel ? "yes" : "no"],
  ];
  return (
    <Section title="Active settings snapshot">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
        {items.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-400">{k}</dt>
            <dd className="tabular-nums text-slate-200">{v}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Reconciliation({ report }: { report: ValidationReport }) {
  const r = report.reconciliation;
  const mismatchTone =
    r.netMismatch > 0
      ? "text-amber-300"
      : r.netMismatch < 0
        ? "text-rose-300"
        : "text-emerald-300";
  const items: Array<[string, string, string?]> = [
    ["ISA-generated", String(r.isaGeneratedTotal)],
    ["Agent-received", String(r.agentReceivedTotal)],
    [
      "Net mismatch",
      r.netMismatch > 0 ? `+${r.netMismatch}` : String(r.netMismatch),
      mismatchTone,
    ],
    ["In flight (monitoring)", String(r.inFlightMonitoring)],
    ["Stale unreceived", String(r.staleUnreceived)],
    ["Tagged w/o transfer-event", String(r.taggedWithoutTransferEvent)],
    ["Received w/o tag", String(r.receivedWithoutTag)],
  ];
  return (
    <Section
      title="Reconciliation report"
      subtitle="ISA-generated vs Agent-received totals for the active range."
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
        {items.map(([k, v, tone]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-400">{k}</dt>
            <dd className={`tabular-nums ${tone ?? "text-slate-200"}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function TagIntegritySection({ report }: { report: ValidationReport }) {
  const n = report.tag_integrity.handoff_with_transfer_event_conflicts;
  return (
    <Section
      title="Tag integrity"
      subtitle="Leads with ISA-HANDOFF first-occurrence in range that also have a transfer_events row in the same window (review for double-counting)."
    >
      <p className="text-xs text-slate-300">
        <span className="font-medium text-amber-200">Conflicts:</span>{" "}
        <span className="tabular-nums">{n}</span>
      </p>
    </Section>
  );
}

function IsaOutcomesSection({ report }: { report: ValidationReport }) {
  const o = report.isa_outcomes;
  return (
    <Section
      title="Live transfer vs handoff (first-occurrence)"
      subtitle="Live = ISA_TRANSFER_SUCCESSFUL, ATTEMPTED, UNSUCCESSFUL. Handoff = ISA-HANDOFF. Ratio = live / handoff."
    >
      <dl className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-slate-400">Live (firsts)</dt>
          <dd className="tabular-nums text-slate-200">{o.live_transfer_firsts}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Handoff (firsts)</dt>
          <dd className="tabular-nums text-slate-200">{o.handoff_firsts}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Live / handoff</dt>
          <dd className="tabular-nums text-slate-200">
            {o.live_to_handoff_ratio === null ? "—" : o.live_to_handoff_ratio.toFixed(2)}
          </dd>
        </div>
      </dl>
      {o.by_source.length > 0 && (
        <div className="mt-2 text-xs">
          <div className="text-slate-500">By source (top 8)</div>
          <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-slate-400">
            {o.by_source.slice(0, 8).map((r, i) => (
              <li key={i}>
                {r.source ?? "(no source)"}: live {r.live_transfer_firsts}, handoff {r.handoff_firsts}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

function Findings({ report }: { report: ValidationReport }) {
  return (
    <Section
      title="Per-chart audit"
      subtitle="What each component is intended to show and the formula behind it."
    >
      <ul className="space-y-3">
        {report.findings.map((f) => (
          <li
            key={f.id}
            className="rounded-lg border border-slate-800 bg-slate-900/40 p-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">{f.title}</h3>
              <StatusBadge status={f.status} />
            </div>
            <p className="mt-2 text-xs text-slate-400">
              <span className="font-medium text-slate-300">Intent:</span> {f.intent}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              <span className="font-medium text-slate-300">Shows:</span> {f.shows}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              <span className="font-medium text-slate-300">Formula:</span> {f.formula}
            </p>
            {f.caveats.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-400">
                {f.caveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ConflictLog({ report }: { report: ValidationReport }) {
  if (report.conflict_log.length === 0) return null;
  return (
    <Section
      title="Conflict-resolution log"
      subtitle="Where the codebase used to disagree with itself, and the chosen rule."
    >
      <ul className="space-y-2">
        {report.conflict_log.map((c, i) => (
          <li
            key={i}
            className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-xs"
          >
            <div className="text-slate-300">
              <span className="font-medium text-slate-100">Conflict:</span>{" "}
              {c.conflict}
            </div>
            <div className="mt-1 text-slate-300">
              <span className="font-medium text-emerald-300">Resolution:</span>{" "}
              {c.resolution}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2">
        <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function StatusBadge({ status }: { status: ValidationReport["findings"][number]["status"] }) {
  const styles: Record<typeof status, string> = {
    ok: "border-emerald-800 bg-emerald-950/40 text-emerald-300",
    watch: "border-amber-800 bg-amber-950/40 text-amber-200",
    todo: "border-slate-700 bg-slate-900 text-slate-300",
  };
  const labels: Record<typeof status, string> = {
    ok: "OK",
    watch: "Watch",
    todo: "Pending",
  };
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}
