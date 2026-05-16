/**
 * @file apps/api/test/handoff-agent-workback.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (handoff-agent-workback.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  analyzeCallsAfterEntry,
  computeEngagementScore,
  computeHandoffAgentWorkback,
  DEFAULT_SCORING_WEIGHTS,
  percentileLinearInclusive,
} from "../src/services/handoff-agent-workback.js";
import type { Env } from "../src/env.js";

describe("analyzeCallsAfterEntry", () => {
  const entryMs = Date.parse("2026-04-21T10:00:00Z");

  it("finds first outbound and qualifying after entry", () => {
    const r = analyzeCallsAfterEntry(
      [
        {
          called_at: "2026-04-21T09:00:00Z",
          duration_seconds: 120,
          is_incoming: 0,
          user_id: 1,
        },
        {
          called_at: "2026-04-21T10:30:00Z",
          duration_seconds: 90,
          is_incoming: 0,
          user_id: 200,
        },
      ],
      entryMs,
      100,
      60,
    );
    expect(r.firstOutDeltaSec).toBe(30 * 60);
    expect(r.firstQualifyingOutMs).toBe(Date.parse("2026-04-21T10:30:00Z"));
    expect(r.firstNonIsaOutWithin168h).toBe(true);
  });

  it("ignores inbound rows", () => {
    const r = analyzeCallsAfterEntry(
      [
        {
          called_at: "2026-04-21T11:00:00Z",
          duration_seconds: 120,
          is_incoming: 1,
          user_id: 200,
        },
      ],
      entryMs,
      100,
      60,
    );
    expect(r.firstOutMs).toBeNull();
  });
});

describe("percentileLinearInclusive", () => {
  it("returns null for empty input", () => {
    expect(percentileLinearInclusive([], 0.9)).toBeNull();
  });

  it("returns the sole element", () => {
    expect(percentileLinearInclusive([42], 0.9)).toBe(42);
  });

  it("interpolates at p=0.9 for five sorted samples (PERCENTILE.INC-style)", () => {
    const s = [100, 200, 300, 400, 500];
    expect(percentileLinearInclusive(s, 0.9)).toBeCloseTo(460, 5);
  });
});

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

interface StageEventRow {
  id: number;
  fub_person_id: number;
  to_stage_class: string | null;
  occurred_at: string;
}

interface MockState {
  isas: IsaRow[];
  tagEvents: TagEvent[];
  transferEvents: Array<{
    id: number;
    fub_person_id: number;
    transferred_at: string;
    transferred_to_agent_id: number | null;
    status: "monitoring" | "resolved" | "stale";
    qa_status: "pending" | "approved" | "rejected";
    agent_assigned_at: string | null;
    lead_snapshot_json?: string;
  }>;
  leadAssignments: LaRow[];
  calls: CallRow[];
  stageEvents: StageEventRow[];
  leads?: Array<{ fub_person_id: number; last_seen_assigned_user_id: number | null }>;
  settingsRows?: Array<{ key: string; value_json: string }>;
}

function makeEnv(state: MockState): Env {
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
            if (
              /WITH first_occurrence_raw AS/i.test(sql) &&
              /FROM first_occurrence fo\b/i.test(sql)
            ) {
              const p = bound as unknown[];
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
              const grouped = new Map<string, TagEvent>();
              for (const e of state.tagEvents) {
                if (!tags.includes(e.tag)) continue;
                const k = `${e.tag}:${e.fub_person_id}`;
                const cur = grouped.get(k);
                if (!cur || e.occurred_at < cur.occurred_at) grouped.set(k, e);
              }
              const allowedIsas = new Set(
                state.isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
              );
              const nameByIsa = new Map(
                state.isas.map((i) => [i.fub_user_id, i.name ?? null] as const),
              );
              const matched = [...grouped.values()].filter((e) => {
                if (e.occurred_at < fromIso || e.occurred_at >= toIso)
                  return false;
                if (!allowedIsas.has(e.isa_user_id)) return false;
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
              const rows = state.transferEvents.filter((e) =>
                personIds.includes(e.fub_person_id),
              );
              return Promise.resolve({
                results: rows.map((e) => ({
                  ...e,
                  lead_snapshot_json:
                    "lead_snapshot_json" in e && typeof e.lead_snapshot_json === "string"
                      ? e.lead_snapshot_json
                      : "{}",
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
            if (/FROM isa_outbound_messages/i.test(sql)) {
              return Promise.resolve({ results: [] });
            }
            if (/FROM lead_assignments/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              return Promise.resolve({
                results: state.leadAssignments
                  .filter((r) => personIds.includes(r.fub_person_id))
                  .sort((a, b) => (a.changed_at < b.changed_at ? -1 : 1)),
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
              return Promise.resolve({ results: [] });
            }
            if (/FROM fub_deals/i.test(sql)) {
              return Promise.resolve({ results: [] });
            }
            if (/FROM lead_stage_events/i.test(sql)) {
              const personIds = bound.filter(
                (x) => typeof x === "number",
              ) as number[];
              return Promise.resolve({
                results: state.stageEvents.filter((s) =>
                  personIds.includes(s.fub_person_id),
                ),
              });
            }
            if (/FROM isas WHERE fub_user_id IN/i.test(sql)) {
              const ids = bound.filter((x) => typeof x === "number") as number[];
              const matched = state.isas.filter((i) =>
                ids.includes(i.fub_user_id),
              );
              return Promise.resolve({
                results: matched.map((i) => ({
                  fub_user_id: i.fub_user_id,
                  name: i.name ?? null,
                })),
              });
            }
            throw new Error(`unhandled sql in handoff workback mock: ${sql}`);
          },
        };
        return stmt;
      },
    },
  } as unknown as Env;
}

describe("computeEngagementScore", () => {
  it("caps at 100", () => {
    const flags = new Array(12).fill(false) as boolean[];
    flags[4] = true;
    flags[6] = true;
    flags[7] = true;
    flags[9] = true;
    flags[10] = true;
    const s = computeEngagementScore({
      weights: DEFAULT_SCORING_WEIGHTS,
      outboundAgent: 20,
      outboundOther: 20,
      qualifyingHit: true,
      smsAgent: 50,
      emailAgent: 50,
      stageChanges: 10,
      flags,
    });
    expect(s).toBe(100);
  });

  it("adds milestone bonuses from funnel flags", () => {
    const flags = new Array(12).fill(false) as boolean[];
    flags[4] = true;
    flags[9] = true;
    const s = computeEngagementScore({
      weights: DEFAULT_SCORING_WEIGHTS,
      outboundAgent: 0,
      outboundOther: 0,
      qualifyingHit: false,
      smsAgent: 0,
      emailAgent: 0,
      stageChanges: 0,
      flags,
    });
    expect(s).toBe(
      (DEFAULT_SCORING_WEIGHTS.milestone_appt ?? 0) +
        (DEFAULT_SCORING_WEIGHTS.milestone_closed ?? 0),
    );
  });
});

describe("computeHandoffAgentWorkback", () => {
  it("counts handoff cohort touch within 7d (schema v3 + diagnostics)", async () => {
    const state: MockState = {
      isas: [
        { fub_user_id: 100, name: "ISA Pat", active: 1 },
        { fub_user_id: 200, name: "Agent Kim", active: 0 },
      ],
      leads: [{ fub_person_id: 501, last_seen_assigned_user_id: null }],
      tagEvents: [
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 501,
          isa_user_id: 100,
          occurred_at: "2026-04-21T10:00:00Z",
        },
      ],
      transferEvents: [],
      leadAssignments: [
        {
          id: 1,
          fub_person_id: 501,
          assigned_user_id: 200,
          changed_at: "2026-04-21T10:15:00Z",
        },
      ],
      calls: [
        {
          fub_person_id: 501,
          called_at: "2026-04-21T12:00:00Z",
          duration_seconds: 90,
          is_incoming: 0,
          user_id: 200,
        },
      ],
      stageEvents: [
        {
          id: 1,
          fub_person_id: 501,
          to_stage_class: "contacted",
          occurred_at: "2026-04-21T11:00:00Z",
        },
      ],
    };
    const env = makeEnv(state);
    const r = await computeHandoffAgentWorkback(
      env,
      "2026-04-20T00:00:00Z",
      "2026-04-30T00:00:00Z",
      { entryKind: "handoff" },
    );
    expect(r.schema_version).toBe(3);
    expect(r.workback_diagnostics?.percentile_interpolation).toBe("linear_inclusive");
    expect(r.workback_diagnostics?.receiving_tier_cohort.confirmed).toBe(1);
    expect(r.workback_diagnostics?.funnel_stage2_received_count).toBe(1);
    expect(r.median_seconds_to_first_outbound_in_activity_window).toBe(7200);
    expect(r.cohort_total).toBe(1);
    expect(r.with_outbound_within_168h).toBe(1);
    expect(r.with_qualifying_call_within_168h).toBe(1);
    expect(r.with_stage_move_within_168h).toBe(1);
    expect(r.no_outbound_touch_168h).toBe(0);
    expect(r.with_non_isa_outbound_within_168h).toBe(1);
    expect(r.by_isa.some((x) => x.isa_user_id === 100 && x.touched_168h === 1)).toBe(
      true,
    );
    const agentRow = r.by_agent.find((x) => x.isa_user_id === 200);
    expect(agentRow).toBeDefined();
    expect(agentRow!.touched_168h).toBe(1);
    expect(agentRow!.isa_name).toBe("Agent Kim");
    expect(agentRow!.attribution_tier_primary).toBe("confirmed");
    expect(agentRow!.median_sec_to_first_outbound).toBe(7200);
  });

  it("aggregates unresolved assignee row (isa_user_id 0) with cohort outcomes", async () => {
    const state: MockState = {
      isas: [{ fub_user_id: 100, name: "ISA Pat", active: 1 }],
      leads: [{ fub_person_id: 502, last_seen_assigned_user_id: 100 }],
      tagEvents: [
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 502,
          isa_user_id: 100,
          occurred_at: "2026-04-21T10:00:00Z",
        },
      ],
      transferEvents: [],
      leadAssignments: [],
      calls: [],
      stageEvents: [],
    };
    const r = await computeHandoffAgentWorkback(
      makeEnv(state),
      "2026-04-20T00:00:00Z",
      "2026-04-30T00:00:00Z",
      { entryKind: "handoff" },
    );
    const un = r.by_agent.find((x) => x.isa_user_id === 0);
    expect(un?.cohort).toBe(1);
    expect(un?.outcome_fallout_no_agent).toBe(1);
    expect(r.cohort_fallout_no_agent).toBe(1);
    expect(r.workback_diagnostics?.receiving_tier_cohort.unresolved).toBe(1);
    expect(r.workback_diagnostics?.funnel_stage2_received_count).toBe(0);
  });

  it("leaves activity-window median null when first outbound is outside the window", async () => {
    const state: MockState = {
      settingsRows: [
        { key: "handoffWorkbackActivityWindowDays", value_json: JSON.stringify(1) },
      ],
      isas: [
        { fub_user_id: 100, name: "ISA Pat", active: 1 },
        { fub_user_id: 200, name: "Agent Kim", active: 1 },
      ],
      leads: [{ fub_person_id: 503, last_seen_assigned_user_id: null }],
      tagEvents: [
        {
          tag: "ISA-HANDOFF",
          fub_person_id: 503,
          isa_user_id: 100,
          occurred_at: "2026-04-21T10:00:00Z",
        },
      ],
      transferEvents: [],
      leadAssignments: [
        {
          id: 1,
          fub_person_id: 503,
          assigned_user_id: 200,
          changed_at: "2026-04-21T10:15:00Z",
        },
      ],
      calls: [
        {
          fub_person_id: 503,
          called_at: "2026-04-23T12:00:00Z",
          duration_seconds: 90,
          is_incoming: 0,
          user_id: 200,
        },
      ],
      stageEvents: [],
    };
    const r = await computeHandoffAgentWorkback(
      makeEnv(state),
      "2026-04-20T00:00:00Z",
      "2026-04-30T00:00:00Z",
      { entryKind: "handoff" },
    );
    expect(r.median_seconds_to_first_outbound_in_activity_window).toBeNull();
    expect(r.median_seconds_to_first_outbound).toBe(
      Math.round((Date.parse("2026-04-23T12:00:00Z") - Date.parse("2026-04-21T10:00:00Z")) / 1000),
    );
  });
});
