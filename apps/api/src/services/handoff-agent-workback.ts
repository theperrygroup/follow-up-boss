/**
 * Post-handoff / post-transfer agent work-back (SLA-style) metrics.
 *
 * Cohort matches {@link TRANSFER_HANDOFF_FUNNEL_COHORT_RULE}: first-occurrence
 * `ISA_TRANSFER_SUCCESSFUL` and/or `ISA-HANDOFF` in `[from,to)`, same dedup
 * rule as the transfer & handoff funnel. Touch signals here are **D1 `calls`**
 * only (outbound `is_incoming = 0`); SMS/email ingestion is ISA-attributed in
 * `isa_outbound_messages` and is intentionally **not** mixed into this slice.
 */

import type { Env } from "../env.js";
import type {
  FunnelEntryKind,
  HandoffAgentWorkbackHistogramBin,
  HandoffAgentWorkbackResponse,
  HandoffAgentWorkbackRollupRow,
} from "@fub-isa/shared/types";
import { selectFirstOccurrenceRows } from "./tag-events-log.js";
import { loadSettings } from "./settings.js";
import {
  TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
  buildCohort,
  loadOutcomeBundle,
  pickAnchorTe,
} from "./transfer-handoff-funnel.js";

const MS_24H = 24 * 60 * 60 * 1000;
const MS_168H = 7 * 24 * 60 * 60 * 1000;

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

function p90(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor(0.9 * (sorted.length - 1))),
  );
  return sorted[idx]!;
}

function histogramBin(deltaSec: number): HandoffAgentWorkbackHistogramBin["label"] {
  if (deltaSec < 3600) return "≤1h";
  if (deltaSec < 4 * 3600) return "1h–4h";
  if (deltaSec < 24 * 3600) return "4h–24h";
  if (deltaSec < 3 * 86400) return "1d–3d";
  if (deltaSec < 7 * 86400) return "3d–7d";
  return ">7d";
}

function resolveReceivingAgentId(
  cohort: {
    fub_person_id: number;
    entry_kind: "live" | "handoff";
    entry_at: string;
  },
  bundle: Awaited<ReturnType<typeof loadOutcomeBundle>>,
  handoffAssignmentWindowMs: number,
): number | null {
  const entryMs = Date.parse(cohort.entry_at);
  const entryAtSafe = Number.isFinite(entryMs) ? entryMs : 0;

  if (cohort.entry_kind === "live") {
    const te = pickAnchorTe(
      bundle.teByPerson.get(cohort.fub_person_id),
      cohort.entry_at,
    );
    return te?.transferred_to_agent_id ?? null;
  }

  const las = bundle.laByPerson.get(cohort.fub_person_id) ?? [];
  for (const la of las) {
    const t = Date.parse(la.changed_at);
    if (!Number.isFinite(t) || t < entryAtSafe || la.assigned_user_id == null) {
      continue;
    }
    if (t - entryAtSafe > handoffAssignmentWindowMs) continue;
    return la.assigned_user_id;
  }
  return null;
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

export async function computeHandoffAgentWorkback(
  env: Env,
  fromIso: string,
  toIso: string,
  options: HandoffAgentWorkbackOptions = {},
): Promise<HandoffAgentWorkbackResponse> {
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
  const handoffAssignmentWindowMs =
    settings.funnelHandoffAssignmentWindowMinutes * 60_000;

  const deltas: number[] = [];
  let with24 = 0;
  let with168 = 0;
  let nonIsaOut168 = 0;
  let noTouch168 = 0;
  let qualifying168 = 0;
  let stageMove168 = 0;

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
  const agentMap = new Map<
    number,
    { cohort: number; touched: number; name: string | null }
  >();

  for (const c of cohort) {
    const entryMs = Date.parse(c.entry_at);
    const entryAtSafe = Number.isFinite(entryMs) ? entryMs : 0;
    const calls = bundle.callsByPerson.get(c.fub_person_id) ?? [];
    const stages = bundle.stageEventsByPerson.get(c.fub_person_id) ?? [];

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
      ir = { isa_name: c.isa_name ?? (isaKey === 0 ? "Unattributed" : null), cohort: 0, touched: 0, deltas: [] };
      isaMap.set(isaKey, ir);
    }
    ir.cohort += 1;
    if (firstOutMs != null && firstOutMs - entryAtSafe <= MS_168H) {
      ir.touched += 1;
      if (firstOutDeltaSec != null) ir.deltas.push(firstOutDeltaSec);
    }

    const agentId = resolveReceivingAgentId(c, bundle, handoffAssignmentWindowMs);
    const agKey = agentId ?? 0;
    let ar = agentMap.get(agKey);
    if (!ar) {
      ar = { cohort: 0, touched: 0, name: agentId == null ? "Unresolved assignee" : null };
      agentMap.set(agKey, ar);
    }
    ar.cohort += 1;
    if (firstOutMs != null && firstOutMs - entryAtSafe <= MS_168H) ar.touched += 1;
  }

  const sortedDeltas = [...deltas].sort((a, b) => a - b);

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

  const by_agent: HandoffAgentWorkbackRollupRow[] = [...agentMap.entries()]
    .map(([agent_user_id, v]) => ({
      isa_user_id: agent_user_id,
      isa_name:
        agent_user_id === 0
          ? v.name
          : (namesById.get(agent_user_id) ?? `FUB user ${agent_user_id}`),
      cohort: v.cohort,
      touched_168h: v.touched,
      median_sec_to_first_outbound: null,
    }))
    .sort((a, b) => b.cohort - a.cohort);

  const touch_latency_histogram: HandoffAgentWorkbackHistogramBin[] = (
    ["≤1h", "1h–4h", "4h–24h", "1d–3d", "3d–7d", ">7d"] as const
  ).map((label) => ({
    label,
    count: hist.get(label) ?? 0,
  }));

  return {
    from: fromIso,
    to: toIso,
    entry_kind: entryKind,
    cohort_total: cohort.length,
    cohort_rule: TRANSFER_HANDOFF_FUNNEL_COHORT_RULE,
    entry_dedup_rule: settings.funnelEntryDedupRule,
    min_call_duration_seconds: settings.minCallDurationSeconds,
    median_seconds_to_first_outbound: medianSorted(sortedDeltas),
    p90_seconds_to_first_outbound: p90(sortedDeltas),
    with_outbound_within_24h: with24,
    with_outbound_within_168h: with168,
    with_non_isa_outbound_within_168h: nonIsaOut168,
    with_qualifying_call_within_168h: qualifying168,
    with_stage_move_within_168h: stageMove168,
    no_outbound_touch_168h: noTouch168,
    touch_latency_histogram,
    by_isa,
    by_agent,
  };
}
