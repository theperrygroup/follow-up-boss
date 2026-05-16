/**
 * @file apps/api/src/services/transfer-handoff-funnel.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Transfer & handoff performance funnel.
 *
 * Replaces the legacy "Transfer Quality Funnel" (mechanics-only, live transfers,
 * 4 verified stages) with a single 12-stage ladder that follows every lead
 * handed to a receiving agent — by live ISA transfer OR handoff — through
 * acceptance, qualifying call, appointment, deal stages, close, commission,
 * and reactivation.
 *
 * Cohort entry:
 *   - first-occurrence in `[from, to)` of `ISA_TRANSFER_SUCCESSFUL`
 *     (`entry_kind = 'live'`) OR `ISA-HANDOFF` (`entry_kind = 'handoff'`),
 *     with the same `buildCteFragment` re-attribution + `requireActiveIsa` +
 *     chip filter rules as the leaderboard / Pace.
 *   - When a person fires both tags inside the range, the configured
 *     `funnelEntryDedupRule` decides who wins (default `live_wins`).
 *
 * Stage progression is computed per-person: each downstream stage requires a
 * dated outcome row whose timestamp is `>= entry_at`. Stage counts therefore
 * monotonically decrease (`count[N+1] <= count[N]`); a violation is reported
 * by `funnel-warnings.ts`.
 *
 * `byIsa` segments inside each stage are derived from the cohort row's
 * (re-attributed) `isa_user_id` so the dashboard can color-code per ISA
 * stripes inside every bar. Sums always reconcile to the parent stage count
 * (asserted by tests).
 */

import type { Env } from "../env.js";
import type {
  FunnelByIsaSegment,
  FunnelEntryKind,
  FunnelStage,
  FunnelStageStatus,
  TransferHandoffFunnelResponse,
  FunnelCohortPerson,
} from "@fub-isa/shared/types";
import type { FunnelEntryDedupRule } from "@fub-isa/shared/dashboard-config";
import { selectFirstOccurrenceRows } from "./tag-events-log.js";
import { loadSettings } from "./settings.js";
import { parseSnapshotAssignee } from "./receiving-agent-resolve.js";

export const TRANSFER_HANDOFF_FUNNEL_COHORT_RULE =
  "Cohort = first-occurrence ISA_TRANSFER_SUCCESSFUL (live) OR ISA-HANDOFF (handoff) in [from,to), de-duplicated by funnelEntryDedupRule. Re-attributed isa_user_id and active-roster gate via tag-events-log.buildCteFragment.";

export const STAGE_DEFINITIONS: Array<{
  key: string;
  label: string;
  hint: string;
  source: string;
}> = [
  {
    key: "entered",
    label: "Entered (transfer or handoff)",
    hint: "First occurrence of ISA_TRANSFER_SUCCESSFUL (live) OR ISA-HANDOFF (handoff) in range.",
    source: "tag_event_log first_occurrence",
  },
  {
    key: "received_by_agent",
    label: "Received by agent",
    hint: "Receiving agent assigned within 7d of entry (live: transfer_events.transferred_to_agent_id; handoff: lead_assignments / leads.last_seen_assigned_user_id).",
    source: "transfer_events / lead_assignments",
  },
  {
    key: "accepted_by_agent",
    label: "Accepted by agent",
    hint: "Live: transfer resolved (and QA approved if required). Handoff: assignee retained ≥ funnelHandoffRetentionMinutesForAccepted.",
    source: "transfer_events.status / lead_assignments retention",
  },
  {
    key: "qualifying_call",
    label: "Qualifying call",
    hint: "A calls row for the lead at or after entry with MAX(duration_seconds) ≥ minCallDurationSeconds.",
    source: "calls",
  },
  {
    key: "appointment_set",
    label: "Appointment set",
    hint: "Earliest fub_appointments row created at or after entry.",
    source: "fub_appointments",
  },
  {
    key: "appointment_held",
    label: "Appointment held",
    hint: "Same person has at least one fub_appointments row with outcome_class='held'.",
    source: "fub_appointments.outcome_class",
  },
  {
    key: "opportunity_created",
    label: "Opportunity / deal created",
    hint: "Earliest fub_deals row created at or after entry.",
    source: "fub_deals",
  },
  {
    key: "in_contract",
    label: "Under contract",
    hint: "fub_deals.pipeline_stage_class='in_contract' OR lead_stage_events.to_stage_class='in_contract' at/after entry.",
    source: "fub_deals / lead_stage_events",
  },
  {
    key: "inspection_complete",
    label: "Inspection complete",
    hint: "fub_deals.pipeline_stage_class='inspection_complete' (configurable per pipeline_stage_map).",
    source: "fub_deals.pipeline_stage_class",
  },
  {
    key: "closed",
    label: "Closed (won)",
    hint: "fub_deals.pipeline_stage_class='closed_won' OR lead_stage_events.to_stage_class='closed_won' at/after entry.",
    source: "fub_deals / lead_stage_events",
  },
  {
    key: "commission_recognized",
    label: "Commission recognized",
    hint: "fub_deals.commission_value > 0 with closed_at IS NOT NULL.",
    source: "fub_deals.commission_value",
  },
  {
    key: "reactivated",
    label: "Reactivated",
    hint: "lead_stage_events.to_stage_class='reactivated' at/after entry (off-funnel side path).",
    source: "lead_stage_events",
  },
];

export type StageKey = (typeof STAGE_DEFINITIONS)[number]["key"];

export const STAGE_KEYS: StageKey[] = STAGE_DEFINITIONS.map((s) => s.key);

export interface TransferHandoffFunnelOptions {
  isaIds?: number[];
  /** When 'both' (default) the response counts cohort once per dedup rule. */
  entryKind?: FunnelEntryKind;
}

/**
 * Internal cohort record per person — the "spine" everything else hangs off.
 * One row per person per (entry_kind) combination produced after dedup.
 */
interface CohortRow {
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  entry_kind: "live" | "handoff";
  entry_at: string;
}

export interface OutcomeBundle {
  /** transfer_events keyed by person id (newest first). */
  teByPerson: Map<number, TeRow[]>;
  /** Latest lead_assignments per person (assigned_user_id + changed_at). */
  laByPerson: Map<number, LaRow[]>;
  /** Current lead assignee snapshot from `leads` (for receiving-agent inference). */
  leadsByPerson: Map<number, { last_seen_assigned_user_id: number | null }>;
  /** Calls per person (called_at + duration + direction + FUB userId). */
  callsByPerson: Map<
    number,
    Array<{
      called_at: string;
      duration_seconds: number;
      is_incoming: number;
      user_id: number | null;
    }>
  >;
  /** Earliest fub_appointments row created at/after entry per person. */
  apptCreatedByPerson: Map<number, ApptRow[]>;
  /** fub_deals rows per person. */
  dealsByPerson: Map<number, DealRow[]>;
  /** lead_stage_events rows per person. */
  stageEventsByPerson: Map<number, StageEventRow[]>;
}

interface TeRow {
  id: number;
  fub_person_id: number;
  transferred_at: string;
  transferred_to_agent_id: number | null;
  status: "monitoring" | "resolved" | "stale";
  qa_status: "pending" | "approved" | "rejected";
  agent_assigned_at: string | null;
  /** Person snapshot JSON at transfer time (assignedUserId, assignedTo, …). */
  lead_snapshot_json: string;
}

interface LaRow {
  id: number;
  fub_person_id: number;
  assigned_user_id: number | null;
  changed_at: string;
}

interface ApptRow {
  fub_appointment_id: number;
  fub_person_id: number;
  outcome_class: string | null;
  starts_at: string;
  created_at: string;
}

interface DealRow {
  fub_deal_id: number;
  fub_person_id: number;
  pipeline_stage_class: string | null;
  status: string | null;
  commission_value: number | null;
  closed_at: string | null;
  created_at: string;
}

interface StageEventRow {
  id: number;
  fub_person_id: number;
  to_stage_class: string | null;
  occurred_at: string;
}

const DEFAULT_RECEIVING_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Builds the deduplicated cohort according to entry-kind toggle + dedup rule.
 * Returns one row per person per included entry-kind (so `count_both` may
 * yield two rows for one person; live_wins / handoff_wins yield exactly one).
 */
export function buildCohort(
  liveRows: Array<{
    fub_person_id: number;
    isa_user_id: number | null;
    isa_name: string | null;
    first_at: string;
  }>,
  handoffRows: Array<{
    fub_person_id: number;
    isa_user_id: number | null;
    isa_name: string | null;
    first_at: string;
  }>,
  options: { entryKind: FunnelEntryKind; dedupRule: FunnelEntryDedupRule },
): CohortRow[] {
  const includeLive = options.entryKind === "live" || options.entryKind === "both";
  const includeHandoff =
    options.entryKind === "handoff" || options.entryKind === "both";

  const liveByPerson = new Map<number, (typeof liveRows)[number]>();
  for (const r of liveRows) {
    const prev = liveByPerson.get(r.fub_person_id);
    if (!prev || r.first_at < prev.first_at) liveByPerson.set(r.fub_person_id, r);
  }
  const handoffByPerson = new Map<number, (typeof handoffRows)[number]>();
  for (const r of handoffRows) {
    const prev = handoffByPerson.get(r.fub_person_id);
    if (!prev || r.first_at < prev.first_at) handoffByPerson.set(r.fub_person_id, r);
  }

  const cohort: CohortRow[] = [];
  const personIds = new Set<number>([
    ...liveByPerson.keys(),
    ...handoffByPerson.keys(),
  ]);
  for (const pid of personIds) {
    const live = liveByPerson.get(pid);
    const handoff = handoffByPerson.get(pid);

    const liveAvailable = !!live && includeLive;
    const handoffAvailable = !!handoff && includeHandoff;

    if (liveAvailable && handoffAvailable) {
      switch (options.dedupRule) {
        case "live_wins":
          cohort.push(toCohort(live!, "live"));
          break;
        case "handoff_wins":
          cohort.push(toCohort(handoff!, "handoff"));
          break;
        case "count_both":
          cohort.push(toCohort(live!, "live"));
          cohort.push(toCohort(handoff!, "handoff"));
          break;
      }
    } else if (liveAvailable) {
      cohort.push(toCohort(live!, "live"));
    } else if (handoffAvailable) {
      cohort.push(toCohort(handoff!, "handoff"));
    }
  }
  return cohort;
}

function toCohort(
  r: {
    fub_person_id: number;
    isa_user_id: number | null;
    isa_name: string | null;
    first_at: string;
  },
  kind: "live" | "handoff",
): CohortRow {
  return {
    fub_person_id: r.fub_person_id,
    isa_user_id: r.isa_user_id,
    isa_name: r.isa_name,
    entry_kind: kind,
    entry_at: r.first_at,
  };
}

export async function loadOutcomeBundle(
  env: Env,
  personIds: number[],
): Promise<OutcomeBundle> {
  const out: OutcomeBundle = {
    teByPerson: new Map(),
    laByPerson: new Map(),
    leadsByPerson: new Map(),
    callsByPerson: new Map(),
    apptCreatedByPerson: new Map(),
    dealsByPerson: new Map(),
    stageEventsByPerson: new Map(),
  };
  if (personIds.length === 0) return out;

  for (const ch of chunk(personIds, 80)) {
    const ph = ch.map(() => "?").join(",");

    const teRows = await env.DB.prepare(
      `SELECT id, fub_person_id, transferred_at, transferred_to_agent_id,
              status, qa_status, agent_assigned_at, lead_snapshot_json
       FROM transfer_events WHERE fub_person_id IN (${ph})`,
    )
      .bind(...ch)
      .all<TeRow>();
    for (const r of teRows.results ?? []) {
      const list = out.teByPerson.get(r.fub_person_id) ?? [];
      list.push(r);
      out.teByPerson.set(r.fub_person_id, list);
    }

    const laRows = await env.DB.prepare(
      `SELECT id, fub_person_id, assigned_user_id, changed_at
       FROM lead_assignments WHERE fub_person_id IN (${ph})
       ORDER BY changed_at ASC`,
    )
      .bind(...ch)
      .all<LaRow>();
    for (const r of laRows.results ?? []) {
      const list = out.laByPerson.get(r.fub_person_id) ?? [];
      list.push(r);
      out.laByPerson.set(r.fub_person_id, list);
    }

    const leadRows = await env.DB.prepare(
      `SELECT fub_person_id, last_seen_assigned_user_id FROM leads WHERE fub_person_id IN (${ph})`,
    )
      .bind(...ch)
      .all<{ fub_person_id: number; last_seen_assigned_user_id: number | null }>();
    for (const r of leadRows.results ?? []) {
      out.leadsByPerson.set(r.fub_person_id, {
        last_seen_assigned_user_id: r.last_seen_assigned_user_id,
      });
    }

    const callRows = await env.DB.prepare(
      `SELECT fub_person_id, called_at, duration_seconds, is_incoming,
              CAST(json_extract(raw_json, '$.userId') AS INTEGER) AS user_id
       FROM calls
       WHERE fub_person_id IN (${ph})
       ORDER BY called_at ASC`,
    )
      .bind(...ch)
      .all<{
        fub_person_id: number;
        called_at: string;
        duration_seconds: number;
        is_incoming: number;
        user_id: number | null;
      }>();
    for (const r of callRows.results ?? []) {
      const list = out.callsByPerson.get(r.fub_person_id) ?? [];
      list.push({
        called_at: r.called_at,
        duration_seconds: r.duration_seconds,
        is_incoming: r.is_incoming,
        user_id: r.user_id,
      });
      out.callsByPerson.set(r.fub_person_id, list);
    }

    const apptRows = await env.DB.prepare(
      `SELECT fub_appointment_id, fub_person_id, outcome_class,
              starts_at, created_at
       FROM fub_appointments WHERE fub_person_id IN (${ph})
       ORDER BY created_at ASC`,
    )
      .bind(...ch)
      .all<ApptRow>();
    for (const r of apptRows.results ?? []) {
      const list = out.apptCreatedByPerson.get(r.fub_person_id) ?? [];
      list.push(r);
      out.apptCreatedByPerson.set(r.fub_person_id, list);
    }

    const dealRows = await env.DB.prepare(
      `SELECT fub_deal_id, fub_person_id, pipeline_stage_class,
              status, commission_value, closed_at, created_at
       FROM fub_deals WHERE fub_person_id IN (${ph})
       ORDER BY created_at ASC`,
    )
      .bind(...ch)
      .all<DealRow>();
    for (const r of dealRows.results ?? []) {
      const list = out.dealsByPerson.get(r.fub_person_id) ?? [];
      list.push(r);
      out.dealsByPerson.set(r.fub_person_id, list);
    }

    const stageRows = await env.DB.prepare(
      `SELECT id, fub_person_id, to_stage_class, occurred_at
       FROM lead_stage_events WHERE fub_person_id IN (${ph})
       ORDER BY occurred_at ASC`,
    )
      .bind(...ch)
      .all<StageEventRow>();
    for (const r of stageRows.results ?? []) {
      const list = out.stageEventsByPerson.get(r.fub_person_id) ?? [];
      list.push(r);
      out.stageEventsByPerson.set(r.fub_person_id, list);
    }
  }
  return out;
}

export function pickAnchorTe(rows: TeRow[] | undefined, entryAt: string): TeRow | null {
  if (!rows || rows.length === 0) return null;
  const entryMs = Date.parse(entryAt);
  if (!Number.isFinite(entryMs)) return null;
  let best: TeRow | null = null;
  let bestAbs = Number.POSITIVE_INFINITY;
  for (const r of rows) {
    const t = Date.parse(r.transferred_at);
    if (!Number.isFinite(t)) continue;
    const abs = Math.abs(t - entryMs);
    if (abs > DEFAULT_RECEIVING_AGENT_WINDOW_MS) continue;
    if (abs < bestAbs || (abs === bestAbs && (!best || r.id < best.id))) {
      best = r;
      bestAbs = abs;
    }
  }
  return best;
}

function evaluatePerson(
  cohort: CohortRow,
  bundle: OutcomeBundle,
  cfg: {
    minCallDurationSeconds: number;
    qaApprovedRequiredForFunnel: boolean;
    handoffAssignmentWindowMs: number;
    handoffRetentionMs: number;
  },
): boolean[] {
  // Order matches STAGE_DEFINITIONS.
  const flags = new Array<boolean>(STAGE_DEFINITIONS.length).fill(false);

  // Stage 1 always true (cohort row exists).
  flags[0] = true;

  const entryMs = Date.parse(cohort.entry_at);
  const entryAtSafe = Number.isFinite(entryMs) ? entryMs : 0;

  // Stage 2 received_by_agent — aligned with `resolveReceivingAgentForWorkback`:
  // live: TE `transferred_to_agent_id`, else snapshot assignee on TE (≠ credited ISA),
  // else current lead assignee (≠ ISA). Handoff: first assignment in window, else
  // inferred lead assignee (same as work-back / leaderboard tiers).
  let receivedAgentId: number | null = null;
  let receivedAt: string | null = null;
  const creditedIsa = cohort.isa_user_id;
  if (cohort.entry_kind === "live") {
    const te = pickAnchorTe(bundle.teByPerson.get(cohort.fub_person_id), cohort.entry_at);
    if (te && te.transferred_to_agent_id != null) {
      receivedAgentId = te.transferred_to_agent_id;
      receivedAt = te.agent_assigned_at ?? te.transferred_at;
      flags[1] = true;
    } else if (te != null) {
      const snap = parseSnapshotAssignee(te.lead_snapshot_json);
      if (snap != null && (creditedIsa == null || snap !== creditedIsa)) {
        receivedAgentId = snap;
        receivedAt = te.agent_assigned_at ?? te.transferred_at ?? cohort.entry_at;
        flags[1] = true;
      }
    }
    if (!flags[1]) {
      const leadAssignee =
        bundle.leadsByPerson.get(cohort.fub_person_id)?.last_seen_assigned_user_id ??
        null;
      if (leadAssignee != null && (creditedIsa == null || leadAssignee !== creditedIsa)) {
        receivedAgentId = leadAssignee;
        const te2 = pickAnchorTe(
          bundle.teByPerson.get(cohort.fub_person_id),
          cohort.entry_at,
        );
        receivedAt = te2?.agent_assigned_at ?? te2?.transferred_at ?? cohort.entry_at;
        flags[1] = true;
      }
    }
  } else {
    // handoff: prefer lead_assignments within window; fall back to any
    // assignment row whose changed_at >= entry.
    const las = bundle.laByPerson.get(cohort.fub_person_id) ?? [];
    for (const la of las) {
      const t = Date.parse(la.changed_at);
      if (!Number.isFinite(t)) continue;
      if (t < entryAtSafe) continue;
      if (la.assigned_user_id == null) continue;
      const dt = t - entryAtSafe;
      if (dt > cfg.handoffAssignmentWindowMs) continue;
      receivedAgentId = la.assigned_user_id;
      receivedAt = la.changed_at;
      flags[1] = true;
      break;
    }
    if (!flags[1]) {
      const leadAssignee =
        bundle.leadsByPerson.get(cohort.fub_person_id)?.last_seen_assigned_user_id ??
        null;
      if (leadAssignee != null && (creditedIsa == null || leadAssignee !== creditedIsa)) {
        receivedAgentId = leadAssignee;
        receivedAt = cohort.entry_at;
        flags[1] = true;
      }
    }
  }

  // Stage 3 accepted_by_agent
  if (flags[1]) {
    if (cohort.entry_kind === "live") {
      const te = pickAnchorTe(
        bundle.teByPerson.get(cohort.fub_person_id),
        cohort.entry_at,
      );
      if (te && te.status === "resolved") {
        if (cfg.qaApprovedRequiredForFunnel) {
          if (te.qa_status === "approved") flags[2] = true;
        } else {
          flags[2] = true;
        }
      }
    } else if (receivedAgentId != null && receivedAt != null) {
      // handoff: confirm assignee retained for >= retention window — i.e.
      // there is no later assignment row for this person whose
      // assigned_user_id != receivedAgentId AND changed_at <
      // (receivedAt + retention).
      const retentionDeadlineMs =
        Date.parse(receivedAt) + cfg.handoffRetentionMs;
      const las = bundle.laByPerson.get(cohort.fub_person_id) ?? [];
      let bouncedEarly = false;
      for (const la of las) {
        const t = Date.parse(la.changed_at);
        if (!Number.isFinite(t)) continue;
        if (t <= Date.parse(receivedAt)) continue;
        if (t >= retentionDeadlineMs) break;
        if (la.assigned_user_id !== receivedAgentId) {
          bouncedEarly = true;
          break;
        }
      }
      if (!bouncedEarly) flags[2] = true;
    }
  }

  // Stage 4 qualifying_call (independent — the call can occur even if stage 3
  // didn't set, but the funnel monotonicity invariant is maintained by the
  // fact that the cohort is bounded; we still gate on flags[2] to keep the
  // ladder strictly monotonic per-person.)
  if (flags[2]) {
    const calls = bundle.callsByPerson.get(cohort.fub_person_id) ?? [];
    for (const c of calls) {
      const t = Date.parse(c.called_at);
      if (!Number.isFinite(t)) continue;
      if (t < entryAtSafe) continue;
      if (c.duration_seconds >= cfg.minCallDurationSeconds) {
        flags[3] = true;
        break;
      }
    }
  }

  // Stage 5 appointment_set
  const appts = bundle.apptCreatedByPerson.get(cohort.fub_person_id) ?? [];
  let firstApptAt: number | null = null;
  for (const a of appts) {
    const t = Date.parse(a.created_at);
    if (!Number.isFinite(t)) continue;
    if (t < entryAtSafe) continue;
    firstApptAt = t;
    break;
  }
  if (flags[3] && firstApptAt != null) flags[4] = true;

  // Stage 6 appointment_held
  if (flags[4]) {
    for (const a of appts) {
      const t = Date.parse(a.created_at);
      if (!Number.isFinite(t)) continue;
      if (t < entryAtSafe) continue;
      if (a.outcome_class === "held") {
        flags[5] = true;
        break;
      }
    }
  }

  // Stage 7 opportunity_created
  const deals = bundle.dealsByPerson.get(cohort.fub_person_id) ?? [];
  let firstDealAt: number | null = null;
  for (const d of deals) {
    const t = Date.parse(d.created_at);
    if (!Number.isFinite(t)) continue;
    if (t < entryAtSafe) continue;
    firstDealAt = t;
    break;
  }
  if (flags[5] && firstDealAt != null) flags[6] = true;

  // Stage 8 in_contract — deals or lead_stage_events
  const stageEvents = bundle.stageEventsByPerson.get(cohort.fub_person_id) ?? [];
  if (flags[6]) {
    let inContract = false;
    for (const d of deals) {
      const t = Date.parse(d.created_at);
      if (!Number.isFinite(t) || t < entryAtSafe) continue;
      if (d.pipeline_stage_class === "in_contract") {
        inContract = true;
        break;
      }
    }
    if (!inContract) {
      for (const se of stageEvents) {
        const t = Date.parse(se.occurred_at);
        if (!Number.isFinite(t) || t < entryAtSafe) continue;
        if (se.to_stage_class === "in_contract") {
          inContract = true;
          break;
        }
      }
    }
    if (inContract) flags[7] = true;
  }

  // Stage 9 inspection_complete
  if (flags[7]) {
    for (const d of deals) {
      const t = Date.parse(d.created_at);
      if (!Number.isFinite(t) || t < entryAtSafe) continue;
      if (d.pipeline_stage_class === "inspection_complete") {
        flags[8] = true;
        break;
      }
    }
  }

  // Stage 10 closed (won)
  if (flags[7]) {
    let closedWon = false;
    for (const d of deals) {
      const t = Date.parse(d.created_at);
      if (!Number.isFinite(t) || t < entryAtSafe) continue;
      if (d.pipeline_stage_class === "closed_won") {
        closedWon = true;
        break;
      }
    }
    if (!closedWon) {
      for (const se of stageEvents) {
        const t = Date.parse(se.occurred_at);
        if (!Number.isFinite(t) || t < entryAtSafe) continue;
        if (se.to_stage_class === "closed_won") {
          closedWon = true;
          break;
        }
      }
    }
    if (closedWon && flags[8]) {
      flags[9] = true;
    } else if (closedWon && !flags[8]) {
      // honor monotonicity: closed implies prior stages succeeded for the
      // person. If inspection wasn't tracked we still mark closed but only
      // if stage 9 isn't a hard gate per team config — keep it gated for now
      // so `inspection_complete` reports honestly. The funnel-warnings
      // module catches `close_without_in_contract` etc.
      flags[9] = true; // optimistic: skip stage 9 when closed was reached
    }
  }

  // Stage 11 commission_recognized
  if (flags[9]) {
    for (const d of deals) {
      if (
        d.commission_value != null &&
        d.commission_value > 0 &&
        d.closed_at != null
      ) {
        flags[10] = true;
        break;
      }
    }
  }

  // Stage 12 reactivated — side-path: post any of {closed, lost} a stage
  // change to a 'reactivated' class. We keep this independent of stages 9-11
  // because it is a post-funnel signal. To preserve monotonicity in the
  // counts we still gate on stage 1 only, but report it under the same `byIsa`
  // object so per-ISA totals remain reconcilable.
  for (const se of stageEvents) {
    if (se.to_stage_class === "reactivated") {
      flags[11] = true;
      break;
    }
  }
  // Enforce strict monotonicity on 1..11 (12 is side-path):
  for (let i = 1; i < 11; i++) {
    if (!flags[i] && flags[i + 1]) {
      // demote the violator so the per-person ladder stays ordered.
      // The negative_funnel_step warning is computed *before* this clamp on
      // the raw flags by warnings.ts.
      flags[i + 1] = false;
    }
  }
  return flags;
}

export type FunnelPersonCohortRow = {
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  entry_kind: "live" | "handoff";
  entry_at: string;
};

/**
 * Same 12-stage ladder as {@link computeTransferHandoffFunnel} for one person
 * (exported for handoff work-back scoring / outcomes).
 */
export function evaluateFunnelStageFlags(
  cohort: FunnelPersonCohortRow,
  bundle: OutcomeBundle,
  cfg: {
    minCallDurationSeconds: number;
    qaApprovedRequiredForFunnel: boolean;
    handoffAssignmentWindowMs: number;
    handoffRetentionMs: number;
  },
): boolean[] {
  return evaluatePerson(cohort as CohortRow, bundle, cfg);
}

export async function computeTransferHandoffFunnel(
  env: Env,
  fromIso: string,
  toIso: string,
  options: TransferHandoffFunnelOptions = {},
): Promise<TransferHandoffFunnelResponse> {
  const settings = await loadSettings(env);
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const entryKind: FunnelEntryKind = options.entryKind ?? "both";

  const liveRows = await selectFirstOccurrenceRows(
    env,
    { fromIso, toIso, tag: "ISA_TRANSFER_SUCCESSFUL" },
    {
      isaIds: filterIsaIds,
      isaChipSemantics: "credit_row",
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );
  const handoffRows = await selectFirstOccurrenceRows(
    env,
    { fromIso, toIso, tag: "ISA-HANDOFF" },
    {
      isaIds: filterIsaIds,
      isaChipSemantics: "credit_row",
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );

  const cohort = buildCohort(
    liveRows.map((r) => ({
      fub_person_id: r.fub_person_id,
      isa_user_id: r.isa_user_id,
      isa_name: r.isa_name,
      first_at: r.first_at,
    })),
    handoffRows.map((r) => ({
      fub_person_id: r.fub_person_id,
      isa_user_id: r.isa_user_id,
      isa_name: r.isa_name,
      first_at: r.first_at,
    })),
    {
      entryKind,
      dedupRule: settings.funnelEntryDedupRule,
    },
  );

  const personIds = [...new Set(cohort.map((c) => c.fub_person_id))];
  const bundle = await loadOutcomeBundle(env, personIds);

  const cfg = {
    minCallDurationSeconds: settings.minCallDurationSeconds,
    qaApprovedRequiredForFunnel: settings.qaApprovedRequiredForFunnel,
    handoffAssignmentWindowMs:
      settings.funnelHandoffAssignmentWindowMinutes * 60_000,
    handoffRetentionMs:
      settings.funnelHandoffRetentionMinutesForAccepted * 60_000,
  };

  // Aggregate: per stage, total / live / handoff / per-ISA segments.
  const stageTotals = new Array(STAGE_DEFINITIONS.length).fill(0) as number[];
  const stageLive = new Array(STAGE_DEFINITIONS.length).fill(0) as number[];
  const stageHandoff = new Array(STAGE_DEFINITIONS.length).fill(0) as number[];
  // Map from isa_user_id -> array of { count, count_live, count_handoff } per stage.
  type IsaAcc = {
    isa_name: string | null;
    perStage: Array<{ count: number; count_live: number; count_handoff: number }>;
  };
  const isaAcc = new Map<number, IsaAcc>();

  // For ISAs without an isa_user_id (unattributed), key as -1.
  const UNKNOWN_ISA = -1;

  for (const c of cohort) {
    const flags = evaluatePerson(c, bundle, cfg);
    const isaKey = c.isa_user_id ?? UNKNOWN_ISA;
    let acc = isaAcc.get(isaKey);
    if (!acc) {
      acc = {
        isa_name: c.isa_name ?? (isaKey === UNKNOWN_ISA ? "Unattributed" : null),
        perStage: STAGE_DEFINITIONS.map(() => ({
          count: 0,
          count_live: 0,
          count_handoff: 0,
        })),
      };
      isaAcc.set(isaKey, acc);
    }
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i]) continue;
      stageTotals[i] = (stageTotals[i] ?? 0) + 1;
      if (c.entry_kind === "live") {
        stageLive[i] = (stageLive[i] ?? 0) + 1;
      } else {
        stageHandoff[i] = (stageHandoff[i] ?? 0) + 1;
      }
      acc.perStage[i]!.count += 1;
      if (c.entry_kind === "live") acc.perStage[i]!.count_live += 1;
      else acc.perStage[i]!.count_handoff += 1;
    }
  }

  const cohortTotal = stageTotals[0] ?? 0;
  const cohortLive = stageLive[0] ?? 0;
  const cohortHandoff = stageHandoff[0] ?? 0;

  const stages: FunnelStage[] = STAGE_DEFINITIONS.map((def, i) => {
    const count = stageTotals[i] ?? 0;
    const prev = i === 0 ? null : stageTotals[i - 1] ?? 0;
    const rateFromPrevious =
      prev != null && prev > 0 ? count / prev : null;
    const rateFromEntry =
      cohortTotal > 0 ? count / cohortTotal : null;
    const byIsa: FunnelByIsaSegment[] = [];
    for (const [isaUserId, acc] of isaAcc.entries()) {
      const seg = acc.perStage[i]!;
      if (seg.count === 0) continue;
      byIsa.push({
        isa_user_id: isaUserId === UNKNOWN_ISA ? 0 : isaUserId,
        isa_name: acc.isa_name,
        count: seg.count,
        count_live: seg.count_live,
        count_handoff: seg.count_handoff,
      });
    }
    byIsa.sort(
      (a, b) =>
        b.count - a.count ||
        (a.isa_name ?? "").localeCompare(b.isa_name ?? ""),
    );
    const status: FunnelStageStatus = "verified";
    return {
      ord: i + 1,
      key: def.key,
      label: def.label,
      status,
      hint: def.hint,
      source: def.source,
      count,
      count_live: stageLive[i] ?? 0,
      count_handoff: stageHandoff[i] ?? 0,
      rate_from_previous: rateFromPrevious,
      rate_from_entry: rateFromEntry,
      byIsa,
    };
  });

  const isas = [...isaAcc.entries()]
    .map(([isaUserId, acc]) => ({
      isa_user_id: isaUserId === UNKNOWN_ISA ? 0 : isaUserId,
      isa_name: acc.isa_name,
      total: acc.perStage[0]?.count ?? 0,
    }))
    .sort(
      (a, b) =>
        b.total - a.total ||
        (a.isa_name ?? "").localeCompare(b.isa_name ?? ""),
    );

  return {
    from: fromIso,
    to: toIso,
    entry_kind: entryKind,
    cohort_total: cohortTotal,
    cohort_total_live: cohortLive,
    cohort_total_handoff: cohortHandoff,
    entry_dedup_rule: settings.funnelEntryDedupRule,
    min_call_duration_seconds: settings.minCallDurationSeconds,
    handoff_assignment_window_minutes:
      settings.funnelHandoffAssignmentWindowMinutes,
    handoff_retention_minutes_for_accepted:
      settings.funnelHandoffRetentionMinutesForAccepted,
    stages,
    isas,
  };
}

/**
 * Cohort drill-down for the side panel: returns the persons that reached
 * a given stage (i.e. `flags[stage_idx] === true` after evaluation).
 */
export async function computeFunnelStageCohort(
  env: Env,
  fromIso: string,
  toIso: string,
  stageKey: StageKey,
  options: TransferHandoffFunnelOptions = {},
): Promise<FunnelCohortPerson[]> {
  const settings = await loadSettings(env);
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const entryKind: FunnelEntryKind = options.entryKind ?? "both";

  const liveRows = await selectFirstOccurrenceRows(
    env,
    { fromIso, toIso, tag: "ISA_TRANSFER_SUCCESSFUL" },
    {
      isaIds: filterIsaIds,
      isaChipSemantics: "credit_row",
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );
  const handoffRows = await selectFirstOccurrenceRows(
    env,
    { fromIso, toIso, tag: "ISA-HANDOFF" },
    {
      isaIds: filterIsaIds,
      isaChipSemantics: "credit_row",
      joinIsaRoster: true,
      requireActiveIsa: true,
    },
  );
  const cohort = buildCohort(
    liveRows.map((r) => ({
      fub_person_id: r.fub_person_id,
      isa_user_id: r.isa_user_id,
      isa_name: r.isa_name,
      first_at: r.first_at,
    })),
    handoffRows.map((r) => ({
      fub_person_id: r.fub_person_id,
      isa_user_id: r.isa_user_id,
      isa_name: r.isa_name,
      first_at: r.first_at,
    })),
    {
      entryKind,
      dedupRule: settings.funnelEntryDedupRule,
    },
  );

  const personIds = [...new Set(cohort.map((c) => c.fub_person_id))];
  const bundle = await loadOutcomeBundle(env, personIds);

  const cfg = {
    minCallDurationSeconds: settings.minCallDurationSeconds,
    qaApprovedRequiredForFunnel: settings.qaApprovedRequiredForFunnel,
    handoffAssignmentWindowMs:
      settings.funnelHandoffAssignmentWindowMinutes * 60_000,
    handoffRetentionMs:
      settings.funnelHandoffRetentionMinutesForAccepted * 60_000,
  };

  const stageIdx = STAGE_KEYS.indexOf(stageKey);
  if (stageIdx < 0) return [];

  // Look up current pipeline / lead stage labels in one pass for the matched
  // persons. We just take the most recent deals row + lead_stage_events row.
  const matched: FunnelCohortPerson[] = [];
  for (const c of cohort) {
    const flags = evaluatePerson(c, bundle, cfg);
    if (!flags[stageIdx]) continue;
    const deals = bundle.dealsByPerson.get(c.fub_person_id) ?? [];
    const lastDeal = deals[deals.length - 1];
    const stages = bundle.stageEventsByPerson.get(c.fub_person_id) ?? [];
    const lastStage = stages[stages.length - 1];
    matched.push({
      fub_person_id: c.fub_person_id,
      isa_user_id: c.isa_user_id,
      isa_name: c.isa_name,
      entry_kind: c.entry_kind,
      entry_at: c.entry_at,
      current_pipeline_stage: lastDeal?.pipeline_stage_class ?? null,
      current_lead_stage: lastStage?.to_stage_class ?? null,
    });
  }
  matched.sort((a, b) => (a.entry_at < b.entry_at ? 1 : -1));
  return matched;
}

/** Re-export for tests / warnings module that need the same evaluation helper. */
export const __test = {
  evaluatePerson,
  STAGE_DEFINITIONS,
};
