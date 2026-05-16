/**
 * @file apps/api/src/services/receiving-agent-resolve.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Tiered receiving-agent resolution (shared by receiving-agent leaderboard
 * and handoff agent work-back). Mirrors the proven leaderboard semantics.
 */

export type ReceivingAttributionTier =
  | "confirmed"
  | "snapshot"
  | "inferred"
  | "unresolved";

export interface TransferEventAnchor {
  transferred_to_agent_id: number | null;
  lead_snapshot_json: string;
}

export interface LeadAssignmentRow {
  assigned_user_id: number | null;
  changed_at: string;
}

export function parseSnapshotAssignee(jsonStr: string | null | undefined): number | null {
  if (jsonStr == null || jsonStr === "") return null;
  try {
    const o = JSON.parse(jsonStr) as { assignedUserId?: unknown };
    const id = o.assignedUserId;
    if (typeof id === "number" && Number.isFinite(id)) return id;
    return null;
  } catch {
    return null;
  }
}

/** FUB `assignedTo` display string on person snapshot (see `snapshotLead` in webhooks). */
export function parseSnapshotAssignedToDisplay(
  jsonStr: string | null | undefined,
): string | null {
  if (jsonStr == null || jsonStr === "") return null;
  try {
    const o = JSON.parse(jsonStr) as { assignedTo?: unknown };
    const s = o.assignedTo;
    if (typeof s === "string" && s.trim().length > 0) return s.trim();
    return null;
  } catch {
    return null;
  }
}

/**
 * Live transfer path: prefer resolved agent on TE, else snapshot assignee
 * (when ≠ ISA), else current lead assignee when ≠ ISA.
 */
export function resolveLiveReceivingAgent(
  isaUserId: number | null,
  te: TransferEventAnchor | null,
  leadAssignee: number | null,
): { agentId: number | null; tier: ReceivingAttributionTier } {
  if (te?.transferred_to_agent_id != null) {
    return { agentId: te.transferred_to_agent_id, tier: "confirmed" };
  }
  if (te != null) {
    const snap = parseSnapshotAssignee(te.lead_snapshot_json);
    if (snap != null && snap !== isaUserId) {
      return { agentId: snap, tier: "snapshot" };
    }
  }
  if (leadAssignee != null && leadAssignee !== isaUserId) {
    return { agentId: leadAssignee, tier: "inferred" };
  }
  return { agentId: null, tier: "unresolved" };
}

/**
 * Handoff path: first assignment within window after entry; else lead assignee
 * when it differs from credited ISA (same inferred tier as live).
 */
export function resolveHandoffReceivingAgent(
  isaUserId: number | null,
  entryAt: string,
  las: LeadAssignmentRow[],
  leadAssignee: number | null,
  handoffAssignmentWindowMs: number,
): { agentId: number | null; tier: ReceivingAttributionTier } {
  const entryMs = Date.parse(entryAt);
  const entryAtSafe = Number.isFinite(entryMs) ? entryMs : 0;

  for (const la of las) {
    const t = Date.parse(la.changed_at);
    if (!Number.isFinite(t) || t < entryAtSafe || la.assigned_user_id == null) {
      continue;
    }
    if (t - entryAtSafe > handoffAssignmentWindowMs) continue;
    return { agentId: la.assigned_user_id, tier: "confirmed" };
  }

  if (leadAssignee != null && leadAssignee !== isaUserId) {
    return { agentId: leadAssignee, tier: "inferred" };
  }
  return { agentId: null, tier: "unresolved" };
}

export function resolveReceivingAgentForWorkback(
  entryKind: "live" | "handoff",
  isaUserId: number | null,
  entryAt: string,
  teAnchor: TransferEventAnchor | null,
  las: LeadAssignmentRow[],
  leadAssignee: number | null,
  handoffAssignmentWindowMs: number,
): { agentId: number | null; tier: ReceivingAttributionTier } {
  if (entryKind === "live") {
    return resolveLiveReceivingAgent(isaUserId, teAnchor, leadAssignee);
  }
  return resolveHandoffReceivingAgent(
    isaUserId,
    entryAt,
    las,
    leadAssignee,
    handoffAssignmentWindowMs,
  );
}
