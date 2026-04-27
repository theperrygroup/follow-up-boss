import { describe, expect, it } from "vitest";
import { computeQualityFunnel } from "../src/services/quality-funnel.js";
import type { Env } from "../src/env.js";

interface CatalogRow {
  ord: number;
  key: string;
  label: string;
  status: "verified" | "pending";
  hint: string;
  source: string;
}

interface TagEvent {
  fub_person_id: number;
  occurred_at: string;
}

interface TransferEvent {
  id: number;
  fub_person_id: number;
  transferred_at: string;
  agent_id: number | null;
  status: "monitoring" | "resolved" | "stale";
}

interface CallRow {
  transfer_event_id: number;
  duration_seconds: number;
}

interface State {
  catalog: CatalogRow[];
  tagEvents: TagEvent[];
  transferEvents: TransferEvent[];
  calls: CallRow[];
}

const DEFAULT_CATALOG: CatalogRow[] = [
  {
    ord: 1,
    key: "transfer_made",
    label: "Transfer made",
    status: "verified",
    hint: "",
    source: "tag_events",
  },
  {
    ord: 2,
    key: "connected_to_agent",
    label: "Connected to agent",
    status: "verified",
    hint: "",
    source: "transfer_events",
  },
  {
    ord: 3,
    key: "accepted_by_agent",
    label: "Accepted by agent",
    status: "verified",
    hint: "",
    source: "transfer_events",
  },
  {
    ord: 4,
    key: "qualifying_call",
    label: "Qualifying call",
    status: "verified",
    hint: "",
    source: "calls",
  },
  {
    ord: 5,
    key: "appointment_set",
    label: "Appointment set",
    status: "pending",
    hint: "Pending FUB appointments ingestion",
    source: "fub.appointments",
  },
];

function makeEnv(state: State, appTz = "UTC"): Env {
  return {
    APP_TZ: appTz,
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
              return Promise.resolve({ results: [] });
            }
            if (/FROM quality_stages/i.test(sql)) {
              return Promise.resolve({ results: state.catalog });
            }
            if (/FROM tag_events te/i.test(sql)) {
              const [from, to] = bound as [string, string];
              const matched = state.tagEvents.filter(
                (e) => e.occurred_at >= from && e.occurred_at < to,
              );
              return Promise.resolve({
                results: matched.map((e) => ({
                  person_id: e.fub_person_id,
                  occurred_at: e.occurred_at,
                })),
              });
            }
            if (
              /FROM transfer_events te/i.test(sql) &&
              /JOIN isas src/i.test(sql)
            ) {
              const [from, to] = bound as [string, string];
              const matched = state.transferEvents.filter(
                (e) => e.transferred_at >= from && e.transferred_at < to,
              );
              return Promise.resolve({
                results: matched.map((e) => ({
                  transfer_event_id: e.id,
                  person_id: e.fub_person_id,
                  transferred_at: e.transferred_at,
                  agent_id: e.agent_id,
                  status: e.status,
                })),
              });
            }
            if (
              /FROM transfer_events te\s+LEFT JOIN calls c/i.test(sql)
            ) {
              const ids = bound as number[];
              const out = ids.map((id) => {
                const event = state.transferEvents.find((e) => e.id === id);
                const callsForId = state.calls.filter(
                  (c) => c.transfer_event_id === id,
                );
                const max =
                  callsForId.length > 0
                    ? Math.max(...callsForId.map((c) => c.duration_seconds))
                    : null;
                return {
                  transfer_event_id: id,
                  transferred_at: event?.transferred_at ?? null,
                  max_duration: max,
                };
              });
              return Promise.resolve({ results: out });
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
const TO = "2026-04-23T00:00:00Z"; // 3 days

describe("computeQualityFunnel", () => {
  it("emits one stage per catalog row in catalog order", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    expect(out.stages).toHaveLength(DEFAULT_CATALOG.length);
    expect(out.stages.map((s) => s.key)).toEqual(
      DEFAULT_CATALOG.map((c) => c.key),
    );
  });

  it("returns zero counts on an empty database (verified stages only)", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const verified = out.stages.filter((s) => s.status === "verified");
    for (const s of verified) {
      expect(s.count).toBe(0);
    }
    const pending = out.stages.filter((s) => s.status === "pending");
    for (const s of pending) {
      expect(s.count).toBeNull();
    }
  });

  it("computes a strict transfer_made >= connected >= accepted >= qualifying chain", async () => {
    // 3 transfers, 2 connected to an agent, 2 of those resolved, 1 with a long-enough call.
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        { fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" },
        { fub_person_id: 2, occurred_at: "2026-04-20T11:00:00Z" },
        { fub_person_id: 3, occurred_at: "2026-04-20T12:00:00Z" },
      ],
      transferEvents: [
        {
          id: 11,
          fub_person_id: 1,
          transferred_at: "2026-04-20T10:01:00Z",
          agent_id: 100,
          status: "resolved",
        },
        {
          id: 12,
          fub_person_id: 2,
          transferred_at: "2026-04-20T11:01:00Z",
          agent_id: 100,
          status: "resolved",
        },
        {
          id: 13,
          fub_person_id: 3,
          transferred_at: "2026-04-20T12:01:00Z",
          agent_id: null,
          status: "stale",
        },
      ],
      calls: [
        { transfer_event_id: 11, duration_seconds: 120 }, // qualifying
        { transfer_event_id: 12, duration_seconds: 30 }, // below threshold
      ],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(3);
    expect(byKey["connected_to_agent"]!.count).toBe(2);
    expect(byKey["accepted_by_agent"]!.count).toBe(2);
    expect(byKey["qualifying_call"]!.count).toBe(1);
    expect(byKey["accepted_by_agent"]!.rate_from_previous).toBe(1);
    expect(byKey["qualifying_call"]!.rate_from_previous).toBe(0.5);
  });

  it("does not double-count when the same person re-appears across days", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        { fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" },
        { fub_person_id: 1, occurred_at: "2026-04-21T10:00:00Z" },
      ],
      transferEvents: [
        {
          id: 11,
          fub_person_id: 1,
          transferred_at: "2026-04-20T10:01:00Z",
          agent_id: 100,
          status: "resolved",
        },
        {
          id: 12,
          fub_person_id: 1,
          transferred_at: "2026-04-21T10:01:00Z",
          agent_id: 100,
          status: "resolved",
        },
      ],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(2);
    expect(byKey["connected_to_agent"]!.count).toBe(2);
  });

  it("pending stages render the catalog hint/source and null metrics", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        { fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" },
      ],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const pending = out.stages.find((s) => s.key === "appointment_set");
    expect(pending).toBeDefined();
    expect(pending!.status).toBe("pending");
    expect(pending!.count).toBeNull();
    expect(pending!.rate_from_previous).toBeNull();
    expect(pending!.trend_slope).toBeNull();
    expect(pending!.trend_direction).toBeNull();
    expect(pending!.hint).toContain("Pending FUB");
  });

  it("rate_from_previous is null on the first verified stage", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        { fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" },
      ],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const transferMade = out.stages.find((s) => s.key === "transfer_made");
    expect(transferMade!.rate_from_previous).toBeNull();
  });
});
