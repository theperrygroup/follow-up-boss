/**
 * @file apps/api/test/janus-validator.test.ts
 * @purpose Vitest coverage for the frozen Janus v1.12.1 payload validator.
 * @connections apps/api/src/janus/validate.ts, apps/api/src/janus/__fixtures__/sample-payload.json
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-20
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateJanusSyncPayload } from "../src/janus/validate.js";

const SAMPLE_PATH = fileURLToPath(
  new URL("../src/janus/__fixtures__/sample-payload.json", import.meta.url),
);
const sampleText = readFileSync(SAMPLE_PATH, "utf8");
const sample = JSON.parse(sampleText) as Record<string, unknown>;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe("validateJanusSyncPayload — happy path", () => {
  it("accepts the canonical sample payload and returns typed value", () => {
    const result = validateJanusSyncPayload(sample);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.subdomain).toBe("theperry2");
      expect(result.value.syncTimestamp).toBe(1747776123456);
      expect(result.value.status).toBe("active");
      expect(result.value.dials).toBe(38);
      expect(result.value.leads.viewed).toBe(45);
      expect(result.value.log).toHaveLength(5);
      expect(result.value.log[0]?.action).toBe("Transfer OK");
      expect(result.value.log[0]?.rawTag).toBe("ISA_TRANSFER_SUCCESSFUL");
    }
  });

  it("accepts an empty log array (still valid)", () => {
    const body = clone(sample);
    body.log = [];
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(true);
  });

  it("accepts status not_started and paused", () => {
    for (const status of ["not_started", "paused"] as const) {
      const body = clone(sample);
      body.status = status;
      const result = validateJanusSyncPayload(body);
      expect(result.ok).toBe(true);
    }
  });

  /** Janus v1.14 "Verify Connection" minimal probe (empty session). */
  it("accepts Verify Connection probe (not_started, all-zero counters, empty log)", () => {
    const probe = {
      subdomain: "theperry2",
      syncTimestamp: 1716253920000,
      status: "not_started",
      elapsedMs: 0,
      totalTouched: 0,
      dials: 0,
      transfers: 0,
      recycled: 0,
      agentBusy: 0,
      transferFailed: 0,
      connectRate: 0,
      transferRate: 0,
      dialsPerHour: 0,
      leads: {
        viewed: 0,
        working: 0,
        recycled: 0,
        transferOk: 0,
        agentBusy: 0,
        transferFailed: 0,
        handoff: 0,
      },
      log: [],
    };
    const result = validateJanusSyncPayload(probe);
    expect(result.ok).toBe(true);
  });
});

describe("validateJanusSyncPayload — negatives", () => {
  it("rejects a non-object body", () => {
    const result = validateJanusSyncPayload("nope");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details[0]).toMatch(/JSON object/);
    }
  });

  it("rejects missing leads", () => {
    const body = clone(sample);
    delete body.leads;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /leads/i.test(d))).toBe(true);
    }
  });

  it("rejects missing leads.handoff key", () => {
    const body = clone(sample) as { leads: Record<string, number> };
    delete body.leads.handoff;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /leads\.handoff/i.test(d))).toBe(true);
    }
  });

  it("rejects status='running' (not in enum)", () => {
    const body = clone(sample);
    body.status = "running";
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /status/i.test(d))).toBe(true);
    }
  });

  it("rejects log of length 16 (cap is 15)", () => {
    const body = clone(sample) as { log: Array<Record<string, unknown>> };
    const seed = body.log[0]!;
    body.log = Array.from({ length: 16 }, (_, i) => ({ ...seed, leadId: String(i) }));
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /at most 15/i.test(d))).toBe(true);
    }
  });

  it("rejects connectRate=101 (out of [0,100])", () => {
    const body = clone(sample);
    body.connectRate = 101;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /connectRate/i.test(d))).toBe(true);
    }
  });

  it("rejects fractional dials (1.5)", () => {
    const body = clone(sample);
    body.dials = 1.5;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /dials/i.test(d))).toBe(true);
    }
  });

  it("rejects log[0].action='Transfer Successful' (not in enum)", () => {
    const body = clone(sample) as { log: Array<Record<string, unknown>> };
    body.log[0]!.action = "Transfer Successful";
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /log\[0\]\.action/i.test(d))).toBe(true);
    }
  });

  it("rejects negative integers for required counters", () => {
    const body = clone(sample);
    body.totalTouched = -1;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /totalTouched/i.test(d))).toBe(true);
    }
  });

  it("rejects non-finite syncTimestamp (NaN)", () => {
    const body = clone(sample);
    body.syncTimestamp = Number.NaN;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /syncTimestamp/i.test(d))).toBe(true);
    }
  });

  it("rejects empty subdomain", () => {
    const body = clone(sample);
    body.subdomain = "";
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.details.some((d) => /subdomain/i.test(d))).toBe(true);
    }
  });

  it("rejects log entry missing rawTag", () => {
    const body = clone(sample) as { log: Array<Record<string, unknown>> };
    delete body.log[0]!.rawTag;
    const result = validateJanusSyncPayload(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.details.some((d) => /log\[0\]\.rawTag/i.test(d)),
      ).toBe(true);
    }
  });
});
