/**
 * @file apps/web/src/components/SettingsModal.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useState } from "react";
import type { DashboardSettings } from "@fub-isa/shared/dashboard-config";
import { getErrorMessage } from "../lib/errors.js";
import { useSettings } from "../lib/settings.js";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface FormState {
  minDailyTransfers: string;
  targetDailyTransfers: string;
  stretchDailyTransfers: string;
  exceptionalDailyTransfers: string;
  rwHour: string;
  rwDay: string;
  rwWeek: string;
  rwMonth: string;
  minCallDurationSeconds: string;
  qaApprovedRequiredForFunnel: boolean;
  commDailyCalls: string;
  commDailyEmails: string;
  commDailySms: string;
  managerIsaDailyGoal: string;
  managerTeamDailyTarget: string;
}

/**
 * Admin-facing settings editor. Reads / writes the same shared
 * settings layer (`/api/settings`) every chart already depends on,
 * so changing a threshold immediately re-colors the pace bands,
 * shifts the leaderboard's % of target column, and recomputes the
 * funnel's `qualifying_call` stage.
 *
 * No role gate exists yet (the worker accepts any authenticated
 * cookie). The modal is intentionally simple so we can swap in a
 * real RBAC check later without restructuring the UI.
 */
export function SettingsModal({ open, onClose }: Props) {
  const { settings, saveSettings, refresh, status } = useSettings();
  const [form, setForm] = useState<FormState>(() => fromSettings(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    void refresh();
    setForm(fromSettings(settings));
    setSavedAt(null);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (status === "ready") setForm(fromSettings(settings));
  }, [status, settings]);

  if (!open) return null;

  const update = (patch: Partial<FormState>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const handleSave = async () => {
    setError(null);
    setSaving(true);
    try {
      const patch = toPatch(form);
      const validation = validate(patch);
      if (validation) {
        setError(validation);
        setSaving(false);
        return;
      }
      await saveSettings(patch);
      setSavedAt(Date.now());
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 p-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Dashboard settings
            </h2>
            <p className="text-xs text-slate-400">
              Thresholds, rolling-average windows, and qualifying-call
              minimum apply to every chart and leaderboard.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            Close
          </button>
        </header>

        <section className="space-y-4 p-4">
          <Group title="Daily transfer thresholds (transfers/day)">
            <NumberField
              label="Minimum"
              value={form.minDailyTransfers}
              onChange={(v) => update({ minDailyTransfers: v })}
            />
            <NumberField
              label="Target"
              value={form.targetDailyTransfers}
              onChange={(v) => update({ targetDailyTransfers: v })}
            />
            <NumberField
              label="Stretch"
              value={form.stretchDailyTransfers}
              onChange={(v) => update({ stretchDailyTransfers: v })}
            />
            <NumberField
              label="Exceptional"
              value={form.exceptionalDailyTransfers}
              onChange={(v) => update({ exceptionalDailyTransfers: v })}
            />
          </Group>

          <Group title="Rolling-average windows (buckets)">
            <NumberField
              label="Hourly view"
              value={form.rwHour}
              onChange={(v) => update({ rwHour: v })}
            />
            <NumberField
              label="Daily view"
              value={form.rwDay}
              onChange={(v) => update({ rwDay: v })}
            />
            <NumberField
              label="Weekly view"
              value={form.rwWeek}
              onChange={(v) => update({ rwWeek: v })}
            />
            <NumberField
              label="Monthly view"
              value={form.rwMonth}
              onChange={(v) => update({ rwMonth: v })}
            />
          </Group>

          <Group title="Quality funnel">
            <NumberField
              label="Min qualifying call duration (seconds)"
              value={form.minCallDurationSeconds}
              onChange={(v) => update({ minCallDurationSeconds: v })}
            />
            <p className="col-span-2 text-[11px] leading-snug text-slate-500">
              Also drives the manager dashboard &quot;conversation&quot; counts
              (calls at or above this duration).
            </p>
            <label className="col-span-2 flex items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={form.qaApprovedRequiredForFunnel}
                onChange={(e) =>
                  update({ qaApprovedRequiredForFunnel: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-700 bg-slate-900"
              />
              Only count QA-approved transfers in the funnel
            </label>
          </Group>

          <Group title="Manager dashboard targets">
            <p className="col-span-2 text-[11px] leading-snug text-slate-500">
              Used on <code className="text-slate-400">/manager</code>: per-ISA
              transfer badge threshold and team-wide transfer gauge cap (both are{" "}
              <strong className="text-slate-400">counts per calendar day</strong>
              ).
            </p>
            <NumberField
              label="Per-ISA daily transfer goal (badge)"
              value={form.managerIsaDailyGoal}
              onChange={(v) => update({ managerIsaDailyGoal: v })}
            />
            <NumberField
              label="Team daily transfer gauge target"
              value={form.managerTeamDailyTarget}
              onChange={(v) => update({ managerTeamDailyTarget: v })}
            />
          </Group>

          <Group title="Communication volume targets (per ISA / day)">
            <p className="col-span-2 text-[11px] leading-snug text-slate-500">
              Used as radial gauge caps on the dashboard (week view multiplies by 7).
              Set to <strong className="text-slate-400">0</strong> to auto-scale gauges
              to the current leader instead.
            </p>
            <NumberField
              label="Daily calls target"
              value={form.commDailyCalls}
              onChange={(v) => update({ commDailyCalls: v })}
            />
            <NumberField
              label="Daily emails target"
              value={form.commDailyEmails}
              onChange={(v) => update({ commDailyEmails: v })}
            />
            <NumberField
              label="Daily SMS target"
              value={form.commDailySms}
              onChange={(v) => update({ commDailySms: v })}
            />
          </Group>

          {error && (
            <div className="rounded-lg border border-rose-800 bg-rose-950/40 p-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {savedAt && !error && (
            <div className="rounded-lg border border-emerald-800 bg-emerald-950/40 p-2 text-xs text-emerald-200">
              Saved at {new Date(savedAt).toLocaleTimeString()}.
            </div>
          )}
        </section>

        <footer className="flex items-center justify-end gap-2 border-t border-slate-800 p-4">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded-lg border border-emerald-700 bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save settings"}
          </button>
        </footer>
      </div>
    </div>
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
      <legend className="px-2 text-xs uppercase tracking-wider text-slate-400">
        {title}
      </legend>
      <div className="grid grid-cols-2 gap-3">{children}</div>
    </fieldset>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-slate-400">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
      />
    </label>
  );
}

function fromSettings(s: DashboardSettings): FormState {
  return {
    minDailyTransfers: String(s.thresholds.minDailyTransfers),
    targetDailyTransfers: String(s.thresholds.targetDailyTransfers),
    stretchDailyTransfers: String(s.thresholds.stretchDailyTransfers),
    exceptionalDailyTransfers: String(s.thresholds.exceptionalDailyTransfers),
    rwHour: String(s.rollingAverageWindows.hour),
    rwDay: String(s.rollingAverageWindows.day),
    rwWeek: String(s.rollingAverageWindows.week),
    rwMonth: String(s.rollingAverageWindows.month),
    minCallDurationSeconds: String(s.minCallDurationSeconds),
    qaApprovedRequiredForFunnel: s.qaApprovedRequiredForFunnel,
    commDailyCalls: String(s.communicationTargets.dailyCalls),
    commDailyEmails: String(s.communicationTargets.dailyEmails),
    commDailySms: String(s.communicationTargets.dailySms),
    managerIsaDailyGoal: String(s.managerTargets.isaDailyTransferGoal),
    managerTeamDailyTarget: String(s.managerTargets.teamDailyTransferTarget),
  };
}

function toPatch(f: FormState): Partial<DashboardSettings> {
  const num = (s: string): number => Number.parseFloat(s);
  const intnum = (s: string): number => Number.parseInt(s, 10);
  return {
    thresholds: {
      minDailyTransfers: num(f.minDailyTransfers),
      targetDailyTransfers: num(f.targetDailyTransfers),
      stretchDailyTransfers: num(f.stretchDailyTransfers),
      exceptionalDailyTransfers: num(f.exceptionalDailyTransfers),
    },
    rollingAverageWindows: {
      hour: intnum(f.rwHour),
      day: intnum(f.rwDay),
      week: intnum(f.rwWeek),
      month: intnum(f.rwMonth),
    },
    minCallDurationSeconds: intnum(f.minCallDurationSeconds),
    qaApprovedRequiredForFunnel: f.qaApprovedRequiredForFunnel,
    communicationTargets: {
      dailyCalls: intnum(f.commDailyCalls),
      dailyEmails: intnum(f.commDailyEmails),
      dailySms: intnum(f.commDailySms),
    },
    managerTargets: {
      isaDailyTransferGoal: intnum(f.managerIsaDailyGoal),
      teamDailyTransferTarget: intnum(f.managerTeamDailyTarget),
    },
  };
}

function validate(patch: Partial<DashboardSettings>): string | null {
  const t = patch.thresholds;
  if (
    !t ||
    !Number.isFinite(t.minDailyTransfers) ||
    !Number.isFinite(t.targetDailyTransfers) ||
    !Number.isFinite(t.stretchDailyTransfers) ||
    !Number.isFinite(t.exceptionalDailyTransfers)
  ) {
    return "All daily thresholds must be numbers.";
  }
  if (t.minDailyTransfers < 0) return "Minimum threshold can't be negative.";
  if (t.targetDailyTransfers < t.minDailyTransfers) {
    return "Target must be ≥ minimum.";
  }
  if (t.stretchDailyTransfers < t.targetDailyTransfers) {
    return "Stretch must be ≥ target.";
  }
  if (t.exceptionalDailyTransfers < t.stretchDailyTransfers) {
    return "Exceptional must be ≥ stretch.";
  }
  const w = patch.rollingAverageWindows;
  if (
    !w ||
    !Number.isInteger(w.hour) ||
    !Number.isInteger(w.day) ||
    !Number.isInteger(w.week) ||
    !Number.isInteger(w.month) ||
    w.hour < 1 ||
    w.day < 1 ||
    w.week < 1 ||
    w.month < 1
  ) {
    return "Rolling-average windows must be positive integers.";
  }
  if (
    patch.minCallDurationSeconds === undefined ||
    !Number.isInteger(patch.minCallDurationSeconds) ||
    patch.minCallDurationSeconds < 0
  ) {
    return "Minimum call duration must be a non-negative integer.";
  }
  const ct = patch.communicationTargets;
  if (
    !ct ||
    !Number.isInteger(ct.dailyCalls) ||
    !Number.isInteger(ct.dailyEmails) ||
    !Number.isInteger(ct.dailySms) ||
    ct.dailyCalls < 0 ||
    ct.dailyCalls > 50000 ||
    ct.dailyEmails < 0 ||
    ct.dailyEmails > 50000 ||
    ct.dailySms < 0 ||
    ct.dailySms > 50000
  ) {
    return "Communication targets must be integers from 0 to 50000.";
  }
  const mt = patch.managerTargets;
  if (
    !mt ||
    !Number.isInteger(mt.isaDailyTransferGoal) ||
    !Number.isInteger(mt.teamDailyTransferTarget) ||
    mt.isaDailyTransferGoal < 0 ||
    mt.isaDailyTransferGoal > 100000 ||
    mt.teamDailyTransferTarget < 0 ||
    mt.teamDailyTransferTarget > 100000
  ) {
    return "Manager targets must be integers from 0 to 100000.";
  }
  return null;
}
