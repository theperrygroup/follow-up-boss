/**
 * @file apps/api/src/janus/validate.ts
 * @purpose Hand-rolled validator for the frozen Janus extension v1.12.1 sync payload.
 * @connections apps/api/src/janus/sync.ts, packages/shared/src/janus.ts (`JanusSyncPayload`)
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * Single source of validation truth — `sync.ts` does **not** re-check
 * fields. The validator is hand-rolled to avoid pulling in Zod (the
 * project does not currently use it); each field is checked in one place
 * with an explicit failure message. Mirrors
 * `Project_Janus/dashboard-api/lib/validate-payload.mjs` behavior.
 */

import {
  JANUS_LOG_ACTIONS,
  JANUS_SESSION_STATUSES,
  type JanusLogAction,
  type JanusLogEntry,
  type JanusSessionStatus,
  type JanusSyncPayload,
} from "@fub-isa/shared/janus";

/** Maximum entries the extension is allowed to send in `log` (frozen). */
export const JANUS_LOG_MAX_ENTRIES = 15;

/** Maximum body size accepted before JSON parsing (32 KiB). */
export const JANUS_MAX_BODY_BYTES = 32 * 1024;

export type JanusValidationResult =
  | { ok: true; value: JanusSyncPayload }
  | { ok: false; details: string[] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isPercentInt(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

const LOG_ACTION_SET: ReadonlySet<JanusLogAction> = new Set(JANUS_LOG_ACTIONS);
const STATUS_SET: ReadonlySet<JanusSessionStatus> = new Set(
  JANUS_SESSION_STATUSES,
);

const REQUIRED_LEAD_KEYS = [
  "viewed",
  "working",
  "recycled",
  "transferOk",
  "agentBusy",
  "transferFailed",
  "handoff",
] as const;

function validateLeads(
  raw: unknown,
  details: string[],
): JanusSyncPayload["leads"] | null {
  if (!isPlainObject(raw)) {
    details.push("leads must be an object");
    return null;
  }
  let ok = true;
  for (const key of REQUIRED_LEAD_KEYS) {
    if (!isNonNegInt(raw[key])) {
      details.push(`leads.${key} must be a non-negative integer`);
      ok = false;
    }
  }
  if (!ok) return null;
  return {
    viewed: raw.viewed as number,
    working: raw.working as number,
    recycled: raw.recycled as number,
    transferOk: raw.transferOk as number,
    agentBusy: raw.agentBusy as number,
    transferFailed: raw.transferFailed as number,
    handoff: raw.handoff as number,
  };
}

function validateLogEntry(
  raw: unknown,
  index: number,
  details: string[],
): JanusLogEntry | null {
  if (!isPlainObject(raw)) {
    details.push(`log[${index}] must be an object`);
    return null;
  }
  let ok = true;
  if (!isFiniteNumber(raw.time)) {
    details.push(`log[${index}].time must be a finite number`);
    ok = false;
  }
  if (typeof raw.leadName !== "string") {
    details.push(`log[${index}].leadName must be a string`);
    ok = false;
  }
  if (typeof raw.leadId !== "string") {
    details.push(`log[${index}].leadId must be a string`);
    ok = false;
  }
  if (typeof raw.action !== "string" || !LOG_ACTION_SET.has(raw.action as JanusLogAction)) {
    details.push(
      `log[${index}].action must be one of: ${JANUS_LOG_ACTIONS.join(", ")}`,
    );
    ok = false;
  }
  if (!isNonEmptyString(raw.rawTag)) {
    details.push(`log[${index}].rawTag must be a non-empty string`);
    ok = false;
  }
  if (!ok) return null;
  return {
    time: raw.time as number,
    leadName: raw.leadName as string,
    leadId: raw.leadId as string,
    action: raw.action as JanusLogAction,
    rawTag: raw.rawTag as string,
  };
}

/**
 * Validates a parsed JSON body against the frozen v1.12.1 contract.
 * Returns either the typed `JanusSyncPayload` (success) or a list of
 * human-readable failure messages. The first message is what gets
 * persisted to `janus_sync_log.error` (no PII).
 */
export function validateJanusSyncPayload(raw: unknown): JanusValidationResult {
  const details: string[] = [];

  if (!isPlainObject(raw)) {
    return { ok: false, details: ["body must be a JSON object"] };
  }

  if (!isNonEmptyString(raw.subdomain)) {
    details.push("subdomain must be a non-empty string");
  }
  if (!isFiniteNumber(raw.syncTimestamp)) {
    details.push("syncTimestamp must be a finite number (unix ms)");
  }
  if (
    typeof raw.status !== "string" ||
    !STATUS_SET.has(raw.status as JanusSessionStatus)
  ) {
    details.push(
      `status must be one of: ${JANUS_SESSION_STATUSES.join(", ")}`,
    );
  }

  const intFields = [
    "elapsedMs",
    "totalTouched",
    "dials",
    "transfers",
    "recycled",
    "agentBusy",
    "transferFailed",
    "dialsPerHour",
  ] as const;
  for (const f of intFields) {
    if (!isNonNegInt(raw[f])) {
      details.push(`${f} must be a non-negative integer`);
    }
  }

  if (!isPercentInt(raw.connectRate)) {
    details.push("connectRate must be an integer in [0, 100]");
  }
  if (!isPercentInt(raw.transferRate)) {
    details.push("transferRate must be an integer in [0, 100]");
  }

  const leads = validateLeads(raw.leads, details);

  let log: JanusLogEntry[] | null = null;
  if (!Array.isArray(raw.log)) {
    details.push("log must be an array");
  } else if (raw.log.length > JANUS_LOG_MAX_ENTRIES) {
    details.push(`log must contain at most ${JANUS_LOG_MAX_ENTRIES} entries`);
  } else {
    log = [];
    for (let i = 0; i < raw.log.length; i++) {
      const entry = validateLogEntry(raw.log[i], i, details);
      if (entry !== null) log.push(entry);
    }
  }

  if (details.length > 0 || leads === null || log === null) {
    return { ok: false, details };
  }

  return {
    ok: true,
    value: {
      subdomain: raw.subdomain as string,
      syncTimestamp: raw.syncTimestamp as number,
      status: raw.status as JanusSessionStatus,
      elapsedMs: raw.elapsedMs as number,
      totalTouched: raw.totalTouched as number,
      dials: raw.dials as number,
      transfers: raw.transfers as number,
      recycled: raw.recycled as number,
      agentBusy: raw.agentBusy as number,
      transferFailed: raw.transferFailed as number,
      connectRate: raw.connectRate as number,
      transferRate: raw.transferRate as number,
      dialsPerHour: raw.dialsPerHour as number,
      leads,
      log,
    },
  };
}
