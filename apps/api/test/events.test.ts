/**
 * @file apps/api/test/events.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (events.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  RECENT_EVENTS_CONVERSATION_MAX_SEC,
  RECENT_EVENTS_CONVERSATION_MIN_SEC,
  RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC,
  RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC,
  RECENT_EVENTS_TRANSCRIPT_MAX_CHARS,
  capRecentEventTranscript,
} from "../src/lib/recent-events-call-fields.js";
import { eventsRoute, parseIsaUserIdsParam } from "../src/routes/events.js";

interface QueryCapture {
  sql: string;
  params: unknown[];
}

function makeEnv(sampleRows: Record<string, unknown>[]) {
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
          if (/FROM tag_events te/i.test(sql)) {
            return Promise.resolve({ results: sampleRows }) as Promise<{ results: T[] }>;
          }
          throw new Error(`Unhandled SQL in test: ${sql}`);
        },
      };
    },
  };

  const env = { DB: db } as unknown as Env;
  return { env, queries };
}

describe("GET /api/events/recent", () => {
  const tailBind = ["-14 days", "-14 days"] as const;

  it("returns enriched rows from tag_events", async () => {
    const rows = [
      {
        id: 9,
        tag: "ISA_TRANSFER_SUCCESSFUL",
        fub_person_id: 100,
        isa_user_id: 7,
        occurred_at: "2026-04-26T12:00:00.000Z",
        isa_name: "Alex ISA",
        lead_phone: "555-0100",
        lead_email: null,
        lead_source: "Zillow",
        lead_url: "https://example.com/lead",
        last_outbound_fub_call_id: null,
        last_outbound_called_at: null,
        last_outbound_duration_seconds: null,
        last_outbound_recording_url: null,
        last_outbound_transcript: null,
      },
    ];
    const { env } = makeEnv(rows);

    const res = await eventsRoute.request("http://local/recent?limit=30", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: typeof rows; hasMore: boolean };
    expect(body.rows).toEqual(rows);
    expect(body.hasMore).toBe(false);
  });

  it("truncates oversized transcript in the JSON response", async () => {
    const long = "x".repeat(RECENT_EVENTS_TRANSCRIPT_MAX_CHARS + 500);
    const rows = [
      {
        id: 1,
        tag: "ISA-VIEWED",
        fub_person_id: 200,
        isa_user_id: 1,
        occurred_at: "2026-05-01T00:00:00.000Z",
        isa_name: null,
        lead_phone: null,
        lead_email: null,
        lead_source: null,
        lead_url: null,
        last_outbound_fub_call_id: 900,
        last_outbound_called_at: "2026-04-30T12:00:00.000Z",
        last_outbound_duration_seconds: 45,
        last_outbound_recording_url: null,
        last_outbound_transcript: long,
      },
    ];
    const { env } = makeEnv(rows);

    const res = await eventsRoute.request("http://local/recent?limit=10", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Array<{ last_outbound_transcript: string | null }> };
    const t = body.rows[0]?.last_outbound_transcript;
    expect(t).toBeTruthy();
    expect(t!.length).toBeLessThanOrEqual(RECENT_EVENTS_TRANSCRIPT_MAX_CHARS + 40);
    expect(t).toContain("truncated for API");
  });

  it("nulls non-http recording_url from the JSON response (FUB privacy placeholder)", async () => {
    const rows = [
      {
        id: 2,
        tag: "ISA-VIEWED",
        fub_person_id: 201,
        isa_user_id: 2,
        occurred_at: "2026-05-02T00:00:00.000Z",
        isa_name: null,
        lead_phone: null,
        lead_email: null,
        lead_source: null,
        lead_url: null,
        last_outbound_fub_call_id: 901,
        last_outbound_called_at: "2026-05-01T12:00:00.000Z",
        last_outbound_duration_seconds: 90,
        last_outbound_recording_url: "* Recording URL is hidden for privacy reasons *",
        last_outbound_transcript: null,
      },
    ];
    const { env } = makeEnv(rows);

    const res = await eventsRoute.request("http://local/recent?limit=10", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Array<{ last_outbound_recording_url: string | null }> };
    expect(body.rows[0]?.last_outbound_recording_url).toBeNull();
  });

  it("uses default limit 50 when limit is omitted", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([...tailBind, 51]);
  });

  it("caps limit at 200", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent?limit=9999", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([...tailBind, 201]);
  });

  it("falls back to 50 for invalid limit", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request("http://local/recent?limit=abc", {}, env);
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([...tailBind, 51]);
  });

  it("orders by occurred_at desc then id desc for stable paging", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/ORDER BY te\.occurred_at DESC,\s*te\.id DESC/i);
  });

  it("joins ranked outbound calls with a recency window", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/ROW_NUMBER\(\)/i);
    expect(q?.sql).toMatch(/datetime\('now', \?\)/i);
    expect(q?.params).toEqual([...tailBind, 11]);
  });

  it("scopes rows to the active ISA roster (isas.active = 1)", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/INNER JOIN isas i ON/i);
    expect(q?.sql).toMatch(/i\.active\s*=\s*1/i);
    expect(q?.sql).toMatch(/i\.departed_at\s+IS\s+NULL/i);
  });

  it("adds isaUserIds IN filter and binds after duration filters", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request(
      "http://local/recent?limit=10&isaUserIds=428,335&callFilter=conversation",
      {},
      env,
    );

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/te\.isa_user_id IN \(\?, \?\)/i);
    expect(q?.params).toEqual([
      ...tailBind,
      RECENT_EVENTS_CONVERSATION_MIN_SEC,
      RECENT_EVENTS_CONVERSATION_MAX_SEC,
      428,
      335,
      11,
    ]);
  });

  it("returns 400 for invalid isaUserIds", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request(
      "http://local/recent?limit=10&isaUserIds=abc",
      {},
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_isa_user_ids");
    expect(queries.length).toBe(0);
  });

  it("adds conversation duration filter and binds when callFilter=conversation", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10&callFilter=conversation", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/COALESCE\(c_isa\.duration_sec, c_any\.duration_sec\) >= \?/i);
    expect(q?.sql).toMatch(/COALESCE\(c_isa\.duration_sec, c_any\.duration_sec\) < \?/i);
    expect(q?.params).toEqual([
      ...tailBind,
      RECENT_EVENTS_CONVERSATION_MIN_SEC,
      RECENT_EVENTS_CONVERSATION_MAX_SEC,
      11,
    ]);
  });

  it("adds outbound 30–90s duration filter and binds when callFilter=outbound_30_90", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10&callFilter=outbound_30_90", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/COALESCE\(c_isa\.duration_sec, c_any\.duration_sec\) >= \?/i);
    expect(q?.sql).toMatch(/COALESCE\(c_isa\.duration_sec, c_any\.duration_sec\) < \?/i);
    expect(q?.params).toEqual([
      ...tailBind,
      RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC,
      RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC,
      11,
    ]);
  });

  it("ignores unknown callFilter values", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10&callFilter=nope", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).not.toMatch(/COALESCE\(c_isa\.duration_sec, c_any\.duration_sec\) >= \?/i);
    expect(q?.params).toEqual([...tailBind, 11]);
  });

  it("adds cursor predicate when beforeOccurredAt and beforeId are both set", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request(
      "http://local/recent?limit=10&beforeOccurredAt=2026-05-01T00:00:00.000Z&beforeId=42",
      {},
      env,
    );

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/te\.occurred_at < \?/i);
    expect(q?.sql).toMatch(/te\.id < \?/i);
    expect(q?.params).toEqual([...tailBind, "2026-05-01T00:00:00.000Z", "2026-05-01T00:00:00.000Z", 42, 11]);
  });

  it("omits cursor when beforeId is missing even if beforeOccurredAt is set", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request("http://local/recent?limit=10&beforeOccurredAt=2026-05-01T00:00:00.000Z", {}, env);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).not.toMatch(/te\.occurred_at < \?/i);
    expect(q?.params).toEqual([...tailBind, 11]);
  });

  it("returns hasMore true when DB returns one extra row", async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      id: i + 1,
      tag: "ISA-VIEWED",
      fub_person_id: 200 + i,
      isa_user_id: 1,
      occurred_at: "2026-05-01T00:00:00.000Z",
      isa_name: null,
      lead_phone: null,
      lead_email: null,
      lead_source: null,
      lead_url: null,
      last_outbound_fub_call_id: null,
      last_outbound_called_at: null,
      last_outbound_duration_seconds: null,
      last_outbound_recording_url: null,
      last_outbound_transcript: null,
    }));
    const { env } = makeEnv(eleven);

    const res = await eventsRoute.request("http://local/recent?limit=10", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: unknown[]; hasMore: boolean };
    expect(body.rows).toHaveLength(10);
    expect(body.hasMore).toBe(true);
  });

  const rangeFrom = "2026-04-01T00:00:00.000Z";
  const rangeTo = "2026-04-30T23:59:59.999Z";

  it("adds occurred_at range filter and binds after lookback when both range params set", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request(
      `http://local/recent?limit=10&fromOccurredAt=${encodeURIComponent(rangeFrom)}&toOccurredAt=${encodeURIComponent(rangeTo)}`,
      {},
      env,
    );
    expect(res.status).toBe(200);

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.sql).toMatch(/datetime\(te\.occurred_at\) >= datetime\(\?\)/i);
    expect(q?.sql).toMatch(/datetime\(te\.occurred_at\) <= datetime\(\?\)/i);
    expect(q?.params).toEqual([...tailBind, rangeFrom, rangeTo, 11]);
  });

  it("binds range before conversation and cursor", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request(
      `http://local/recent?limit=10&fromOccurredAt=${encodeURIComponent(rangeFrom)}&toOccurredAt=${encodeURIComponent(rangeTo)}&callFilter=conversation&beforeOccurredAt=2026-05-01T00:00:00.000Z&beforeId=42`,
      {},
      env,
    );

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([
      ...tailBind,
      rangeFrom,
      rangeTo,
      RECENT_EVENTS_CONVERSATION_MIN_SEC,
      RECENT_EVENTS_CONVERSATION_MAX_SEC,
      "2026-05-01T00:00:00.000Z",
      "2026-05-01T00:00:00.000Z",
      42,
      11,
    ]);
  });

  it("binds range before outbound_30_90 filter and cursor", async () => {
    const { env, queries } = makeEnv([]);

    await eventsRoute.request(
      `http://local/recent?limit=10&fromOccurredAt=${encodeURIComponent(rangeFrom)}&toOccurredAt=${encodeURIComponent(rangeTo)}&callFilter=outbound_30_90&beforeOccurredAt=2026-05-01T00:00:00.000Z&beforeId=42`,
      {},
      env,
    );

    const q = queries.find((x) => x.sql.includes("FROM tag_events te"));
    expect(q?.params).toEqual([
      ...tailBind,
      rangeFrom,
      rangeTo,
      RECENT_EVENTS_OUTBOUND_30_90_MIN_SEC,
      RECENT_EVENTS_OUTBOUND_30_90_MAX_SEC,
      "2026-05-01T00:00:00.000Z",
      "2026-05-01T00:00:00.000Z",
      42,
      11,
    ]);
  });

  it("returns 400 when only fromOccurredAt is set", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request(
      `http://local/recent?limit=10&fromOccurredAt=${encodeURIComponent(rangeFrom)}`,
      {},
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("occurred_at_range_incomplete");
    expect(queries.length).toBe(0);
  });

  it("returns 400 when only toOccurredAt is set", async () => {
    const { env, queries } = makeEnv([]);

    const res = await eventsRoute.request(
      `http://local/recent?limit=10&toOccurredAt=${encodeURIComponent(rangeTo)}`,
      {},
      env,
    );
    expect(res.status).toBe(400);
    expect(queries.length).toBe(0);
  });

  it("returns 400 when from is after to", async () => {
    const { env } = makeEnv([]);

    const res = await eventsRoute.request(
      `http://local/recent?limit=10&fromOccurredAt=${encodeURIComponent(rangeTo)}&toOccurredAt=${encodeURIComponent(rangeFrom)}`,
      {},
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("occurred_at_range_inverted");
  });

  it("returns 400 when range span exceeds max days", async () => {
    const { env } = makeEnv([]);

    const res = await eventsRoute.request(
      "http://local/recent?limit=10&fromOccurredAt=2020-01-01T00:00:00.000Z&toOccurredAt=2022-06-01T00:00:00.000Z",
      {},
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("occurred_at_range_too_large");
  });

  it("returns 400 for non-ISO occurred_at values", async () => {
    const { env } = makeEnv([]);

    const res = await eventsRoute.request(
      "http://local/recent?limit=10&fromOccurredAt=not-a-date&toOccurredAt=2026-05-01T00:00:00.000Z",
      {},
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_occurred_at_range");
  });
});

describe("parseIsaUserIdsParam", () => {
  it("parses comma-separated positive integers", () => {
    expect(parseIsaUserIdsParam("428,335")).toEqual({ ok: true, ids: [428, 335] });
  });

  it("dedupes duplicate ids", () => {
    expect(parseIsaUserIdsParam("1,1,2")).toEqual({ ok: true, ids: [1, 2] });
  });

  it("rejects non-numeric tokens", () => {
    expect(parseIsaUserIdsParam("428,abc")).toEqual({
      ok: false,
      error: "invalid_isa_user_ids",
    });
  });
});

describe("capRecentEventTranscript", () => {
  it("returns null for non-strings and empty strings", () => {
    expect(capRecentEventTranscript(null)).toBeNull();
    expect(capRecentEventTranscript(undefined)).toBeNull();
    expect(capRecentEventTranscript(1)).toBeNull();
    expect(capRecentEventTranscript("")).toBeNull();
  });

  it("returns short text unchanged", () => {
    expect(capRecentEventTranscript("hello")).toBe("hello");
  });
});
