import type { KpiSummary } from "@fub-isa/shared/types";
import { TAG_COLORS, TAG_LABELS } from "@fub-isa/shared/tags";

/**
 * `tag_event_log` (migration 0008) backfills its history from the
 * `webhook_log` retention window, which is currently 30 days. Any KPI
 * range whose `fromIso` reaches further back than that lives partly
 * in "bootstrapped" territory: rows for that prefix were imported
 * from `tag_events.occurred_at`, which is the most-recent observation,
 * not the true first-application. We surface a small badge on the
 * tile so users know the count below that line is approximate, not
 * provably first-ever.
 */
const HISTORY_RETENTION_DAYS = 30;

interface Props {
  summary: KpiSummary | null;
  loading: boolean;
  /** ISO start of the active range. Used to decide whether the history-bootstrapped badge applies. */
  fromIso?: string;
}

const KPIS: Array<{ key: keyof KpiSummary; label: string; color: string }> = [
  {
    key: "successful",
    label: TAG_LABELS.ISA_TRANSFER_SUCCESSFUL,
    color: TAG_COLORS.ISA_TRANSFER_SUCCESSFUL,
  },
  {
    key: "attempted_unavailable",
    label: TAG_LABELS.ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE,
    color: TAG_COLORS.ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE,
  },
  {
    key: "unsuccessful",
    label: TAG_LABELS.ISA_TRANSFER_UNSUCCESSFUL,
    color: TAG_COLORS.ISA_TRANSFER_UNSUCCESSFUL,
  },
  { key: "working", label: TAG_LABELS["ISA-WORKING"], color: TAG_COLORS["ISA-WORKING"] },
  { key: "recycled", label: TAG_LABELS["ISA-RECYCLE"], color: TAG_COLORS["ISA-RECYCLE"] },
  { key: "viewed", label: TAG_LABELS["ISA-VIEWED"], color: TAG_COLORS["ISA-VIEWED"] },
  { key: "handoff", label: TAG_LABELS["ISA-HANDOFF"], color: TAG_COLORS["ISA-HANDOFF"] },
];

export function isHistoryBootstrapped(
  fromIso: string | undefined,
  retentionDays: number = HISTORY_RETENTION_DAYS,
  now: Date = new Date(),
): boolean {
  if (!fromIso) return false;
  const fromMs = Date.parse(fromIso);
  if (!Number.isFinite(fromMs)) return false;
  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  return fromMs < cutoffMs;
}

export function KpiStrip({ summary, loading, fromIso }: Props) {
  const bootstrapped = isHistoryBootstrapped(fromIso);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
      {KPIS.map(({ key, label, color }) => {
        const value = summary ? Number(summary[key]) : 0;
        return (
          <div
            key={key}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm backdrop-blur"
          >
            <div className="flex min-h-[2rem] items-center gap-2">
              <span
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: color }}
              />
              <p className="text-xs uppercase leading-tight tracking-wider text-slate-400">
                {label}
              </p>
            </div>
            <p className="mt-2 text-3xl font-semibold leading-none tabular-nums">
              {loading ? "…" : value.toLocaleString()}
            </p>
            {bootstrapped && (
              <HistoryBootstrappedBadge retentionDays={HISTORY_RETENTION_DAYS} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function HistoryBootstrappedBadge({ retentionDays }: { retentionDays: number }) {
  return (
    <span
      title={
        `This range extends past the ${retentionDays}-day webhook log retention window. ` +
        "Counts before that date are imported from current tag state and may not " +
        "reflect the true first-time application."
      }
      className="mt-2 inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] uppercase tracking-wider text-amber-300"
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-300" />
      history-bootstrapped
    </span>
  );
}
