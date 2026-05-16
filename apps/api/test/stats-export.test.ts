/**
 * @file apps/api/test/stats-export.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (stats-export.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { statsRoute } from "../src/routes/stats.js";

interface TransferRow {
  id: number;
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  transferred_at: string;
  status: "monitoring" | "resolved" | "stale";
  transferred_to_agent_id: number | null;
  transferred_to_agent_name: string | null;
  agent_assigned_at: string | null;
  monitor_until: string;
  qa_status: "pending" | "approved" | "rejected";
  qa_status_at: string | null;
  lead_phone: string | null;
  lead_email: string | null;
  lead_source: string | null;
  lead_url: string | null;
}

interface CallRow {
  fub_call_id: number;
  transfer_event_id: number;
  called_at: string;
  duration_seconds: number;
  outcome: string | null;
  is_incoming: 0 | 1;
  recording_url: string | null;
}

interface QueryCapture {
  sql: string;
  params: unknown[];
}

function makeEnv(transferRows: TransferRow[], callRows: CallRow[]) {
  const queries: QueryCapture[] = [];
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          params = bound;
          return this;
        },
        all<T>() {
          queries.push({ sql, params: [...params] });
          if (sql.includes("FROM transfer_events te")) {
            return Promise.resolve({ results: transferRows }) as Promise<{ results: T[] }>;
          }
          if (sql.includes("FROM calls WHERE transfer_event_id IN")) {
            return Promise.resolve({ results: callRows }) as Promise<{ results: T[] }>;
          }
          throw new Error(`Unhandled SQL in test: ${sql}`);
        },
      };
    },
  };

  const env = { DB: db, APP_TZ: "UTC" } as unknown as Env;
  return { env, queries };
}

describe("GET /transfer-events/export.csv", () => {
  it("returns CSV with escaped fields and aggregated calls", async () => {
    const { env } = makeEnv(
      [
        {
          id: 44,
          fub_person_id: 301635,
          isa_user_id: 101,
          isa_name: 'A "Quoted", ISA',
          transferred_at: "2026-04-26T15:00:00.000Z",
          status: "resolved",
          transferred_to_agent_id: 202,
          transferred_to_agent_name: "Agent Smith",
          agent_assigned_at: "2026-04-26T15:04:00.000Z",
          monitor_until: "2026-04-26T16:00:00.000Z",
          qa_status: "approved",
          qa_status_at: "2026-04-26T15:30:00.000Z",
          lead_phone: "555-111-2222",
          lead_email: "lead@example.com",
          lead_source: 'Google, "Ads"',
          lead_url: "https://example.com/lead/301635",
        },
      ],
      [
        {
          fub_call_id: 9001,
          transfer_event_id: 44,
          called_at: "2026-04-26T15:10:00.000Z",
          duration_seconds: 95,
          outcome: "Connected",
          is_incoming: 0,
          recording_url: "https://rec.example/9001",
        },
        {
          fub_call_id: 9002,
          transfer_event_id: 44,
          called_at: "2026-04-26T15:20:00.000Z",
          duration_seconds: 30,
          outcome: 'Left voicemail, "callback"',
          is_incoming: 1,
          recording_url: null,
        },
      ],
    );

    const res = await statsRoute.request(
      "http://local/transfer-events/export.csv?from=2026-04-26T00%3A00%3A00.000Z&to=2026-04-27T00%3A00%3A00.000Z",
      {},
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain("attachment; filename=");

    const csv = await res.text();
    const lines = csv.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("transfer_id,fub_person_id");
    expect(lines[1]).toContain('"A ""Quoted"", ISA"');
    expect(lines[1]).toContain('"Google, ""Ads"""');
    expect(lines[1]).toContain(",2,");
    expect(lines[1]).toContain('outcome=Left voicemail, ""callback""');
  });

  it("wires status and isaIds filters into the transfer query", async () => {
    const from = "2026-04-20T00:00:00.000Z";
    const to = "2026-04-21T00:00:00.000Z";
    const { env, queries } = makeEnv([], []);

    const res = await statsRoute.request(
      `http://local/transfer-events/export.csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&status=resolved&isaIds=9,12`,
      {},
      env,
    );
    expect(res.status).toBe(200);

    const transferQuery = queries.find((q) => q.sql.includes("FROM transfer_events te"));
    expect(transferQuery).toBeDefined();
    expect(transferQuery?.sql).toContain("ORDER BY te.transferred_at DESC");
    expect(transferQuery?.sql).not.toContain("LIMIT ?");
    expect(transferQuery?.params).toEqual([from, to, "resolved", 9, 12]);
  });

  it("wires qaStatus into the transfer export query", async () => {
    const from = "2026-04-20T00:00:00.000Z";
    const to = "2026-04-21T00:00:00.000Z";
    const { env, queries } = makeEnv([], []);

    const res = await statsRoute.request(
      `http://local/transfer-events/export.csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&qaStatus=approved&isaIds=9`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const transferQuery = queries.find((q) => q.sql.includes("FROM transfer_events te"));
    expect(transferQuery?.sql).toContain("te.qa_status = ?");
    expect(transferQuery?.params).toEqual([from, to, "approved", 9]);
  });
});
