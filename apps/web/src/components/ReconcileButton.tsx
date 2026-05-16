/**
 * @file apps/web/src/components/ReconcileButton.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useEffect, useRef, useState } from "react";
import type { ReconcileResult } from "@fub-isa/shared/types";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

type Phase =
  | { kind: "idle" }
  | { kind: "running"; startedAt: number }
  | { kind: "success"; result: ReconcileResult; finishedAt: Date }
  | { kind: "error"; message: string; finishedAt: Date };

/**
 * Triggers a synchronous full reconcile of `tag_events` and
 * `tag_event_log` (0008+ KPI source) against FUB. The underlying service
 * mirrors the CLI script (`apps/api/scripts/backfill-tag-events.mjs`) and is
 * idempotent thanks to the `idx_tag_events_tag_person` UNIQUE INDEX
 * (migration 0005), so a browser-timeout retry is safe. Historical bootstrap
 * of the log from `webhook_log` is still
 * `apps/api/scripts/backfill-tag-event-log.mjs`.
 */
export function ReconcileButton() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [open, setOpen] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const tickRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (phase.kind !== "running") {
      if (tickRef.current != null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }
    setElapsedMs(0);
    tickRef.current = window.setInterval(() => {
      setElapsedMs(Date.now() - phase.startedAt);
    }, 200);
    return () => {
      if (tickRef.current != null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }
    };
  }, [phase]);

  const run = async () => {
    setOpen(true);
    setPhase({ kind: "running", startedAt: Date.now() });
    try {
      const r = await api.reconcileTags();
      if (mountedRef.current) {
        setPhase({ kind: "success", result: r.result, finishedAt: new Date() });
      }
    } catch (err) {
      if (mountedRef.current) {
        setPhase({
          kind: "error",
          message: getErrorMessage(err),
          finishedAt: new Date(),
        });
      }
    }
  };

  return (
    <>
      <button
        onClick={() => {
          if (phase.kind === "running") {
            setOpen(true);
            return;
          }
          void run();
        }}
        className="rounded-lg border border-sky-700 bg-sky-900/40 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-900/70 disabled:cursor-not-allowed disabled:opacity-50"
        title="Pulls FUB tag lists, syncs tag_events and tag_event_log, deletes ghosts. May take 30s+ on large accounts."
      >
        {phase.kind === "running"
          ? `Reconciling… ${formatElapsed(elapsedMs)}`
          : "Reconcile with FUB"}
      </button>
      {open && (
        <ReconcilePanel
          phase={phase}
          elapsedMs={elapsedMs}
          onClose={() => setOpen(false)}
          onRun={() => void run()}
        />
      )}
    </>
  );
}

function ReconcilePanel({
  phase,
  elapsedMs,
  onClose,
  onRun,
}: {
  phase: Phase;
  elapsedMs: number;
  onClose: () => void;
  onRun: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Reconcile with FUB
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Pulls every ISA-tagged person from Follow Up Boss, syncs{" "}
              <code className="text-slate-300">tag_events</code>, appends any
              missing <code className="text-slate-300">tag_event_log</code> rows
              (date-range KPIs), realigns stored lead tag baselines when ghost
              rows are removed, and deletes ghost
              <code className="text-slate-300"> tag_events</code>. Idempotent
              and safe to re-run.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
          >
            ✕
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4 text-sm text-slate-200">
          {phase.kind === "running" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Spinner />
                <span>
                  Running reconcile… {formatElapsed(elapsedMs)} elapsed.
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Typical run: ~30 seconds (paginates ~25 FUB pages × 6 ISA
                tags). The browser may show a network timeout — that&rsquo;s
                fine, the run is idempotent and the next button click will
                show the latest state.
              </p>
            </div>
          )}

          {phase.kind === "error" && (
            <div className="space-y-3">
              <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-300">
                Reconcile failed: {phase.message}
              </div>
              <p className="text-xs text-slate-500">
                Finished at {phase.finishedAt.toLocaleString()}. The UNIQUE
                index on <code>(tag, fub_person_id)</code> keeps D1 in a
                consistent state even if the run was interrupted; you can
                retry safely.
              </p>
            </div>
          )}

          {phase.kind === "success" && (
            <ResultDetails result={phase.result} finishedAt={phase.finishedAt} />
          )}

          {phase.kind === "idle" && (
            <p className="text-xs text-slate-500">
              Click below to start a reconcile run.
            </p>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Close
          </button>
          {phase.kind !== "running" && (
            <button
              onClick={onRun}
              className="rounded-lg border border-sky-700 bg-sky-900/40 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-900/70"
            >
              {phase.kind === "idle" ? "Run reconcile" : "Run again"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function ResultDetails({
  result,
  finishedAt,
}: {
  result: ReconcileResult;
  finishedAt: Date;
}) {
  const ghostTags = Object.entries(result.ghostsByTag);
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        <span className="text-slate-300">Wall time</span>{" "}
        {formatElapsed(result.durationMs)} · {result.fubApiCalls} FUB API
        call(s) · finished {finishedAt.toLocaleString()}.
      </p>

      <Section title="Tag state (tag_events)">
        <Row label="Inserted (FUB had it, D1 didn’t)" value={result.tagEventsInserted} highlight />
        <Row
          label="Ghosts deleted (D1 had it, FUB no longer reports it)"
          value={result.tagEventsGhostsDeleted}
          highlight={result.tagEventsGhostsDeleted > 0}
        />
        <Row label="Already in sync" value={result.tagEventsAlreadyPresent} muted />
        <Row label="FUB candidates total" value={result.tagEventsCandidates} muted />
      </Section>

      <Section title="Event log (KPIs, 0008)">
        <Row
          label="tag_event_log rows appended"
          value={result.tagEventLogAppended}
          highlight={result.tagEventLogAppended > 0}
        />
      </Section>

      <Section title="Leads (profile cache)">
        <Row label="Inserted (new lead row)" value={result.leadsInserted} />
        <Row
          label="tag_state_json seeded (was empty)"
          value={result.leadsTagStateSeeded}
        />
        <Row
          label="tag_state_json preserved (live webhook state)"
          value={result.leadsTagStatePreserved}
          muted
        />
        <Row
          label="tag_state_json realigned (after ghost removal)"
          value={result.leadsTagStateGhostsRepaired}
          highlight={result.leadsTagStateGhostsRepaired > 0}
        />
      </Section>

      <Section title="ISAs (catalog)">
        <Row
          label="Assignees upserted (not necessarily new rows)"
          value={result.isasUpserted}
        />
      </Section>

      <Section title="occurred_at proxy histogram">
        <Row label="lastActivity" value={result.proxyHistogram.lastActivity} muted />
        <Row label="updated" value={result.proxyHistogram.updated} muted />
        <Row label="created" value={result.proxyHistogram.created} muted />
        <Row label="now (no FUB date available)" value={result.proxyHistogram.now} muted />
      </Section>

      {ghostTags.length > 0 && (
        <Section title="Ghosts by tag">
          {ghostTags.map(([tag, ids]) => (
            <div key={tag} className="text-xs text-slate-400">
              <span className="font-mono text-slate-300">{tag}</span>:{" "}
              {ids.length} person(s) ({ids.slice(0, 5).join(", ")}
              {ids.length > 5 ? ", …" : ""})
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </div>
      <div className="mt-1 space-y-1">{children}</div>
    </div>
  );
}

function Row({
  label,
  value,
  highlight,
  muted,
}: {
  label: string;
  value: number;
  highlight?: boolean;
  muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className={muted ? "text-slate-500" : "text-slate-300"}>
        {label}
      </span>
      <span
        className={
          highlight && value > 0
            ? "font-mono text-sm font-semibold text-sky-300"
            : muted
              ? "font-mono text-slate-500"
              : "font-mono text-slate-200"
        }
      >
        {value.toLocaleString()}
      </span>
    </div>
  );
}

function Spinner() {
  return (
    <span
      className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-300 border-t-transparent"
      aria-hidden
    />
  );
}

function formatElapsed(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rest = (s - m * 60).toFixed(0);
  return `${m}m ${rest}s`;
}
