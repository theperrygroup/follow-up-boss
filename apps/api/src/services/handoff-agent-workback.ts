/**
 * @file apps/api/src/services/handoff-agent-workback.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

/**
 * Post-handoff / post-transfer agent work-back: SLA metrics, call/SMS/email volume,
 * engagement score, funnel-aligned outcomes, and tiered receiving-agent resolution
 * (shared with receiving-agent leaderboard semantics).
 */

import type { Env } from "../env.js";
import type {
  FunnelEntryKind,
  HandoffAgentWorkbackAgentRollupRow,
  HandoffAgentWorkbackHistogramBin,
  HandoffAgentWorkbackResponse,
  HandoffAgentWorkbackRollupRow,
  HandoffWorkbackAttributionTier,
} from "@fub-isa/shared/types";
import { selectFirstOccurrenceRows } from "./tag-events-log.js";
import { loadSettings } from "./settings.js";
import {
  parseSnapshotAssignedToDisplay,
  resolveReceivingAgentForWorkback,
  type LeadAssignmentRow,
} from "./receiving-agent-resolve.js";
import {
  TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
  buildCohort,
  evaluateFunnelStageFlags,
  loadOutcomeBundle,
  pickAnchorTe,
} from "./transfer-handoff-funnel.js";

const MS_24H = 24 * 60 * 60 * 1000;
const MS_168H = 7 * 24 * 60 * 60 * 1000;

export const SCORING_MODEL_VERSION = "2026-05-13-engagement-v1";

/** Default weights (sum components before cap); echoed in API for auditability. */
export const DEFAULT_SCORING_WEIGHTS: Record<string, number> = {
  outbound_call_agent: 8,
  outbound_call_other: 4,
  qualifying_bonus: 12,
  sms_agent: 6,
  email_agent: 5,
  stage_change: 4,
  milestone_appt: 10,
  milestone_deal: 10,
  milestone_in_contract: 10,
  milestone_closed: 18,
  milestone_commission: 12,
};

export interface HandoffAgentWorkbackOptions {
  isaIds?: number[];
  entryKind?: FunnelEntryKind;
}

function medianSorted(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const m = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[m]!;
  return (sorted[m - 1]! + sorted[m]!) / 2;
}

/** Excel-compatible PERCENTILE.INC (linear interpolation on sorted samples). */
export function percentileLinearInclusive(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const clampedP = Math.min(1, Math.max(0, p));
  const pos = (sorted.length - 1) * clampedP;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const w = pos - lo;
  return sorted[lo]! * (1 - w) + sorted[hi]! * w;
}

function histogramBin(deltaSec: number): HandoffAgentWorkbackHistogramBin["label"] {
  if (deltaSec < 3600) return "≤1h";
  if (deltaSec < 4 * 3600) return "1h–4h";
  if (deltaSec < 24 * 3600) return "4h–24h";
  if (deltaSec < 3 * 86400) return "1d–3d";
  if (deltaSec < 7 * 86400) return "3d–7d";
  return ">7d";
}

function workbackTierRank(t: HandoffWorkbackAttributionTier): number {
  switch (t) {
    case "confirmed":
      return 3;
    case "snapshot":
      return 2;
    case "inferred":
      return 1;
    default:
      return 0;
  }
}

/** Exported for tests — applies `minCallDurationSeconds` to qualifying path. */
export function analyzeCallsAfterEntry(
  calls: Array<{
    called_at: string;
    duration_seconds: number;
    is_incoming: number;
    user_id: number | null;
  }>,
  entryMs: number,
  isaUserId: number | null,
  minCallDurationSeconds: number,
): {
  firstOutMs: number | null;
  firstOutDeltaSec: number | null;
  firstQualifyingOutMs: number | null;
  firstNonIsaOutWithin168h: boolean;
} {
  let firstOutMs: number | null = null;
  let firstQualifyingOutMs: number | null = null;
  let firstNonIsaOutWithin168h = false;
  const deadline = entryMs + MS_168H;

  for (const c of calls) {
    if (c.is_incoming !== 0) continue;
    const t = Date.parse(c.called_at);
    if (!Number.isFinite(t) || t < entryMs) continue;
    if (firstOutMs == null || t < firstOutMs) firstOutMs = t;
    if (c.duration_seconds >= minCallDurationSeconds) {
      if (firstQualifyingOutMs == null || t < firstQualifyingOutMs) {
        firstQualifyingOutMs = t;
      }
    }
    if (
      t <= deadline &&
      c.user_id != null &&
      (isaUserId == null || c.user_id !== isaUserId)
    ) {
      firstNonIsaOutWithin168h = true;
    }
  }

  const firstOutDeltaSec =
    firstOutMs != null ? Math.round((firstOutMs - entryMs) / 1000) : null;

  return {
    firstOutMs,
    firstOutDeltaSec,
    firstQualifyingOutMs,
    firstNonIsaOutWithin168h,
  };
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

type CommRow = {
  channel: string;
  uid: number | null;
  direction: string | null;
  occurred_at: string;
  fub_person_id: number;
};

async function loadOutboundCommsByPerson(
  env: Env,
  personIds: number[],
): Promise<Map<number, CommRow[]>> {
  const map = new Map<number, CommRow[]>();
  if (personIds.length === 0) return map;
  for (const ch of chunk(personIds, 80)) {
    const ph = ch.map(() => "?").join(",");
    const res = await env.DB.prepare(
      `SELECT channel,
              COALESCE(user_id, isa_user_id) AS uid,
              direction,
              occurred_at,
              CAST(json_extract(raw_json, '$.personId') AS INTEGER) AS fub_person_id
       FROM isa_outbound_messages
       WHERE CAST(json_extract(raw_json, '$.personId') AS INTEGER) IN (${ph})`,
    )
      .bind(...ch)
      .all<CommRow>();
    for (const r of res.results ?? []) {
      if (r.fub_person_id == null || !Number.isFinite(r.fub_person_id)) continue;
      const list = map.get(r.fub_person_id) ?? [];
      list.push(r);
      map.set(r.fub_person_id, list);
    }
  }
  return map;
}

function activityWindowMs(days: number): number {
  const d = Number.isFinite(days) && days > 0 ? Math.min(90, Math.max(1, days)) : 14;
  return d * 86400_000;
}

/** Exported for unit tests (EngagementScore v1). */
export function computeEngagementScore(args: {
  weights: Record<string, number>;
  outboundAgent: number;
  outboundOther: number;
  qualifyingHit: boolean;
  smsAgent: number;
  emailAgent: number;
  stageChanges: number;
  flags: boolean[];
}): number {
  const w = { ...DEFAULT_SCORING_WEIGHTS, ...args.weights };
  let s = 0;
  s += Math.min(24, args.outboundAgent * (w.outbound_call_agent ?? 8));
  s += Math.min(16, args.outboundOther * (w.outbound_call_other ?? 4));
  if (args.qualifyingHit) s += w.qualifying_bonus ?? 12;
  s += Math.min(12, args.smsAgent * (w.sms_agent ?? 6));
  s += Math.min(10, args.emailAgent * (w.email_agent ?? 5));
  s += Math.min(12, Math.min(3, args.stageChanges) * (w.stage_change ?? 4));
  if (args.flags[4]) s += w.milestone_appt ?? 10;
  if (args.flags[6]) s += w.milestone_deal ?? 10;
  if (args.flags[7]) s += w.milestone_in_contract ?? 10;
  if (args.flags[9]) s += w.milestone_closed ?? 18;
  if (args.flags[10]) s += w.milestone_commission ?? 12;
  return Math.min(100, Math.round(s));
}

type OutcomeBucket = "success" | "in_flight" | "fallout_no_agent" | "fallout_stalled";

function classifyOutcome(
  flags: boolean[],
  agentId: number | null,
  hadAnyOutboundInActivity: boolean,
  hadQualifyingInActivity: boolean,
): OutcomeBucket {
  if (flags[9] || flags[10]) return "success";
  if (!flags[1]) return "fallout_no_agent";
  if (agentId == null) return "in_flight";
  if (!hadQualifyingInActivity && !hadAnyOutboundInActivity) return "fallout_stalled";
  return "in_flight";
}

function agentDisplayName(
  agentId: number,
  tier: HandoffWorkbackAttributionTier,
  teAnchorJson: string | null,
  namesByIsa: Map<number, string | null>,
): string | null {
  const roster = namesByIsa.get(agentId);
  if (roster && roster.trim()) return roster;
  if (tier === "snapshot" && teAnchorJson) {
    const fromSnap = parseSnapshotAssignedToDisplay(teAnchorJson);
    if (fromSnap) return fromSnap;
  }
  return `FUB user ${agentId}`;
}

type TeAnchor = {
  transferred_to_agent_id: number | null;
  lead_snapshot_json: string;
};

export async function computeHandoffAgentWorkback(
  env: Env,
  fromIso: string,
  toIso: string,
  options: HandoffAgentWorkbackOptions = {},
): Promise<HandoffAgentWorkbackResponse> {
  const settings = await loadSettings(env);
  const filterIsaIds = (options.isaIds ?? []).filter((id) => Number.isInteger(id));
  const entryKind: FunnelEntryKind = options.entryKind ?? "both";

  const activityMs = activityWindowMs(settings.handoffWorkbackActivityWindowDays);
  const scoringWeights = { ...DEFAULT_SCORING_WEIGHTS };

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
  const commsByPerson = await loadOutboundCommsByPerson(env, personIds);

  const handoffAssignmentWindowMs =
    settings.funnelHandoffAssignmentWindowMinutes * 60_000;
  const funnelCfg = {
    minCallDurationSeconds: settings.minCallDurationSeconds,
    qaApprovedRequiredForFunnel: settings.qaApprovedRequiredForFunnel,
    handoffAssignmentWindowMs,
    handoffRetentionMs: settings.funnelHandoffRetentionMinutesForAccepted * 60_000,
  };

  const deltas: number[] = [];
  /** First outbound within the engagement activity window only (seconds since entry). */
  const deltaFirstOutInActWindow: number[] = [];
  let with24 = 0;
  let with168 = 0;
  let nonIsaOut168 = 0;
  let noTouch168 = 0;
  let qualifying168 = 0;
  let stageMove168 = 0;

  let totalOutboundCallsWindow = 0;
  let totalOutboundSecsWindow = 0;
  let totalSmsWindow = 0;
  let totalEmailWindow = 0;
  let cohortSuccess = 0;
  let cohortInFlight = 0;
  let cohortFalloutNoAgent = 0;
  let cohortFalloutStalled = 0;
  const scoreSamples: number[] = [];
  const slippageFirstOut: number[] = [];
  const slippageQual: number[] = [];
  const slippageAppt: number[] = [];

  const hist = new Map<HandoffAgentWorkbackHistogramBin["label"], number>([
    ["≤1h", 0],
    ["1h–4h", 0],
    ["4h–24h", 0],
    ["1d–3d", 0],
    ["3d–7d", 0],
    [">7d", 0],
  ]);

  const isaMap = new Map<
    number,
    { isa_name: string | null; cohort: number; touched: number; deltas: number[] }
  >();

  type AgentAgg = {
    cohort: number;
    touched168: number;
    deltas: number[];
    scores: number[];
    outboundCalls: number;
    outboundSecs: number;
    sms: number;
    email: number;
    success: number;
    inFlight: number;
    falloutNoAgent: number;
    falloutStalled: number;
    tierPrimary: HandoffWorkbackAttributionTier | null;
    toQual: number[];
    toAppt: number[];
    /** Best display name seen for this agent id */
    displayName: string | null;
    snapshotJson: string | null;
  };

  const agentMap = new Map<number, AgentAgg>();

  const tierMix = {
    confirmed: 0,
    snapshot: 0,
    inferred: 0,
    unresolved: 0,
  };
  let funnelStage2Received = 0;

  for (const c of cohort) {
    const entryMs = Date.parse(c.entry_at);
    const entryAtSafe = Number.isFinite(entryMs) ? entryMs : 0;
    const windowEnd = entryAtSafe + activityMs;
    const calls = bundle.callsByPerson.get(c.fub_person_id) ?? [];
    const stages = bundle.stageEventsByPerson.get(c.fub_person_id) ?? [];
    const las = bundle.laByPerson.get(c.fub_person_id) ?? [];
    const leadAssignee =
      bundle.leadsByPerson.get(c.fub_person_id)?.last_seen_assigned_user_id ?? null;

    const teList = bundle.teByPerson.get(c.fub_person_id);
    const tePick = pickAnchorTe(teList, c.entry_at);
    const teAnchor: TeAnchor | null = tePick
      ? {
          transferred_to_agent_id: tePick.transferred_to_agent_id,
          lead_snapshot_json: tePick.lead_snapshot_json ?? "{}",
        }
      : null;

    const { agentId, tier } = resolveReceivingAgentForWorkback(
      c.entry_kind,
      c.isa_user_id,
      c.entry_at,
      teAnchor,
      las as LeadAssignmentRow[],
      leadAssignee,
      handoffAssignmentWindowMs,
    );

    const flags = evaluateFunnelStageFlags(c, bundle, funnelCfg);
    if (flags[1]) funnelStage2Received += 1;
    switch (tier) {
      case "confirmed":
        tierMix.confirmed += 1;
        break;
      case "snapshot":
        tierMix.snapshot += 1;
        break;
      case "inferred":
        tierMix.inferred += 1;
        break;
      default:
        tierMix.unresolved += 1;
        break;
    }

    let outboundAgent = 0;
    let outboundOther = 0;
    let hadAnyOutboundInActivity = false;
    let hadQualifyingInActivity = false;
    let firstOutInWin: number | null = null;
    let firstQualInWin: number | null = null;
    let talkSecsInWin = 0;

    for (const call of calls) {
      if (call.is_incoming !== 0) continue;
      const t = Date.parse(call.called_at);
      if (!Number.isFinite(t) || t < entryAtSafe) continue;
      if (t <= windowEnd) {
        hadAnyOutboundInActivity = true;
        totalOutboundCallsWindow += 1;
        talkSecsInWin += call.duration_seconds;
        if (firstOutInWin == null || t < firstOutInWin) firstOutInWin = t;
        if (
          call.duration_seconds >= settings.minCallDurationSeconds &&
          (firstQualInWin == null || t < firstQualInWin)
        ) {
          firstQualInWin = t;
          hadQualifyingInActivity = true;
        }
        if (agentId != null && call.user_id === agentId) {
          outboundAgent += 1;
        } else {
          outboundOther += 1;
        }
      }
    }
    totalOutboundSecsWindow += talkSecsInWin;

    const commRows = commsByPerson.get(c.fub_person_id) ?? [];
    let smsAgent = 0;
    let emailAgent = 0;
    for (const m of commRows) {
      const t = Date.parse(m.occurred_at);
      if (!Number.isFinite(t) || t < entryAtSafe || t > windowEnd) continue;
      if (m.direction != null && m.direction !== "" && m.direction !== "outbound") {
        continue;
      }
      if (agentId != null && m.uid === agentId) {
        if (m.channel === "sms") {
          smsAgent += 1;
          totalSmsWindow += 1;
        } else if (m.channel === "email") {
          emailAgent += 1;
          totalEmailWindow += 1;
        }
      }
    }

    let stageChangeCount = 0;
    const seenStage = new Set<string>();
    for (const se of stages) {
      const st = Date.parse(se.occurred_at);
      if (!Number.isFinite(st) || st <= entryAtSafe || st > windowEnd) continue;
      const key = `${se.to_stage_class ?? ""}:${se.id}`;
      if (!seenStage.has(key)) {
        seenStage.add(key);
        stageChangeCount += 1;
      }
    }

    const qualifyingHit =
      firstQualInWin != null && firstQualInWin <= windowEnd;

    const score = computeEngagementScore({
      weights: scoringWeights,
      outboundAgent,
      outboundOther,
      qualifyingHit,
      smsAgent,
      emailAgent,
      stageChanges: Math.min(5, stageChangeCount),
      flags,
    });
    scoreSamples.push(score);

    const bucket = classifyOutcome(
      flags,
      agentId,
      hadAnyOutboundInActivity,
      hadQualifyingInActivity,
    );
    if (bucket === "success") cohortSuccess += 1;
    else if (bucket === "in_flight") cohortInFlight += 1;
    else if (bucket === "fallout_no_agent") cohortFalloutNoAgent += 1;
    else cohortFalloutStalled += 1;

    if (firstOutInWin != null) {
      slippageFirstOut.push((firstOutInWin - entryAtSafe) / 3600_000);
      deltaFirstOutInActWindow.push(Math.round((firstOutInWin - entryAtSafe) / 1000));
    }
    if (firstQualInWin != null) {
      slippageQual.push((firstQualInWin - entryAtSafe) / 3600_000);
    }
    const appts = bundle.apptCreatedByPerson.get(c.fub_person_id) ?? [];
    for (const a of appts) {
      const t = Date.parse(a.created_at);
      if (!Number.isFinite(t) || t < entryAtSafe) continue;
      slippageAppt.push((t - entryAtSafe) / 3600_000);
      break;
    }

    const {
      firstOutMs,
      firstOutDeltaSec,
      firstQualifyingOutMs,
      firstNonIsaOutWithin168h,
    } = analyzeCallsAfterEntry(
      calls,
      entryAtSafe,
      c.isa_user_id,
      settings.minCallDurationSeconds,
    );

    if (firstNonIsaOutWithin168h) nonIsaOut168 += 1;

    if (firstOutMs != null && firstOutDeltaSec != null) {
      deltas.push(firstOutDeltaSec);
      const label = histogramBin(firstOutDeltaSec);
      hist.set(label, (hist.get(label) ?? 0) + 1);
      const dt = firstOutMs - entryAtSafe;
      if (dt <= MS_24H) with24 += 1;
      if (dt <= MS_168H) with168 += 1;
    }

    if (firstOutMs == null || firstOutMs - entryAtSafe > MS_168H) {
      noTouch168 += 1;
    }

    if (
      firstQualifyingOutMs != null &&
      firstQualifyingOutMs - entryAtSafe <= MS_168H
    ) {
      qualifying168 += 1;
    }

    for (const se of stages) {
      const st = Date.parse(se.occurred_at);
      if (
        Number.isFinite(st) &&
        st > entryAtSafe &&
        st <= entryAtSafe + MS_168H
      ) {
        stageMove168 += 1;
        break;
      }
    }

    const isaKey = c.isa_user_id ?? 0;
    let ir = isaMap.get(isaKey);
    if (!ir) {
      ir = {
        isa_name: c.isa_name ?? (isaKey === 0 ? "Unattributed" : null),
        cohort: 0,
        touched: 0,
        deltas: [],
      };
      isaMap.set(isaKey, ir);
    }
    ir.cohort += 1;
    if (firstOutMs != null && firstOutMs - entryAtSafe <= MS_168H) {
      ir.touched += 1;
      if (firstOutDeltaSec != null) ir.deltas.push(firstOutDeltaSec);
    }

    const agKey = agentId ?? 0;
    let ar = agentMap.get(agKey);
    if (!ar) {
      ar = {
        cohort: 0,
        touched168: 0,
        deltas: [],
        scores: [],
        outboundCalls: 0,
        outboundSecs: 0,
        sms: 0,
        email: 0,
        success: 0,
        inFlight: 0,
        falloutNoAgent: 0,
        falloutStalled: 0,
        tierPrimary: null,
        toQual: [],
        toAppt: [],
        displayName: null,
        snapshotJson: null,
      };
      agentMap.set(agKey, ar);
    }
    ar.cohort += 1;
    if (firstOutMs != null && firstOutMs - entryAtSafe <= MS_168H) {
      ar.touched168 += 1;
      if (firstOutDeltaSec != null) ar.deltas.push(firstOutDeltaSec);
    }
    ar.scores.push(score);
    ar.outboundCalls += outboundAgent + outboundOther;
    ar.outboundSecs += talkSecsInWin;
    ar.sms += smsAgent;
    ar.email += emailAgent;
    if (bucket === "success") ar.success += 1;
    else if (bucket === "in_flight") ar.inFlight += 1;
    else if (bucket === "fallout_no_agent") ar.falloutNoAgent += 1;
    else ar.falloutStalled += 1;
    if (firstQualInWin != null) {
      ar.toQual.push(Math.round((firstQualInWin - entryAtSafe) / 1000));
    }
    const firstAppt = appts.find((a) => {
      const t = Date.parse(a.created_at);
      return Number.isFinite(t) && t >= entryAtSafe;
    });
    if (firstAppt) {
      const t = Date.parse(firstAppt.created_at);
      if (Number.isFinite(t)) ar.toAppt.push(Math.round((t - entryAtSafe) / 1000));
    }
    if (agKey > 0) {
      if (
        ar.tierPrimary == null ||
        workbackTierRank(tier) > workbackTierRank(ar.tierPrimary)
      ) {
        ar.tierPrimary = tier;
      }
      if (teAnchor?.lead_snapshot_json && c.entry_kind === "live") {
        ar.snapshotJson = teAnchor.lead_snapshot_json;
      }
    }
  }

  const sortedDeltas = [...deltas].sort((a, b) => a - b);
  const sortedActWin = [...deltaFirstOutInActWindow].sort((a, b) => a - b);

  const agentIds = [...agentMap.keys()].filter((id) => id > 0);
  const namesById = new Map<number, string | null>();
  if (agentIds.length > 0) {
    const ph = agentIds.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      `SELECT fub_user_id, name FROM isas WHERE fub_user_id IN (${ph})`,
    )
      .bind(...agentIds)
      .all<{ fub_user_id: number; name: string | null }>();
    for (const r of rows.results ?? []) {
      namesById.set(r.fub_user_id, r.name);
    }
  }

  for (const [agId, ar] of agentMap) {
    if (agId <= 0) continue;
    const nm = agentDisplayName(
      agId,
      ar.tierPrimary ?? "inferred",
      ar.snapshotJson,
      namesById,
    );
    ar.displayName = nm;
  }

  const by_isa: HandoffAgentWorkbackRollupRow[] = [...isaMap.entries()]
    .map(([isa_user_id, v]) => ({
      isa_user_id,
      isa_name: v.isa_name,
      cohort: v.cohort,
      touched_168h: v.touched,
      median_sec_to_first_outbound: medianSorted([...v.deltas].sort((a, b) => a - b)),
    }))
    .sort(
      (a, b) =>
        b.cohort - a.cohort ||
        (a.isa_name ?? "").localeCompare(b.isa_name ?? ""),
    );

  const by_agent: HandoffAgentWorkbackAgentRollupRow[] = [...agentMap.entries()]
    .map(([agent_user_id, v]) => {
      const sorted = [...v.deltas].sort((a, b) => a - b);
      const sc = v.scores;
      const meanScore =
        sc.length > 0 ? sc.reduce((a, b) => a + b, 0) / sc.length : null;
      if (agent_user_id === 0) {
        const row: HandoffAgentWorkbackAgentRollupRow = {
          isa_user_id: 0,
          isa_name: "Unresolved assignee",
          cohort: v.cohort,
          touched_168h: v.touched168,
          median_sec_to_first_outbound: medianSorted(sorted),
          attribution_tier_primary: "unresolved",
          outbound_calls_after_entry: v.outboundCalls,
          outbound_call_seconds_after_entry: v.outboundSecs,
          sms_outbound_after_entry: v.sms,
          email_outbound_after_entry: v.email,
          engagement_score_sum: sc.reduce((a, b) => a + b, 0),
          engagement_score_mean: meanScore,
          outcome_success: v.success,
          outcome_in_flight: v.inFlight,
          outcome_fallout_no_agent: v.falloutNoAgent,
          outcome_fallout_stalled: v.falloutStalled,
          median_sec_to_qualifying: medianSorted([...v.toQual].sort((a, b) => a - b)),
          median_sec_to_appointment: medianSorted([...v.toAppt].sort((a, b) => a - b)),
        };
        return row;
      }
      const tier: HandoffWorkbackAttributionTier = v.tierPrimary ?? "inferred";
      const row: HandoffAgentWorkbackAgentRollupRow = {
        isa_user_id: agent_user_id,
        isa_name: v.displayName ?? `FUB user ${agent_user_id}`,
        cohort: v.cohort,
        touched_168h: v.touched168,
        median_sec_to_first_outbound: medianSorted(sorted),
        attribution_tier_primary: tier,
        outbound_calls_after_entry: v.outboundCalls,
        outbound_call_seconds_after_entry: v.outboundSecs,
        sms_outbound_after_entry: v.sms,
        email_outbound_after_entry: v.email,
        engagement_score_sum: sc.reduce((a, b) => a + b, 0),
        engagement_score_mean: meanScore,
        outcome_success: v.success,
        outcome_in_flight: v.inFlight,
        outcome_fallout_no_agent: v.falloutNoAgent,
        outcome_fallout_stalled: v.falloutStalled,
        median_sec_to_qualifying: medianSorted([...v.toQual].sort((a, b) => a - b)),
        median_sec_to_appointment: medianSorted([...v.toAppt].sort((a, b) => a - b)),
      };
      return row;
    })
    .sort((a, b) => b.cohort - a.cohort);

  const touch_latency_histogram: HandoffAgentWorkbackHistogramBin[] = (
    ["≤1h", "1h–4h", "4h–24h", "1d–3d", "3d–7d", ">7d"] as const
  ).map((label) => ({
    label,
    count: hist.get(label) ?? 0,
  }));

  const meanEngagement =
    scoreSamples.length > 0
      ? scoreSamples.reduce((a, b) => a + b, 0) / scoreSamples.length
      : null;

  const slipSort = (a: number[]) => medianSorted([...a].sort((x, y) => x - y));

  return {
    schema_version: 3,
    scoring_model_version: SCORING_MODEL_VERSION,
    scoring_weights: scoringWeights,
    activity_window_days: settings.handoffWorkbackActivityWindowDays,
    from: fromIso,
    to: toIso,
    entry_kind: entryKind,
    cohort_total: cohort.length,
    cohort_rule: TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
    entry_dedup_rule: settings.funnelEntryDedupRule,
    min_call_duration_seconds: settings.minCallDurationSeconds,
    median_seconds_to_first_outbound: medianSorted(sortedDeltas),
    median_seconds_to_first_outbound_in_activity_window: medianSorted(sortedActWin),
    p90_seconds_to_first_outbound: percentileLinearInclusive(sortedDeltas, 0.9),
    with_outbound_within_24h: with24,
    with_outbound_within_168h: with168,
    with_non_isa_outbound_within_168h: nonIsaOut168,
    with_qualifying_call_within_168h: qualifying168,
    with_stage_move_within_168h: stageMove168,
    no_outbound_touch_168h: noTouch168,
    touch_latency_histogram,
    by_isa,
    by_agent,
    total_outbound_calls_activity_window: totalOutboundCallsWindow,
    total_outbound_call_seconds_activity_window: totalOutboundSecsWindow,
    total_sms_activity_window: totalSmsWindow,
    total_email_activity_window: totalEmailWindow,
    cohort_success: cohortSuccess,
    cohort_in_flight: cohortInFlight,
    cohort_fallout_no_agent: cohortFalloutNoAgent,
    cohort_fallout_stalled: cohortFalloutStalled,
    mean_engagement_score: meanEngagement,
    median_hours_to_first_outbound: slipSort(slippageFirstOut),
    median_hours_to_qualifying: slipSort(slippageQual),
    median_hours_to_appointment: slipSort(slippageAppt),
    workback_diagnostics: {
      receiving_tier_cohort: { ...tierMix },
      funnel_stage2_received_count: funnelStage2Received,
      percentile_interpolation: "linear_inclusive",
    },
  };
}
