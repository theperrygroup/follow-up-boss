/**
 * @file apps/api/test/manager-speed-to-lead-detail.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (manager-speed-to-lead-detail.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { managerRoute } from "../src/routes/manager.js";

type LeadRow = {
  fub_person_id: number;
  phone: string | null;
  email: string | null;
  created_at_unix: number;
  first_call_unix: number;
  response_seconds: number;
};

function makeEnv(results: LeadRow[]): Env {
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          params = bound;
          return this;
        },
        all<T>(): Promise<{ results: T[] }> {
          if (/FROM leads/i.test(sql) && /LIMIT\s+\?/i.test(sql)) {
            expect(params.length).toBe(3);
            return Promise.resolve({ results: results as T[] });
          }
          throw new Error(`Unhandled SQL in speed-to-lead-detail test: ${sql.slice(0, 120)}`);
        },
      };
    },
  };
  return { DB: db, APP_TZ: "UTC" } as unknown as Env;
}

describe("GET /api/manager/speed-to-lead-detail", () => {
  it("returns rows, app_tz, window, and truncated=false when under cap", async () => {
    const results: LeadRow[] = [
      {
        fub_person_id: 42,
        phone: "+15551212",
        email: "a@example.com",
        created_at_unix: 1_700_000_000,
        first_call_unix: 1_700_000_120,
        response_seconds: 120,
      },
    ];
    const env = makeEnv(results);
    const res = await managerRoute.request("http://local/speed-to-lead-detail", {}, env);
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      window: { from: string; to_exclusive: string };
      app_tz: string;
      truncated: boolean;
      rows: LeadRow[];
    };
    expect(j.app_tz).toBe("UTC");
    expect(j.window.from).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(j.window.to_exclusive).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(j.truncated).toBe(false);
    expect(j.rows).toHaveLength(1);
    expect(j.rows[0]?.fub_person_id).toBe(42);
    expect(j.rows[0]?.response_seconds).toBe(120);
    expect(j.rows[0]?.phone).toBe("+15551212");
  });

  it("truncates to 500 rows and sets truncated=true when DB returns 501", async () => {
    const results: LeadRow[] = Array.from({ length: 501 }, (_, i) => ({
      fub_person_id: 10_000 + i,
      phone: null,
      email: null,
      created_at_unix: 1_700_000_000 + i,
      first_call_unix: 1_700_000_060 + i,
      response_seconds: 60,
    }));
    const env = makeEnv(results);
    const res = await managerRoute.request("http://local/speed-to-lead-detail", {}, env);
    expect(res.status).toBe(200);
    const j = (await res.json()) as { truncated: boolean; rows: LeadRow[] };
    expect(j.truncated).toBe(true);
    expect(j.rows).toHaveLength(500);
    expect(j.rows[499]?.fub_person_id).toBe(10_000 + 499);
  });

  it("joins speed_leads_list_members when SPEED_LEADS_SMART_LIST_ID is set", async () => {
    let boundParams: unknown[] = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...bound: unknown[]) {
            boundParams = bound;
            return {
              all<T>(): Promise<{ results: T[] }> {
                expect(sql).toMatch(/speed_leads_list_members/);
                expect(sql).toMatch(/fub_created_at/);
                expect(bound.length).toBe(4);
                return Promise.resolve({ results: [] as T[] });
              },
            };
          },
        };
      },
    };
    const env = {
      DB: db,
      APP_TZ: "UTC",
      SPEED_LEADS_SMART_LIST_ID: "277",
      SPEED_LEADS_MAX_AGE_DAYS: "3",
    } as unknown as Env;
    const res = await managerRoute.request("http://local/speed-to-lead-detail", {}, env);
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      speed_leads_smart_list_id: number | null;
      speed_leads_list_filter_active: boolean;
      rows: unknown[];
    };
    expect(j.speed_leads_smart_list_id).toBe(277);
    expect(j.speed_leads_list_filter_active).toBe(true);
    expect(j.rows).toHaveLength(0);
    expect(boundParams[0]).toBe(277);
  });
});
