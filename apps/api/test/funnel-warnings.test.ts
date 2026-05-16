/**
 * @file apps/api/test/funnel-warnings.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (funnel-warnings.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { computeFunnelWarnings } from "../src/services/funnel-warnings.js";
import type { Env } from "../src/env.js";

interface DealRow {
  fub_deal_id: number;
  fub_person_id: number;
  pipeline_stage_id: number | null;
  pipeline_stage_class: string | null;
  commission_value: number | null;
  created_at: string;
  updated_at: string;
}

interface ApptRow {
  fub_appointment_id: number;
  fub_person_id: number;
  outcome_id: number | null;
  outcome_class: string | null;
  created_at: string;
}

interface StageEventRow {
  id: number;
  to_stage_class: string | null;
  occurred_at: string;
}

interface State {
  deals: DealRow[];
  appointments: ApptRow[];
  stageEvents: StageEventRow[];
  webhookEvents: Map<string, string | null>;
}

function emptyState(): State {
  return {
    deals: [],
    appointments: [],
    stageEvents: [],
    webhookEvents: new Map([
      ["appointmentsCreated", new Date().toISOString()],
      ["dealsCreated", new Date().toISOString()],
    ]),
  };
}

function makeEnv(state: State): Env {
  const stmt = (sql: string) => {
    const exec = (binds: unknown[]) => ({
      first(): Promise<unknown> {
        return Promise.resolve(answerFirst(sql, binds, state));
      },
      all<T = unknown>(): Promise<{ results: T[] }> {
        const results = answerAll(sql, binds, state) as T[];
        return Promise.resolve({ results });
      },
      run(): Promise<unknown> {
        return Promise.resolve({ meta: { changes: 0, last_row_id: 0 } });
      },
    });
    const direct = exec([]);
    return {
      ...direct,
      bind: (...binds: unknown[]) => exec(binds),
    };
  };

  const env = {
    DB: {
      prepare: (sql: string) => stmt(sql),
    },
  } as unknown as Env;
  return env;
}

function inRange(at: string, from: string, to: string): boolean {
  return at >= from && at < to;
}

function answerFirst(
  sql: string,
  binds: unknown[],
  state: State,
): unknown {
  // funnel-warnings COUNT queries
  if (
    /COUNT\(\*\) AS n FROM fub_deals\s+WHERE pipeline_stage_class IS NULL\s+AND pipeline_stage_id IS NOT NULL/i.test(
      sql,
    )
  ) {
    const [from, to] = binds as [string, string];
    const n = state.deals.filter(
      (d) =>
        d.pipeline_stage_class == null &&
        d.pipeline_stage_id != null &&
        inRange(d.created_at, from, to),
    ).length;
    return { n };
  }
  if (
    /COUNT\(\*\) AS n FROM lead_stage_events\s+WHERE to_stage_class IS NULL/i.test(
      sql,
    )
  ) {
    const [from, to] = binds as [string, string];
    const n = state.stageEvents.filter(
      (s) => s.to_stage_class == null && inRange(s.occurred_at, from, to),
    ).length;
    return { n };
  }
  if (
    /COUNT\(\*\) AS n FROM fub_appointments\s+WHERE outcome_class IS NULL/i.test(
      sql,
    )
  ) {
    const [from, to] = binds as [string, string];
    const n = state.appointments.filter(
      (a) =>
        a.outcome_class == null &&
        a.outcome_id != null &&
        inRange(a.created_at, from, to),
    ).length;
    return { n };
  }
  if (
    /SELECT MAX\(received_at\) AS last_at FROM webhook_log WHERE event = \?/.test(
      sql,
    )
  ) {
    const [event] = binds as [string];
    return { last_at: state.webhookEvents.get(event) ?? null };
  }
  if (
    /COUNT\(\*\) AS n FROM fub_deals\s+WHERE commission_value > 0/i.test(sql)
  ) {
    const [from, to] = binds as [string, string];
    const n = state.deals.filter(
      (d) =>
        (d.commission_value ?? 0) > 0 &&
        d.pipeline_stage_class !== "closed_won" &&
        inRange(d.updated_at, from, to),
    ).length;
    return { n };
  }
  if (/COUNT\(DISTINCT fub_person_id\) AS n\s+FROM fub_deals d/i.test(sql)) {
    const [from, to] = binds as [string, string];
    const closedSet = new Set(
      state.deals
        .filter(
          (d) =>
            d.pipeline_stage_class === "closed_won" &&
            inRange(d.created_at, from, to),
        )
        .map((d) => d.fub_person_id),
    );
    const inContractSet = new Set(
      state.deals
        .filter((d) => d.pipeline_stage_class === "in_contract")
        .map((d) => d.fub_person_id),
    );
    const n = [...closedSet].filter((id) => !inContractSet.has(id)).length;
    return { n };
  }

  // Anything that the inner computeTransferHandoffFunnel asks for.
  // The funnel will run with empty data and produce zeroed stages.
  if (/FROM isas/i.test(sql)) return null;
  if (/FROM settings/i.test(sql)) return null;
  if (/FROM tag_event_log/i.test(sql)) return null;
  return null;
}

function answerAll(sql: string, binds: unknown[], state: State): unknown[] {
  if (/SELECT fub_deal_id FROM fub_deals\s+WHERE pipeline_stage_class IS NULL/i.test(sql)) {
    const [from, to] = binds as [string, string];
    return state.deals
      .filter(
        (d) =>
          d.pipeline_stage_class == null &&
          d.pipeline_stage_id != null &&
          inRange(d.created_at, from, to),
      )
      .map((d) => ({ fub_deal_id: d.fub_deal_id }));
  }
  if (/SELECT id FROM lead_stage_events\s+WHERE to_stage_class IS NULL/i.test(sql)) {
    const [from, to] = binds as [string, string];
    return state.stageEvents
      .filter(
        (s) => s.to_stage_class == null && inRange(s.occurred_at, from, to),
      )
      .map((s) => ({ id: s.id }));
  }
  if (
    /SELECT fub_appointment_id FROM fub_appointments\s+WHERE outcome_class IS NULL/i.test(
      sql,
    )
  ) {
    const [from, to] = binds as [string, string];
    return state.appointments
      .filter(
        (a) =>
          a.outcome_class == null &&
          a.outcome_id != null &&
          inRange(a.created_at, from, to),
      )
      .map((a) => ({ fub_appointment_id: a.fub_appointment_id }));
  }
  if (/SELECT fub_deal_id FROM fub_deals\s+WHERE commission_value > 0/i.test(sql)) {
    const [from, to] = binds as [string, string];
    return state.deals
      .filter(
        (d) =>
          (d.commission_value ?? 0) > 0 &&
          d.pipeline_stage_class !== "closed_won" &&
          inRange(d.updated_at, from, to),
      )
      .map((d) => ({ fub_deal_id: d.fub_deal_id }));
  }
  if (/SELECT DISTINCT fub_person_id FROM fub_deals d/i.test(sql)) {
    const [from, to] = binds as [string, string];
    const inContractSet = new Set(
      state.deals
        .filter((d) => d.pipeline_stage_class === "in_contract")
        .map((d) => d.fub_person_id),
    );
    const distinct = new Set<number>();
    for (const d of state.deals) {
      if (
        d.pipeline_stage_class === "closed_won" &&
        inRange(d.created_at, from, to) &&
        !inContractSet.has(d.fub_person_id)
      ) {
        distinct.add(d.fub_person_id);
      }
    }
    return [...distinct].map((id) => ({ fub_person_id: id }));
  }

  // funnel queries return empty
  return [];
}

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-30T00:00:00Z";

describe("computeFunnelWarnings", () => {
  it("emits no warnings when data is healthy", async () => {
    const env = makeEnv(emptyState());
    const result = await computeFunnelWarnings(env, FROM, TO);
    expect(result.warnings).toEqual([]);
  });

  it("emits unmapped_pipeline_stage when deals have null class", async () => {
    const state = emptyState();
    state.deals.push({
      fub_deal_id: 1,
      fub_person_id: 555,
      pipeline_stage_id: 4123,
      pipeline_stage_class: null,
      commission_value: null,
      created_at: "2026-04-22T10:00:00Z",
      updated_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const warning = result.warnings.find(
      (w) => w.kind === "unmapped_pipeline_stage",
    );
    expect(warning).toBeDefined();
    expect(warning!.count).toBe(1);
    expect(warning!.sample_ids).toContain(1);
  });

  it("emits unmapped_lead_stage when lead stage events are unclassified", async () => {
    const state = emptyState();
    state.stageEvents.push({
      id: 7,
      to_stage_class: null,
      occurred_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const warning = result.warnings.find(
      (w) => w.kind === "unmapped_lead_stage",
    );
    expect(warning).toBeDefined();
    expect(warning!.count).toBe(1);
  });

  it("emits unmapped_appointment_outcome", async () => {
    const state = emptyState();
    state.appointments.push({
      fub_appointment_id: 11,
      fub_person_id: 555,
      outcome_id: 99,
      outcome_class: null,
      created_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const w = result.warnings.find(
      (w) => w.kind === "unmapped_appointment_outcome",
    );
    expect(w).toBeDefined();
    expect(w!.count).toBe(1);
  });

  it("emits stale_webhook_pipeline when last delivery is >24h old", async () => {
    const state = emptyState();
    const long = new Date(Date.now() - 48 * 60 * 60_000).toISOString();
    state.webhookEvents.set("appointmentsCreated", long);
    state.webhookEvents.set("dealsCreated", long);
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const stale = result.warnings.filter(
      (w) => w.kind === "stale_webhook_pipeline",
    );
    expect(stale.length).toBe(2);
    expect(stale.map((w) => w.sample_ids[0]).sort()).toEqual([
      "appointmentsCreated",
      "dealsCreated",
    ]);
  });

  it("emits commission_without_close when commission > 0 and not closed_won", async () => {
    const state = emptyState();
    state.deals.push({
      fub_deal_id: 17,
      fub_person_id: 555,
      pipeline_stage_id: 1,
      pipeline_stage_class: "in_contract",
      commission_value: 1000,
      created_at: "2026-04-22T10:00:00Z",
      updated_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const w = result.warnings.find(
      (w) => w.kind === "commission_without_close",
    );
    expect(w).toBeDefined();
    expect(w!.count).toBe(1);
    expect(w!.sample_ids).toContain(17);
  });

  it("emits close_without_in_contract when person closed without in_contract", async () => {
    const state = emptyState();
    state.deals.push({
      fub_deal_id: 21,
      fub_person_id: 555,
      pipeline_stage_id: 9,
      pipeline_stage_class: "closed_won",
      commission_value: null,
      created_at: "2026-04-22T10:00:00Z",
      updated_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    const w = result.warnings.find(
      (w) => w.kind === "close_without_in_contract",
    );
    expect(w).toBeDefined();
    expect(w!.count).toBe(1);
    expect(w!.sample_ids).toContain(555);
  });

  it("does NOT emit close_without_in_contract when person also has in_contract row", async () => {
    const state = emptyState();
    state.deals.push({
      fub_deal_id: 31,
      fub_person_id: 555,
      pipeline_stage_id: 4,
      pipeline_stage_class: "in_contract",
      commission_value: null,
      created_at: "2026-04-21T10:00:00Z",
      updated_at: "2026-04-21T10:00:00Z",
    });
    state.deals.push({
      fub_deal_id: 32,
      fub_person_id: 555,
      pipeline_stage_id: 9,
      pipeline_stage_class: "closed_won",
      commission_value: null,
      created_at: "2026-04-22T10:00:00Z",
      updated_at: "2026-04-22T10:00:00Z",
    });
    const env = makeEnv(state);
    const result = await computeFunnelWarnings(env, FROM, TO);
    expect(
      result.warnings.find((w) => w.kind === "close_without_in_contract"),
    ).toBeUndefined();
  });

  it("returns from/to in the response envelope", async () => {
    const env = makeEnv(emptyState());
    const result = await computeFunnelWarnings(env, FROM, TO);
    expect(result.from).toBe(FROM);
    expect(result.to).toBe(TO);
  });
});
