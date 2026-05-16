/**
 * @file apps/api/src/cron/backfillTransferEventsScheduled.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import { backfillTransferEventsFromTagLog } from "../services/backfill-transfer-events-from-log.js";

/** Must match `[triggers] crons` in `wrangler.toml` for the TE backfill job. */
export const CRON_TE_BACKFILL_DAILY = "0 12 * * *";

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export interface ScheduledTeBackfillLogPayload {
  job: "te_backfill_scheduled";
  cron: string;
  skipped: boolean;
  skipReason?: string;
  from?: string;
  to?: string;
  candidates?: number;
  inserted?: number;
  truncated?: boolean;
  durationMs: number;
}

/**
 * Daily D1-only gap fill for `transfer_events` (no FUB). Gated by
 * `TE_BACKFILL_SCHEDULED_ENABLED=true` and skipped when `ENVIRONMENT=development`.
 */
export async function runScheduledTeBackfill(env: Env): Promise<ScheduledTeBackfillLogPayload> {
  const started = Date.now();
  const base: Omit<ScheduledTeBackfillLogPayload, "skipped" | "durationMs"> = {
    job: "te_backfill_scheduled",
    cron: CRON_TE_BACKFILL_DAILY,
  };

  if (env.ENVIRONMENT === "development") {
    const payload: ScheduledTeBackfillLogPayload = {
      ...base,
      skipped: true,
      skipReason: "ENVIRONMENT=development",
      durationMs: Date.now() - started,
    };
    console.log(JSON.stringify(payload));
    return payload;
  }

  if (env.TE_BACKFILL_SCHEDULED_ENABLED !== "true") {
    const payload: ScheduledTeBackfillLogPayload = {
      ...base,
      skipped: true,
      skipReason: "TE_BACKFILL_SCHEDULED_ENABLED!=true",
      durationMs: Date.now() - started,
    };
    console.log(JSON.stringify(payload));
    return payload;
  }

  const windowDays = parsePositiveInt(env.TE_BACKFILL_WINDOW_DAYS, 35);
  const maxInserts = parsePositiveInt(env.TE_BACKFILL_MAX_INSERTS_PER_RUN, 400);
  const toMs = Date.now();
  const fromMs = toMs - windowDays * 24 * 60 * 60 * 1000;
  const toIso = new Date(toMs).toISOString();
  const fromIso = new Date(fromMs).toISOString();

  try {
    const result = await backfillTransferEventsFromTagLog(env, {
      fromIso,
      toIso,
      dryRun: false,
      restrictToActiveIsaRoster: true,
      maxInserts,
    });
    const payload: ScheduledTeBackfillLogPayload = {
      ...base,
      skipped: false,
      from: result.from,
      to: result.to,
      candidates: result.candidates,
      inserted: result.inserted,
      truncated: result.truncated,
      durationMs: Date.now() - started,
    };
    console.log(JSON.stringify(payload));
    return payload;
  } catch (err) {
    const payload: ScheduledTeBackfillLogPayload = {
      ...base,
      skipped: false,
      from: fromIso,
      to: toIso,
      durationMs: Date.now() - started,
    };
    console.error(
      JSON.stringify({
        ...payload,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    throw err;
  }
}
