/**
 * @file apps/api/test/transfer-handoff-funnel-diagnostics.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (transfer-handoff-funnel-diagnostics.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { computeTransferHandoffFunnelDiagnostics } from "../src/services/transfer-handoff-funnel-diagnostics.js";
import { TRANSFER_HANDOFF_FUNNEL_COHORT_RULE } from "../src/services/transfer-handoff-funnel.js";
import type { Env } from "../src/env.js";

interface CountSpec {
  pattern: RegExp;
  value: number;
}
interface State {
  counts: CountSpec[];
  webhookFreshness: Map<string, string | null>;
}

function makeEnv(state: State): Env {
  const stmt = (sql: string) => {
    const exec = (binds: unknown[]) => ({
      first(): Promise<unknown> {
        if (/SELECT MAX\(received_at\) AS last_at FROM webhook_log/i.test(sql)) {
          const ev = binds[0] as string;
          return Promise.resolve({
            last_at: state.webhookFreshness.get(ev) ?? null,
          });
        }
        if (/SELECT COUNT\(\*\) AS n FROM/i.test(sql)) {
          const match = state.counts.find((c) => c.pattern.test(sql));
          return Promise.resolve({ n: match?.value ?? 0 });
        }
        return Promise.resolve(null);
      },
      all<T = unknown>(): Promise<{ results: T[] }> {
        return Promise.resolve({ results: [] });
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
  return {
    DB: { prepare: (sql: string) => stmt(sql) },
  } as unknown as Env;
}

const FROM = "2026-04-20T00:00:00Z";
const TO = "2026-04-30T00:00:00Z";

describe("computeTransferHandoffFunnelDiagnostics", () => {
  it("returns the cohort_rule constant for traceability", async () => {
    const env = makeEnv({ counts: [], webhookFreshness: new Map() });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.cohort_rule).toBe(TRANSFER_HANDOFF_FUNNEL_COHORT_RULE);
    expect(r.from).toBe(FROM);
    expect(r.to).toBe(TO);
  });

  it("returns zeroed source-table counts when DB is empty", async () => {
    const env = makeEnv({ counts: [], webhookFreshness: new Map() });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.source_table_rows.fub_appointments).toBe(0);
    expect(r.source_table_rows.fub_deals).toBe(0);
    expect(r.source_table_rows.lead_stage_events).toBe(0);
    expect(r.source_table_rows.lead_assignments).toBe(0);
    expect(r.source_table_rows.transfer_events).toBe(0);
    expect(r.source_table_rows.calls).toBe(0);
  });

  it("populates source-table counts from D1", async () => {
    const env = makeEnv({
      counts: [
        { pattern: /FROM fub_appointments WHERE created_at/i, value: 12 },
        { pattern: /FROM fub_deals WHERE created_at/i, value: 8 },
        { pattern: /FROM lead_stage_events WHERE occurred_at/i, value: 17 },
        { pattern: /FROM lead_assignments WHERE changed_at/i, value: 4 },
        { pattern: /FROM transfer_events WHERE transferred_at/i, value: 30 },
        { pattern: /FROM calls WHERE called_at/i, value: 215 },
      ],
      webhookFreshness: new Map(),
    });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.source_table_rows).toEqual({
      fub_appointments: 12,
      fub_deals: 8,
      lead_stage_events: 17,
      lead_assignments: 4,
      transfer_events: 30,
      calls: 215,
    });
  });

  it("returns map_coverage with mapped+unmapped split", async () => {
    const env = makeEnv({
      counts: [
        { pattern: /FROM pipeline_stage_map$/i, value: 24 },
        { pattern: /FROM pipeline_stage_map WHERE stage_class = 'unmapped'/i, value: 7 },
        { pattern: /FROM lead_stage_map$/i, value: 11 },
        { pattern: /FROM lead_stage_map WHERE stage_class = 'unmapped'/i, value: 2 },
        { pattern: /FROM appointment_outcome_map$/i, value: 5 },
        { pattern: /FROM appointment_outcome_map WHERE outcome_class = 'unmapped'/i, value: 1 },
      ],
      webhookFreshness: new Map(),
    });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.map_coverage).toEqual({
      pipeline_stage_map_total: 24,
      pipeline_stage_map_unmapped: 7,
      lead_stage_map_total: 11,
      lead_stage_map_unmapped: 2,
      appointment_outcome_map_total: 5,
      appointment_outcome_map_unmapped: 1,
    });
  });

  it("populates webhook_freshness with MAX(received_at) per event", async () => {
    const env = makeEnv({
      counts: [],
      webhookFreshness: new Map([
        ["appointmentsCreated", "2026-04-29T22:00:00Z"],
        ["appointmentsUpdated", "2026-04-29T22:30:00Z"],
        ["dealsCreated", "2026-04-29T20:00:00Z"],
        ["dealsUpdated", null],
        ["peopleStageUpdated", "2026-04-29T18:00:00Z"],
      ]),
    });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.webhook_freshness).toEqual({
      appointmentsCreated: "2026-04-29T22:00:00Z",
      appointmentsUpdated: "2026-04-29T22:30:00Z",
      dealsCreated: "2026-04-29T20:00:00Z",
      dealsUpdated: null,
      peopleStageUpdated: "2026-04-29T18:00:00Z",
    });
  });

  it("includes cohort_total fields from the underlying funnel call", async () => {
    const env = makeEnv({ counts: [], webhookFreshness: new Map() });
    const r = await computeTransferHandoffFunnelDiagnostics(env, FROM, TO);
    expect(r.cohort_total).toBeDefined();
    expect(r.cohort_total_live).toBeDefined();
    expect(r.cohort_total_handoff).toBeDefined();
    expect(typeof r.cohort_total).toBe("number");
  });
});
