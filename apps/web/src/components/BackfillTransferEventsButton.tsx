import { useState } from "react";
import type { TransferEventsBackfillResult } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

type PanelPhase =
  | { kind: "loading_preview" }
  | { kind: "preview"; result: TransferEventsBackfillResult }
  | { kind: "applying" }
  | { kind: "done"; result: TransferEventsBackfillResult }
  | { kind: "error"; message: string };

/**
 * Admin-only backfill: materialize `transfer_events` for KPI successes in range
 * that have no TE row in the same window (same cohort as
 * `reconciliation.taggedWithoutTransferEvent`). Inserts are `status=stale` for
 * idempotent QA workflow.
 */
export function BackfillTransferEventsButton({
  fromIso,
  toIso,
  isaIds,
  onAfterApply,
}: {
  fromIso: string;
  toIso: string;
  isaIds: number[];
  onAfterApply?: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<PanelPhase | null>(null);

  const close = () => {
    setOpen(false);
    setPhase(null);
  };

  const runPreview = async () => {
    setPhase({ kind: "loading_preview" });
    try {
      const r = await api.backfillTransferEventsFromLog({
        from: fromIso,
        to: toIso,
        isaIds: isaIds.length > 0 ? isaIds : undefined,
        apply: false,
      });
      setPhase({ kind: "preview", result: r.result });
    } catch (err) {
      setPhase({ kind: "error", message: getErrorMessage(err) });
    }
  };

  const runApply = async () => {
    setPhase({ kind: "applying" });
    try {
      const r = await api.backfillTransferEventsFromLog({
        from: fromIso,
        to: toIso,
        isaIds: isaIds.length > 0 ? isaIds : undefined,
        apply: true,
      });
      setPhase({ kind: "done", result: r.result });
      await onAfterApply?.();
    } catch (err) {
      setPhase({ kind: "error", message: getErrorMessage(err) });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void runPreview();
        }}
        className="rounded-lg border border-amber-800/70 bg-amber-950/35 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-950/55"
        title="Insert transfer_events rows for KPI successes missing TE in this range (dry-run first)."
      >
        Backfill QA rows
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Backfill transfer_events from log
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Matches the reconciliation gap{" "}
                  <span className="font-mono text-slate-300">taggedWithoutTransferEvent</span>{" "}
                  for this dashboard range and ISA selection. Inserts are{" "}
                  <span className="font-mono text-slate-300">status=stale</span> with default QA
                  pending.
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-300 hover:bg-slate-800"
              >
                ✕
              </button>
            </header>
            <div className="space-y-3 px-4 py-4 text-sm text-slate-200">
              {phase?.kind === "loading_preview" && (
                <p className="text-xs text-slate-400">Running dry-run…</p>
              )}
              {phase?.kind === "preview" && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-300">
                    <strong className="tabular-nums text-slate-100">
                      {phase.result.candidates.toLocaleString()}
                    </strong>{" "}
                    lead(s) would receive new rows (already aligned rows are skipped).
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Applies are rate-limited (same window as Reconcile). Re-run dry-run after an apply
                    if needed.
                  </p>
                </div>
              )}
              {phase?.kind === "applying" && (
                <p className="text-xs text-slate-400">Inserting rows…</p>
              )}
              {phase?.kind === "done" && (
                <p className="text-xs text-slate-300">
                  Inserted{" "}
                  <strong className="tabular-nums text-emerald-300">
                    {phase.result.inserted.toLocaleString()}
                  </strong>{" "}
                  row(s). Refresh transfer detail / QA if they did not update automatically.
                </p>
              )}
              {phase?.kind === "error" && (
                <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                  {phase.message}
                </div>
              )}
            </div>
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 px-4 py-3">
              <button
                type="button"
                onClick={close}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Close
              </button>
              {phase?.kind === "preview" && phase.result.candidates > 0 && (
                <button
                  type="button"
                  onClick={() => void runApply()}
                  className="rounded-lg border border-amber-700 bg-amber-900/40 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/70"
                >
                  Insert {phase.result.candidates.toLocaleString()} row(s)
                </button>
              )}
              {(phase?.kind === "error" || phase?.kind === "done") && (
                <button
                  type="button"
                  onClick={() => void runPreview()}
                  className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Dry-run again
                </button>
              )}
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
