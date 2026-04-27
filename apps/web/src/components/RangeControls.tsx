import type { Granularity } from "@fub-isa/shared/types";
import type { IsaTag } from "@fub-isa/shared/tags";
import { ISA_TAGS, TAG_LABELS } from "@fub-isa/shared/tags";
import {
  endOfTodayLocal,
  inputValueToIso,
  localToInputValue,
  startOfTodayLocal,
} from "../lib/dates.js";

export interface RangeState {
  fromIso: string;
  toIso: string;
  granularity: Granularity;
  tag: IsaTag;
  /**
   * Set of FUB user ids the dashboard is filtered to. Empty array means
   * "all active ISAs" (the typical state). The Pace chart, ISA leaderboard,
   * Agent leaderboard, heatmap, and quality funnel all read from this
   * single selection. Replaces the legacy single-select `isaId`.
   */
  isaIds: number[];
}

interface Props {
  value: RangeState;
  onChange: (next: RangeState) => void;
  isas: Array<{ fub_user_id: number; name: string | null }>;
}

export function defaultRange(): RangeState {
  return {
    fromIso: startOfTodayLocal().toISOString(),
    toIso: endOfTodayLocal().toISOString(),
    granularity: "hour",
    tag: "ISA_TRANSFER_SUCCESSFUL",
    isaIds: [],
  };
}

const PRESETS: Array<{ id: string; label: string; build: () => RangeState }> = [
  {
    id: "today",
    label: "Today",
    build: () => ({
      fromIso: startOfTodayLocal().toISOString(),
      toIso: endOfTodayLocal().toISOString(),
      granularity: "hour",
      tag: "ISA_TRANSFER_SUCCESSFUL",
      isaIds: [],
    }),
  },
  {
    id: "yesterday",
    label: "Yesterday",
    build: () => {
      const start = startOfTodayLocal();
      start.setDate(start.getDate() - 1);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);
      return {
        fromIso: start.toISOString(),
        toIso: end.toISOString(),
        granularity: "hour",
        tag: "ISA_TRANSFER_SUCCESSFUL",
        isaIds: [],
      };
    },
  },
  {
    id: "7d",
    label: "7 days",
    build: () => {
      const end = endOfTodayLocal();
      const start = new Date(end);
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);
      return {
        fromIso: start.toISOString(),
        toIso: end.toISOString(),
        granularity: "day",
        tag: "ISA_TRANSFER_SUCCESSFUL",
        isaIds: [],
      };
    },
  },
  {
    id: "30d",
    label: "30 days",
    build: () => {
      const end = endOfTodayLocal();
      const start = new Date(end);
      start.setDate(start.getDate() - 29);
      start.setHours(0, 0, 0, 0);
      return {
        fromIso: start.toISOString(),
        toIso: end.toISOString(),
        granularity: "day",
        tag: "ISA_TRANSFER_SUCCESSFUL",
        isaIds: [],
      };
    },
  },
];

export function RangeControls({ value, onChange, isas }: Props) {
  const fromInput = localToInputValue(new Date(value.fromIso));
  const toInput = localToInputValue(new Date(value.toIso));

  const update = (patch: Partial<RangeState>) => onChange({ ...value, ...patch });

  const toggleIsa = (id: number) => {
    const set = new Set(value.isaIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    update({ isaIds: Array.from(set).sort((a, b) => a - b) });
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() =>
                onChange({
                  ...p.build(),
                  isaIds: value.isaIds,
                  tag: value.tag,
                })
              }
              className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {p.label}
            </button>
          ))}
        </div>

        <Field label="From">
          <input
            type="datetime-local"
            value={fromInput}
            onChange={(e) => update({ fromIso: inputValueToIso(e.target.value) })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
          />
        </Field>
        <Field label="To">
          <input
            type="datetime-local"
            value={toInput}
            onChange={(e) => update({ toIso: inputValueToIso(e.target.value) })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
          />
        </Field>
        <Field label="Granularity">
          <select
            value={value.granularity}
            onChange={(e) => update({ granularity: e.target.value as Granularity })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
          >
            <option value="hour">Hour</option>
            <option value="day">Day</option>
          </select>
        </Field>
        <Field label="Metric tag">
          <select
            value={value.tag}
            onChange={(e) => update({ tag: e.target.value as IsaTag })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
          >
            {ISA_TAGS.map((t) => (
              <option key={t} value={t}>
                {TAG_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field label={`ISAs (${value.isaIds.length === 0 ? "all" : value.isaIds.length})`}>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => update({ isaIds: [] })}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              value.isaIds.length === 0
                ? "border-emerald-500 bg-emerald-500/10 text-emerald-200"
                : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
            }`}
          >
            All ISAs
          </button>
          {isas.map((i) => {
            const active = value.isaIds.includes(i.fub_user_id);
            return (
              <button
                key={i.fub_user_id}
                type="button"
                onClick={() => toggleIsa(i.fub_user_id)}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-blue-500 bg-blue-500/10 text-blue-200"
                    : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                }`}
              >
                {i.name ?? `User #${i.fub_user_id}`}
              </button>
            );
          })}
        </div>
      </Field>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs uppercase tracking-wider text-slate-400">
      <span>{label}</span>
      {children}
    </label>
  );
}
