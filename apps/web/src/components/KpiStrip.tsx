import type { KpiSummary } from "@fub-isa/shared/types";
import { TAG_COLORS, TAG_LABELS } from "@fub-isa/shared/tags";

interface Props {
  summary: KpiSummary | null;
  loading: boolean;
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
  { key: "working", label: TAG_LABELS["ISA-Working"], color: TAG_COLORS["ISA-Working"] },
  { key: "recycled", label: TAG_LABELS["ISA-Recycle"], color: TAG_COLORS["ISA-Recycle"] },
  { key: "viewed", label: TAG_LABELS["ISA-Viewed"], color: TAG_COLORS["ISA-Viewed"] },
];

export function KpiStrip({ summary, loading }: Props) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {KPIS.map(({ key, label, color }) => {
        const value = summary ? Number(summary[key]) : 0;
        return (
          <div
            key={key}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm backdrop-blur"
          >
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: color }}
              />
              <p className="text-xs uppercase tracking-wider text-slate-400">{label}</p>
            </div>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              {loading ? "…" : value.toLocaleString()}
            </p>
          </div>
        );
      })}
    </div>
  );
}
