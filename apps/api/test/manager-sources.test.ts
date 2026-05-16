/**
 * @file apps/api/test/manager-sources.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (manager-sources.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { managerRoute } from "../src/routes/manager.js";

describe("GET /api/manager/sources", () => {
  it("merges dial, conv, transfer, talk, unique maps and computes rates", async () => {
    const db = {
      prepare(sql: string) {
        let params: unknown[] = [];
        return {
          bind(...bound: unknown[]) {
            params = [...bound];
            return this;
          },
          all<T>(): Promise<{ results: T[] }> {
            if (/FROM settings/i.test(sql)) {
              return Promise.resolve({ results: [] as T[] });
            }
            if (/ORDER BY n DESC/i.test(sql) && /COUNT\(\*\) AS n/i.test(sql)) {
              expect(params).toHaveLength(2);
              return Promise.resolve({
                results: [
                  { source: "Zillow", n: 10 },
                  { source: "Realtor.com", n: 4 },
                ] as T[],
              });
            }
            if (/COALESCE\(c\.duration, c\.duration_seconds, 0\) >= \?/i.test(sql)) {
              expect(params[0]).toBe(60);
              return Promise.resolve({
                results: [
                  { source: "Zillow", n: 6 },
                  { source: "Realtor.com", n: 2 },
                ] as T[],
              });
            }
            if (/FROM transfer_events te/i.test(sql)) {
              return Promise.resolve({
                results: [
                  { source: "Zillow", n: 2 },
                  { source: "Other", n: 1 },
                ] as T[],
              });
            }
            if (/SUM\(COALESCE/i.test(sql)) {
              return Promise.resolve({
                results: [
                  { source: "Zillow", talk_time_seconds: 600 },
                  { source: "Realtor.com", talk_time_seconds: 120 },
                ] as T[],
              });
            }
            if (/COUNT\(DISTINCT c\.fub_person_id\)/i.test(sql)) {
              return Promise.resolve({
                results: [
                  { source: "Zillow", n: 8 },
                  { source: "Realtor.com", n: 3 },
                ] as T[],
              });
            }
            throw new Error(`Unhandled SQL in manager/sources test: ${sql.slice(0, 140)}`);
          },
        };
      },
    };
    const env = { DB: db, APP_TZ: "America/Denver" } as unknown as Env;
    const res = await managerRoute.request("http://local/sources", {}, env);
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      window: { from: string; to_exclusive: string };
      rows: Array<{
        source: string;
        dials: number;
        conversations: number;
        transfers: number;
        talk_time_seconds: number;
        unique_leads_dialed: number;
        conversation_rate: number;
        transfer_rate: number;
      }>;
    };
    expect(j.window.from).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(j.window.to_exclusive).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const zillow = j.rows.find((r) => r.source === "Zillow");
    expect(zillow).toEqual({
      source: "Zillow",
      dials: 10,
      conversations: 6,
      transfers: 2,
      talk_time_seconds: 600,
      unique_leads_dialed: 8,
      conversation_rate: 0.6,
      transfer_rate: 0.2,
    });

    const realtor = j.rows.find((r) => r.source === "Realtor.com");
    expect(realtor?.transfer_rate).toBe(0);
    expect(realtor?.conversation_rate).toBe(0.5);

    const other = j.rows.find((r) => r.source === "Other");
    expect(other).toEqual({
      source: "Other",
      dials: 0,
      conversations: 0,
      transfers: 1,
      talk_time_seconds: 0,
      unique_leads_dialed: 0,
      conversation_rate: 0,
      transfer_rate: 1,
    });
  });
});
