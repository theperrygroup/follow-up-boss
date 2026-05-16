/**
 * @file apps/api/test/transfer-handoff-funnel.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (transfer-handoff-funnel.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  buildCohort,
  computeTransferHandoffFunnel,
  STAGE_KEYS,
  __test,
} from "../src/services/transfer-handoff-funnel.js";
import type { Env } from "../src/env.js";

interface IsaRow {
  fub_user_id: number;
  name?: string | null;
  active: 0 | 1;
}

interface TagEvent {
  tag: "ISA_TRANSFER_SUCCESSFUL" | "ISA-HANDOFF";
  fub_person_id: number;
  isa_user_id: number;
  occurred_at: string;
}

interface TeRow {
  id: number;
  fub_person_id: number;
  transferred_at: string;
  transferred_to_agent_id: number | null;
  status: "monitoring" | "resolved" | "stale";
  qa_status: "pending" | "approved" | "rejected";
  agent_assigned_at: string | null;
  lead_snapshot_json?: string;
}

interface LaRow {
  id: number;
  fub_person_id: number;
  assigned_user_id: number | null;
  changed_at: string;
}

interface CallRow {
  fub_person_id: number;
  called_at: string;
  duration_seconds: number;
  is_incoming?: number;
  user_id?: number | null;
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

interface State {
  isas: IsaRow[];
  tagEvents: TagEvent[];
  transferEvents: TeRow[];
  leadAssignments: LaRow[];
  calls: CallRow[];
  appointments: ApptRow[];
  deals: DealRow[];
  stageEvents: StageEventRow[];
  settingsRows?: Array<{ key: string; value_json: string }>;
  leads?: Array<{ fub_person_id: number; last_seen_assigned_user_id: number | null }>;
}

function makeEnv(state: State): Env {
  return {
    APP_TZ: "UTC",
    DB: {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...params: unknown[]) {
            bound = params;
            return stmt;
          },
          all() {
            if (/FROM settings/i.test(sql)) {
              return Promise.resolve({ results: state.settingsRows ?? [] });
            }
            // first-occurrence cohort SQL
            if (
              /WITH first_occurrence_raw AS/i.test(sql) &&
              /FROM first_occurrence fo\b/i.test(sql)
            ) {
              const p = bound as unknown[];
              // tag binds come first (count varies); then [fromIso, toIso, ...isaIds]
              // We'll find the first ISO-like string in p to identify fromIso.
              // Tag values come before fromIso/toIso. Tags are short alpha strings.
              const isoIdx = p.findIndex(
                (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T/.test(x),
              );
              const fromIso = String(p[isoIdx] ?? "");
              const toIso = String(p[isoIdx + 1] ?? "");
              const tags = p.slice(0, isoIdx) as string[];
              const isaIdParams = p
                .slice(isoIdx + 2)
                .filter((x) => typeof x === "number") as number[];
              const isaFilter =
                isaIdParams.length > 0 ? new Set(isaIdParams) : null;

              const requireRoster =
                /INNER JOIN isas i\s+ON i\.fub_user_id = fo\.isa_user_id/.test(
                  sql,
                );
              const requireActive =
                requireRoster && /i\.active = 1/.test(sql);

              const grouped = new Map<string, TagEvent>();
              for (const e of state.tagEvents) {
                if (!tags.includes(e.tag)) continue;
                const k = `${e.tag}:${e.fub_person_id}`;
                const cur = grouped.get(k);
                if (!cur || e.occurred_at < cur.occurred_at) grouped.set(k, e);
              }
              const allowedIsas = new Set(
                state.isas
                  .filter((i) => (requireActive ? i.active === 1 : true))
                  .map((i) => i.fub_user_id),
              );
              const nameByIsa = new Map(
                state.isas.map((i) => [i.fub_user_id, i.name ?? null] as const),
              );
              const matched = [...grouped.values()].filter((e) => {
                if (e.occurred_at < fromIso || e.occurred_at >= toIso)
                  return false;
                if (requireRoster && !allowedIsas.has(e.isa_user_id))
                  return false;
                if (isaFilter && !isaFilter.has(e.isa_user_id)) return false;
                return true;
              });
              return Promise.resolve({
                results: matched.map((e) => ({
                  tag: e.tag,
                  fub_person_id: e.fub_person_id,
                  isa_user_id: e.isa_user_id,
                  isa_name: nameByIsa.get(e.isa_user_id) ?? null,
                  first_at: e.occurred_at,
                })),
              });
            }
            if (/FROM transfer_events/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.transferEvents.filter((e) =>
                personIds.includes(e.fub_person_id),
              );
              return Promise.resolve({
                results: matched.map((e) => ({
                  ...e,
                  lead_snapshot_json: e.lead_snapshot_json ?? "{}",
                })),
              });
            }
            if (/FROM leads WHERE fub_person_id IN/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const leads = state.leads ?? [];
              return Promise.resolve({
                results: leads.filter((l) => personIds.includes(l.fub_person_id)),
              });
            }
            if (/FROM lead_assignments/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.leadAssignments.filter((r) =>
                personIds.includes(r.fub_person_id),
              );
              return Promise.resolve({
                results: matched.sort((a, b) =>
                  a.changed_at < b.changed_at ? -1 : 1,
                ),
              });
            }
            if (/FROM calls/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.calls.filter((c) =>
                personIds.includes(c.fub_person_id),
              );
              return Promise.resolve({
                results: matched.map((c) => ({
                  fub_person_id: c.fub_person_id,
                  called_at: c.called_at,
                  duration_seconds: c.duration_seconds,
                  is_incoming: c.is_incoming ?? 0,
                  user_id: c.user_id ?? null,
                })),
              });
            }
            if (/FROM fub_appointments/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.appointments.filter((a) =>
                personIds.includes(a.fub_person_id),
              );
              return Promise.resolve({ results: matched });
            }
            if (/FROM fub_deals/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.deals.filter((d) =>
                personIds.includes(d.fub_person_id),
              );
              return Promise.resolve({ results: matched });
            }
            if (/FROM lead_stage_events/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              const matched = state.stageEvents.filter((s) =>
                personIds.includes(s.fub_person_id),
              );
              return Promise.resolve({ results: matched });
            }
            throw new Error(`unhandled sql: ${sql}`);
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-30T00:00:00Z";

const ISAS: IsaRow[] = [
  { fub_user_id: 100, name: "Alice", active: 1 },
  { fub_user_id: 200, name: "Bob", active: 1 },
  { fub_user_id: 300, name: "Inactive", active: 0 },
];

function emptyState(): State {
  return {
    isas: ISAS,
    tagEvents: [],
    transferEvents: [],
    leadAssignments: [],
    calls: [],
    appointments: [],
    deals: [],
    stageEvents: [],
  };
}

describe("buildCohort dedup", () => {
  it("live_wins keeps live entry when both tags exist for same person", () => {
    const out = buildCohort(
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T10:00:00Z",
        },
      ],
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T11:00:00Z",
        },
      ],
      { entryKind: "both", dedupRule: "live_wins" },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.entry_kind).toBe("live");
  });

  it("handoff_wins keeps handoff entry when both tags exist", () => {
    const out = buildCohort(
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T10:00:00Z",
        },
      ],
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T11:00:00Z",
        },
      ],
      { entryKind: "both", dedupRule: "handoff_wins" },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.entry_kind).toBe("handoff");
  });

  it("count_both yields two entries when both tags exist", () => {
    const out = buildCohort(
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T10:00:00Z",
        },
      ],
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T11:00:00Z",
        },
      ],
      { entryKind: "both", dedupRule: "count_both" },
    );
    expect(out).toHaveLength(2);
  });

  it("entryKind=live filters out handoff-only persons", () => {
    const out = buildCohort(
      [],
      [
        {
          fub_person_id: 2,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T10:00:00Z",
        },
      ],
      { entryKind: "live", dedupRule: "live_wins" },
    );
    expect(out).toHaveLength(0);
  });

  it("uses the earliest first_at when same person fires same tag twice", () => {
    const out = buildCohort(
      [
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T10:00:00Z",
        },
        {
          fub_person_id: 1,
          isa_user_id: 100,
          isa_name: "Alice",
          first_at: "2026-04-21T08:00:00Z",
        },
      ],
      [],
      { entryKind: "live", dedupRule: "live_wins" },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.entry_at).toBe("2026-04-21T08:00:00Z");
  });
});

describe("computeTransferHandoffFunnel — stage 1", () => {
  it("returns 12 stages in order", async () => {
    const env = makeEnv(emptyState());
    const r = await computeTransferHandoffFunnel(env, FROM, TO);
    expect(r.stages.map((s) => s.key)).toEqual(STAGE_KEYS);
    expect(r.stages).toHaveLength(12);
  });

  it("counts a single live entry", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 1,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.cohort_total).toBe(1);
    expect(r.cohort_total_live).toBe(1);
    expect(r.cohort_total_handoff).toBe(0);
    expect(r.stages[0]!.count).toBe(1);
  });

  it("counts handoff entries", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA-HANDOFF",
      fub_person_id: 2,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.cohort_total).toBe(1);
    expect(r.cohort_total_live).toBe(0);
    expect(r.cohort_total_handoff).toBe(1);
  });

  it("filters to a specific ISA via isaIds", async () => {
    const state = emptyState();
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 2,
        isa_user_id: 200,
        occurred_at: "2026-04-21T10:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO, {
      isaIds: [100],
    });
    expect(r.cohort_total).toBe(1);
    expect(r.stages[0]!.byIsa).toHaveLength(1);
    expect(r.stages[0]!.byIsa[0]!.isa_user_id).toBe(100);
  });

  it("excludes inactive ISAs from cohort", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 5,
      isa_user_id: 300,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.cohort_total).toBe(0);
  });

  it("ignores tag events outside the date range", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 1,
      isa_user_id: 100,
      occurred_at: "2026-04-19T10:00:00Z", // before FROM
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.cohort_total).toBe(0);
  });
});

describe("computeTransferHandoffFunnel — full ladder for a happy-path live cohort", () => {
  function happyPathState(): State {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 1,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.transferEvents.push({
      id: 1,
      fub_person_id: 1,
      transferred_at: "2026-04-21T10:00:00Z",
      transferred_to_agent_id: 999,
      status: "resolved",
      qa_status: "approved",
      agent_assigned_at: "2026-04-21T10:05:00Z",
    });
    state.calls.push({
      fub_person_id: 1,
      called_at: "2026-04-21T11:00:00Z",
      duration_seconds: 120,
      is_incoming: 0,
      user_id: 999,
    });
    state.appointments.push({
      fub_appointment_id: 10,
      fub_person_id: 1,
      outcome_class: "held",
      starts_at: "2026-04-22T15:00:00Z",
      created_at: "2026-04-21T16:00:00Z",
    });
    state.deals.push({
      fub_deal_id: 100,
      fub_person_id: 1,
      pipeline_stage_class: "in_contract",
      status: "active",
      commission_value: null,
      closed_at: null,
      created_at: "2026-04-23T10:00:00Z",
    });
    state.deals.push({
      fub_deal_id: 101,
      fub_person_id: 1,
      pipeline_stage_class: "inspection_complete",
      status: "active",
      commission_value: null,
      closed_at: null,
      created_at: "2026-04-24T10:00:00Z",
    });
    state.deals.push({
      fub_deal_id: 102,
      fub_person_id: 1,
      pipeline_stage_class: "closed_won",
      status: "won",
      commission_value: 5000,
      closed_at: "2026-04-25T10:00:00Z",
      created_at: "2026-04-25T10:00:00Z",
    });
    return state;
  }

  it("advances through every stage 1..11", async () => {
    const r = await computeTransferHandoffFunnel(
      makeEnv(happyPathState()),
      FROM,
      TO,
    );
    for (let i = 0; i < 11; i++) {
      expect(r.stages[i]!.count, `stage ${i + 1} ${r.stages[i]!.key}`).toBe(1);
    }
    // stage 12 reactivated stays 0 unless we emit a stage event
    expect(r.stages[11]!.count).toBe(0);
  });

  it("preserves stage monotonicity (each subsequent stage <= previous)", async () => {
    const r = await computeTransferHandoffFunnel(
      makeEnv(happyPathState()),
      FROM,
      TO,
    );
    // Skip stage 12 (reactivated) which is a side-path.
    for (let i = 1; i < 11; i++) {
      expect(r.stages[i]!.count).toBeLessThanOrEqual(r.stages[i - 1]!.count);
    }
  });

  it("per-ISA segments sum to the parent stage count", async () => {
    const state = happyPathState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 2,
      isa_user_id: 200,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.transferEvents.push({
      id: 2,
      fub_person_id: 2,
      transferred_at: "2026-04-21T10:00:00Z",
      transferred_to_agent_id: 998,
      status: "resolved",
      qa_status: "approved",
      agent_assigned_at: "2026-04-21T10:05:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    for (const stage of r.stages) {
      const sum = stage.byIsa.reduce((acc, s) => acc + s.count, 0);
      expect(sum, `stage ${stage.key}`).toBe(stage.count);
    }
  });

  it("does not advance to qualifying_call when call is shorter than threshold", async () => {
    const state = happyPathState();
    state.calls = [
      {
        fub_person_id: 1,
        called_at: "2026-04-21T11:00:00Z",
        duration_seconds: 30,
      },
    ];
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[3]!.count).toBe(0);
    expect(r.stages[4]!.count).toBe(0);
  });

  it("does not advance to appointment_set when appointment was created before entry", async () => {
    const state = happyPathState();
    state.appointments[0]!.created_at = "2026-04-20T10:00:00Z";
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[4]!.count).toBe(0);
  });

  it("commission_recognized requires commission_value > 0 and closed_at", async () => {
    const state = happyPathState();
    state.deals[2]!.commission_value = 0;
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[10]!.count).toBe(0);
  });

  it("reactivated picks up a post-close stage event", async () => {
    const state = happyPathState();
    state.stageEvents.push({
      id: 1,
      fub_person_id: 1,
      to_stage_class: "reactivated",
      occurred_at: "2026-04-26T10:00:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[11]!.count).toBe(1);
  });
});

describe("computeTransferHandoffFunnel — handoff-specific paths", () => {
  it("handoff stage 2 requires a lead_assignment row within window", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA-HANDOFF",
      fub_person_id: 1,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.leadAssignments.push({
      id: 1,
      fub_person_id: 1,
      assigned_user_id: 700,
      changed_at: "2026-04-21T10:30:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[1]!.count).toBe(1);
  });

  it("handoff stage 2 from inferred lead assignee when no assignment in window", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA-HANDOFF",
      fub_person_id: 99,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.leads = [{ fub_person_id: 99, last_seen_assigned_user_id: 777 }];
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[1]!.count).toBe(1);
  });

  it("live stage 2 from snapshot assignee when transfer anchor id is null", async () => {
    const state = emptyState();
    state.tagEvents.push({
      tag: "ISA_TRANSFER_SUCCESSFUL",
      fub_person_id: 42,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.transferEvents.push({
      id: 1,
      fub_person_id: 42,
      transferred_at: "2026-04-21T10:00:00Z",
      transferred_to_agent_id: null,
      status: "monitoring",
      qa_status: "pending",
      agent_assigned_at: "2026-04-21T10:01:00Z",
      lead_snapshot_json: JSON.stringify({ assignedUserId: 888 }),
    });
    state.leads = [{ fub_person_id: 42, last_seen_assigned_user_id: 100 }];
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[1]!.count).toBe(1);
  });

  it("handoff stage 3 demoted when assignee bounces before retention deadline", async () => {
    const state = emptyState();
    state.settingsRows = [
      {
        key: "funnelHandoffRetentionMinutesForAccepted",
        value_json: JSON.stringify(60),
      },
    ];
    state.tagEvents.push({
      tag: "ISA-HANDOFF",
      fub_person_id: 1,
      isa_user_id: 100,
      occurred_at: "2026-04-21T10:00:00Z",
    });
    state.leadAssignments.push(
      {
        id: 1,
        fub_person_id: 1,
        assigned_user_id: 700,
        changed_at: "2026-04-21T10:30:00Z",
      },
      {
        id: 2,
        fub_person_id: 1,
        assigned_user_id: 800,
        changed_at: "2026-04-21T11:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[1]!.count).toBe(1); // received
    expect(r.stages[2]!.count).toBe(0); // not accepted (bounced)
  });
});

describe("computeTransferHandoffFunnel — settings & dedup integration", () => {
  it("applies funnelEntryDedupRule from settings", async () => {
    const state = emptyState();
    state.settingsRows = [
      {
        key: "funnelEntryDedupRule",
        value_json: JSON.stringify("count_both"),
      },
    ];
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA-HANDOFF",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T11:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.cohort_total).toBe(2);
    expect(r.cohort_total_live).toBe(1);
    expect(r.cohort_total_handoff).toBe(1);
  });

  it("returns cohort_total=0 when no events match", async () => {
    const r = await computeTransferHandoffFunnel(makeEnv(emptyState()), FROM, TO);
    expect(r.cohort_total).toBe(0);
    for (const s of r.stages) {
      expect(s.count).toBe(0);
      expect(s.byIsa).toHaveLength(0);
    }
  });

  it("rate_from_previous is null for stage 1 and computed for later stages", async () => {
    const state = emptyState();
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 2,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
    );
    state.transferEvents.push({
      id: 1,
      fub_person_id: 1,
      transferred_at: "2026-04-21T10:00:00Z",
      transferred_to_agent_id: 999,
      status: "resolved",
      qa_status: "approved",
      agent_assigned_at: "2026-04-21T10:05:00Z",
    });
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.stages[0]!.rate_from_previous).toBe(null);
    expect(r.stages[1]!.rate_from_previous).toBeCloseTo(0.5, 5);
  });

  it("isas[] is sorted by total descending", async () => {
    const state = emptyState();
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 2,
        isa_user_id: 200,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 3,
        isa_user_id: 200,
        occurred_at: "2026-04-21T10:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO);
    expect(r.isas[0]!.isa_user_id).toBe(200);
    expect(r.isas[0]!.total).toBe(2);
    expect(r.isas[1]!.isa_user_id).toBe(100);
  });
});

describe("computeTransferHandoffFunnel — entryKind toggle", () => {
  it("entryKind=handoff suppresses live cohort", async () => {
    const state = emptyState();
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA-HANDOFF",
        fub_person_id: 2,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO, {
      entryKind: "handoff",
    });
    expect(r.cohort_total).toBe(1);
    expect(r.cohort_total_live).toBe(0);
    expect(r.cohort_total_handoff).toBe(1);
  });

  it("entryKind=live suppresses handoff cohort", async () => {
    const state = emptyState();
    state.tagEvents.push(
      {
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 1,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
      {
        tag: "ISA-HANDOFF",
        fub_person_id: 2,
        isa_user_id: 100,
        occurred_at: "2026-04-21T10:00:00Z",
      },
    );
    const r = await computeTransferHandoffFunnel(makeEnv(state), FROM, TO, {
      entryKind: "live",
    });
    expect(r.cohort_total).toBe(1);
    expect(r.cohort_total_live).toBe(1);
    expect(r.cohort_total_handoff).toBe(0);
  });
});

describe("STAGE_KEYS contract", () => {
  it("exposes 12 stable keys", () => {
    expect(STAGE_KEYS).toHaveLength(12);
    expect(STAGE_KEYS[0]).toBe("entered");
    expect(STAGE_KEYS[1]).toBe("received_by_agent");
    expect(STAGE_KEYS[STAGE_KEYS.length - 1]).toBe("reactivated");
  });
});
