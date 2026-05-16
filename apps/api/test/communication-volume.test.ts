/**
 * @file apps/api/test/communication-volume.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (communication-volume.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { communicationWindowBounds, findLocalDayStartIso } from "../src/lib/communication-window.js";
import { computeCommunicationVolume } from "../src/services/communication-volume.js";
import type { Env } from "../src/env.js";

describe("communication-window", () => {
  it("findLocalDayStartIso resolves America/Denver midnight bracket", () => {
    const iso = findLocalDayStartIso(2026, 5, 1, "America/Denver");
    expect(iso).toMatch(/^2026-/);
    expect(new Date(iso).toISOString()).toBe(iso);
  });

  it("day window end-exclusive follows calendar day in APP_TZ", () => {
    const { fromIso, toIsoExclusive, anchorDayKey } = communicationWindowBounds(
      "2026-05-07T18:00:00.000Z",
      "day",
      "America/Denver",
    );
    expect(anchorDayKey.startsWith("2026-")).toBe(true);
    expect(fromIso < toIsoExclusive).toBe(true);
  });

  it("week window spans seven calendar days ending on anchor", () => {
    const d = communicationWindowBounds("2026-05-07T12:00:00.000Z", "week", "UTC");
    const dayMs = 86400000;
    const spanApprox = Date.parse(d.toIsoExclusive) - Date.parse(d.fromIso);
    expect(spanApprox).toBeGreaterThanOrEqual(6 * dayMs - 1000);
    expect(spanApprox).toBeLessThanOrEqual(8 * dayMs);
  });
});

describe("computeCommunicationVolume", () => {
  function makeEnv(opts: {
    roster: Array<{ fub_user_id: number; name: string | null }>;
    calls: Array<{ uid: number; n: number }>;
    msgs: Array<{ uid: number; emails: number | null; sms: number | null }>;
    appTz?: string;
  }): Env {
    return {
      APP_TZ: opts.appTz ?? "UTC",
      DB: {
        prepare(sql: string) {
          let bound: unknown[] = [];
          const stmt = {
            bind(...params: unknown[]) {
              bound = params;
              return stmt;
            },
            all() {
              if (/FROM isas/i.test(sql) && /active = 1/i.test(sql)) {
                let rows = [...opts.roster];
                if (/fub_user_id IN\s*\(/i.test(sql) && bound.length > 0) {
                  const ids = new Set(bound as number[]);
                  rows = rows.filter((r) => ids.has(r.fub_user_id));
                }
                return Promise.resolve({ results: rows });
              }
              if (/FROM calls/i.test(sql) && /json_extract/i.test(sql)) {
                return Promise.resolve({ results: opts.calls });
              }
              if (/isa_outbound_messages/i.test(sql)) {
                return Promise.resolve({ results: opts.msgs });
              }
              if (/FROM settings/i.test(sql)) {
                return Promise.resolve({ results: [] });
              }
              return Promise.resolve({ results: [] });
            },
            first() {
              return Promise.resolve(null);
            },
            run() {
              return Promise.resolve({ meta: {} });
            },
          };
          return stmt;
        },
      },
    } as unknown as Env;
  }

  it("zero-fills roster and merges calls + messages", async () => {
    const env = makeEnv({
      roster: [
        { fub_user_id: 10, name: "Isa A" },
        { fub_user_id: 20, name: "Isa B" },
      ],
      calls: [{ uid: 10, n: 3 }],
      msgs: [{ uid: 20, emails: 2, sms: 1 }],
    });
    const out = await computeCommunicationVolume(env, {
      toIso: "2026-05-01T15:00:00.000Z",
      period: "day",
      isaIds: [],
    });
    expect(out.rows).toHaveLength(2);
    const a = out.rows.find((r) => r.isa_user_id === 10)!;
    const b = out.rows.find((r) => r.isa_user_id === 20)!;
    expect(a.calls_made).toBe(3);
    expect(a.emails_sent).toBe(0);
    expect(b.calls_made).toBe(0);
    expect(b.emails_sent).toBe(2);
    expect(b.sms_sent).toBe(1);
    expect(out.gauge_max.calls).toBeGreaterThanOrEqual(3);
  });

  it("respects isaIds chip filter on roster", async () => {
    const env = makeEnv({
      roster: [{ fub_user_id: 10, name: "Only" }],
      calls: [],
      msgs: [],
    });
    const out = await computeCommunicationVolume(env, {
      toIso: "2026-05-01T15:00:00.000Z",
      period: "day",
      isaIds: [10],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.isa_user_id).toBe(10);
  });
});
