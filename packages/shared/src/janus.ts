/**
 * @file packages/shared/src/janus.ts
 * @purpose Janus Chrome-extension webhook ingest contract — frozen payload + agent/snapshot wire types.
 * @connections apps/api/src/janus/* (validator, repo, handlers), apps/web (future SPA consumer of /api/agents/*)
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * The Janus extension (`Project_Janus` repo, locked at v1.12.1) POSTs one
 * snapshot per ISA session to `POST /api/janus/sync`. The contract here is
 * **frozen** and mirrors the validator in `Project_Janus/dashboard-api/lib/`.
 * Do not loosen field types or add optional fields without a paired
 * extension-version bump — the receiver enforces every field below.
 *
 * Tag mapping (`leads.*` and `log[].rawTag`) reuses {@link ../tags.js}'s
 * canonical strings (e.g. `ISA-VIEWED`, `ISA_TRANSFER_SUCCESSFUL`).
 */

/**
 * Allowed values for `JanusSyncPayload.log[].action`. Distinct from the
 * canonical `ISA_TAGS` enum so the extension can ship human-readable labels
 * without forcing the SPA to translate FUB tag strings on the wire.
 */
export const JANUS_LOG_ACTIONS = [
  "Viewed",
  "Working",
  "Recycle",
  "Transfer OK",
  "Agent Busy",
  "Failed",
  "Handoff",
] as const;

export type JanusLogAction = (typeof JANUS_LOG_ACTIONS)[number];

/** Allowed values for `JanusSyncPayload.status`. */
export const JANUS_SESSION_STATUSES = [
  "not_started",
  "active",
  "paused",
] as const;

export type JanusSessionStatus = (typeof JANUS_SESSION_STATUSES)[number];

/**
 * Per-tag lead counters mirrored on each snapshot. All seven keys are
 * required and must be non-negative integers; the extension already
 * pre-aggregates these from the FUB ISA tag map.
 */
export interface JanusLeadCounts {
  /** ISA-VIEWED */
  viewed: number;
  /** ISA-WORKING */
  working: number;
  /** ISA-RECYCLE */
  recycled: number;
  /** ISA_TRANSFER_SUCCESSFUL */
  transferOk: number;
  /** ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE */
  agentBusy: number;
  /** ISA_TRANSFER_UNSUCCESSFUL */
  transferFailed: number;
  /** ISA-HANDOFF */
  handoff: number;
}

/** One row in the recent-activity log appended by the extension. */
export interface JanusLogEntry {
  /** Unix milliseconds (extension clock). */
  time: number;
  /** May be the literal string "Unknown". */
  leadName: string;
  /** FUB person id, transmitted as a string by the extension. */
  leadId: string;
  action: JanusLogAction;
  /** Raw FUB ISA tag string (e.g. "ISA-WORKING"). Always non-empty. */
  rawTag: string;
}

/**
 * Full POST body for `POST /api/janus/sync`. Frozen at extension v1.12.1.
 *
 * @remarks
 * Numeric fields are integers (no fractional values). `connectRate` and
 * `transferRate` are bounded 0–100. `log` is capped at 15 entries by the
 * extension and must be honored by the receiver.
 */
export interface JanusSyncPayload {
  /** FUB org slug hint; not used for authentication. Non-empty string. */
  subdomain: string;
  /** Unix milliseconds when the extension built the payload. */
  syncTimestamp: number;
  status: JanusSessionStatus;
  elapsedMs: number;
  totalTouched: number;
  /** working+recycled+transferOk+agentBusy+transferFailed+handoff. */
  dials: number;
  /** transferOk + handoff. */
  transfers: number;
  /** Mirrors `leads.recycled`. */
  recycled: number;
  /** Mirrors `leads.agentBusy`. */
  agentBusy: number;
  /** Mirrors `leads.transferFailed`. */
  transferFailed: number;
  /** 0..100. */
  connectRate: number;
  /** 0..100. */
  transferRate: number;
  dialsPerHour: number;
  leads: JanusLeadCounts;
  /** Newest first; extension truncates to <=15. */
  log: JanusLogEntry[];
}

/**
 * Operator-facing agent record returned by admin endpoints. `tokenPrefix`
 * is the **first 12 characters** of the most-recent active key plaintext
 * (also persisted on the key row), suitable for "match this prefix" UX.
 * The full plaintext token is **only** returned by create/rotate.
 */
export interface JanusAgentPublic {
  id: string;
  name: string;
  subdomain: string | null;
  status: "active" | "revoked";
  tokenPrefix: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  latestSyncTimestamp: number | null;
  /** Total dials across snapshots whose `received_at` falls in today (server UTC). */
  dialsToday: number | null;
}

/**
 * Compact "live tile" projection for `GET /api/agents/live`. Mirrors the
 * extension's metrics shape so a Recharts/SPA consumer can render without
 * re-coercing strings.
 */
export interface JanusAgentLive {
  agentId: string;
  name: string;
  subdomain: string;
  status: JanusSessionStatus;
  syncTimestamp: number;
  receivedAt: string;
  lastSeenAt: string | null;
  elapsedMs: number;
  totalTouched: number;
  dials: number;
  transfers: number;
  recycled: number;
  agentBusy: number;
  transferFailed: number;
  connectRate: number;
  transferRate: number;
  dialsPerHour: number;
  leads: JanusLeadCounts;
  /** Latest log entries (extension already capped at 15, newest first). */
  log: JanusLogEntry[];
}
