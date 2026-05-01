import { describe, expect, it } from "vitest";
import {
  computeQualityFunnel,
  computeQualityFunnelDiagnostics,
  pickAnchoredTransferEvent,
  FUNNEL_TE_ANCHOR_MAX_MS,
} from "../src/services/quality-funnel.js";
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
  isa_user_id?: number;
  tag?: string;
}

interface TransferEvent {
  id: number;
  fub_person_id: number;
  isa_user_id?: number;
  transferred_at: string;
  agent_id: number | null;
  status: "monitoring" | "resolved" | "stale";
  qa_status?: "pending" | "approved" | "rejected";
}

interface CallRow {
  transfer_event_id: number;
  duration_seconds: number;
}

interface IsaRow {
  fub_user_id: number;
  active: 0 | 1;
}

interface State {
  catalog: CatalogRow[];
  settingsRows?: Array<{ key: string; value_json: string }>;
  tagEvents: TagEvent[];
  transferEvents: TransferEvent[];
  calls: CallRow[];
  /** If omitted, every `isa_user_id` seen in tag/transfer data is treated as `active: 1`. */
  isas?: IsaRow[];
}

const DEFAULT_CATALOG: CatalogRow[] = [
  {
    ord: 1,
    key: "transfer_made",
    label: "Transfer made",
    status: "verified",
    hint: "",
    source: "tag_event_log",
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
    hint: "Stage not implemented in Worker yet — requires future FUB appointments ingestion into D1.",
    source: "Not tracked in dashboard yet (future FUB ingestion)",
  },
];

function makeEnv(state: State, appTz = "UTC"): Env {
  const parseInlineIsaFilter = (sql: string, alias: string): Set<number> | null => {
    const m = sql.match(new RegExp(`${alias}\\.isa_user_id IN \\(([^)]+)\\)`));
    if (!m?.[1]) return null;
    if (m[1].includes("?")) {
      return null;
    }
    const parsed = m[1]
      .split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((n) => Number.isFinite(n));
    return parsed.length > 0 ? new Set(parsed) : null;
  };

  const inferredIsas = new Set<number>();
  for (const e of state.tagEvents) {
    inferredIsas.add(e.isa_user_id ?? 1);
  }
  for (const e of state.transferEvents) {
    inferredIsas.add(e.isa_user_id ?? 1);
  }
  const isas: IsaRow[] =
    state.isas ??
    [...inferredIsas].map((id) => ({ fub_user_id: id, active: 1 as const }));
  const rosterIsaIds = new Set(isas.map((i) => i.fub_user_id));
  const activeIsaIds = new Set(
    isas.filter((i) => i.active === 1).map((i) => i.fub_user_id),
  );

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
              return Promise.resolve({ results: state.settingsRows ?? [] });
            }
            if (/FROM quality_stages/i.test(sql)) {
              return Promise.resolve({ results: state.catalog });
            }
            // `selectFirstOccurrenceRows` (buildCteFragment + FROM first_occurrence fo)
            if (
              /WITH first_occurrence_raw AS/i.test(sql) &&
              /FROM first_occurrence fo\b/i.test(sql)
            ) {
              const p = bound as unknown[];
              const fromIso = String(p[1] ?? "");
              const toIso = String(p[2] ?? "");
              const foParamIds = p
                .slice(3)
                .filter(
                  (x) => typeof x === "number" && Number.isInteger(x),
                ) as number[];
              const paramFilter =
                foParamIds.length > 0 ? new Set(foParamIds) : null;
              const inlineFilter = parseInlineIsaFilter(sql, "fo");
              const foIsaFilter = paramFilter ?? inlineFilter;
              const grouped = new Map<number, TagEvent>();
              for (const e of state.tagEvents) {
                const tag = e.tag ?? "ISA_TRANSFER_SUCCESSFUL";
                if (tag !== "ISA_TRANSFER_SUCCESSFUL") continue;
                const current = grouped.get(e.fub_person_id);
                if (!current || e.occurred_at < current.occurred_at) {
                  grouped.set(e.fub_person_id, e);
                }
              }
              const requiresRosterJoinFo =
                /INNER JOIN isas i\s+ON i\.fub_user_id = fo\.isa_user_id/is.test(
                  sql,
                );
              const requiresActiveJoinFo =
                requiresRosterJoinFo && /i\.active = 1/i.test(sql);
              const allowedRosterIds = requiresActiveJoinFo
                ? activeIsaIds
                : rosterIsaIds;
              const nameByIsa = new Map(
                isas.map((i) => [i.fub_user_id, i.name ?? null] as const),
              );
              const matched = [...grouped.values()].filter((e) => {
                const isaId = e.isa_user_id ?? 1;
                if (e.occurred_at < fromIso || e.occurred_at >= toIso) {
                  return false;
                }
                if (requiresRosterJoinFo && !allowedRosterIds.has(isaId)) {
                  return false;
                }
                if (foIsaFilter && !foIsaFilter.has(isaId)) {
                  return false;
                }
                return true;
              });
              return Promise.resolve({
                results: matched.map((e) => {
                  const isaId = e.isa_user_id ?? 1;
                  return {
                    tag: "ISA_TRANSFER_SUCCESSFUL" as const,
                    fub_person_id: e.fub_person_id,
                    isa_user_id: isaId,
                    isa_name: nameByIsa.get(isaId) ?? null,
                    first_at: e.occurred_at,
                  };
                }),
              });
            }
            if (/FROM tag_event_log/i.test(sql)) {
              // Legacy inline funnel SQL / other readers — binds [fromIso, toIso, ...]
              const p = bound as unknown[];
              const fromIso = String(p[0] ?? "");
              const toIso = String(p[1] ?? "");
              const foParamIds = p
                .slice(2)
                .filter(
                  (x) => typeof x === "number" && Number.isInteger(x),
                ) as number[];
              const paramFilter =
                foParamIds.length > 0 ? new Set(foParamIds) : null;
              const inlineFilter = parseInlineIsaFilter(sql, "fo");
              const foIsaFilter = paramFilter ?? inlineFilter;
              const grouped = new Map<number, TagEvent>();
              for (const e of state.tagEvents) {
                const tag = e.tag ?? "ISA_TRANSFER_SUCCESSFUL";
                if (tag !== "ISA_TRANSFER_SUCCESSFUL") continue;
                const current = grouped.get(e.fub_person_id);
                if (!current || e.occurred_at < current.occurred_at) {
                  grouped.set(e.fub_person_id, e);
                }
              }
              const requiresRosterJoinFo =
                /INNER JOIN isas i\s+ON i\.fub_user_id = fo\.isa_user_id/is.test(sql);
              const requiresActiveJoinFo =
                requiresRosterJoinFo && /i\.active = 1/i.test(sql);
              const allowedRosterIds = requiresActiveJoinFo
                ? activeIsaIds
                : rosterIsaIds;
              const matched = [...grouped.values()].filter((e) => {
                const isaId = e.isa_user_id ?? 1;
                if (e.occurred_at < fromIso || e.occurred_at >= toIso) {
                  return false;
                }
                if (requiresRosterJoinFo && !allowedRosterIds.has(isaId)) {
                  return false;
                }
                if (foIsaFilter && !foIsaFilter.has(isaId)) {
                  return false;
                }
                return true;
              });
              return Promise.resolve({
                results: matched.map((e) => ({
                  person_id: e.fub_person_id,
                  occurred_at: e.occurred_at,
                })),
              });
            }
            if (
              /FROM transfer_events te/i.test(sql) &&
              !/LEFT JOIN calls c/i.test(sql)
            ) {
              const p = bound as unknown[];
              const nums = p.filter(
                (x): x is number =>
                  typeof x === "number" && Number.isInteger(x),
              );
              const personInMatch = sql.match(/fub_person_id IN \(([^)]+)\)/);
              const inlineFilter = parseInlineIsaFilter(sql, "te");
              const hasActiveSrcJoin =
                /JOIN isas src/i.test(sql) && /src\.active = 1/i.test(sql);
              const allowedSrcIds = hasActiveSrcJoin
                ? activeIsaIds
                : rosterIsaIds;
              const enforceSrcMembership = hasActiveSrcJoin;

              if (personInMatch) {
                const nPerson = personInMatch[1].split(",").length;
                const isaInMatch = sql.match(/te\.isa_user_id IN \(([^)]+)\)/);
                const nIsa = isaInMatch ? isaInMatch[1].split(",").length : 0;
                const personChunk = nums.slice(0, nPerson);
                const isaChunk =
                  nIsa > 0 ? nums.slice(nPerson, nPerson + nIsa) : [];
                const teIsaFilter =
                  isaChunk.length > 0 ? new Set(isaChunk) : null;
                const resolvedIsaFilter = teIsaFilter ?? inlineFilter;
                const matched = state.transferEvents.filter((e) => {
                  const teIsa = e.isa_user_id ?? 1;
                  return (
                    personChunk.includes(e.fub_person_id) &&
                    (!enforceSrcMembership || allowedSrcIds.has(teIsa)) &&
                    (!resolvedIsaFilter || resolvedIsaFilter.has(teIsa))
                  );
                });
                return Promise.resolve({
                  results: matched.map((e) => ({
                    transfer_event_id: e.id,
                    person_id: e.fub_person_id,
                    transferred_at: e.transferred_at,
                    agent_id: e.agent_id,
                    status: e.status,
                    qa_status: e.qa_status ?? "pending",
                  })),
                });
              }

              const fromIso = String(p[0] ?? "");
              const toIso = String(p[1] ?? "");
              const teParamIds = p
                .slice(2)
                .filter(
                  (x) => typeof x === "number" && Number.isInteger(x),
                ) as number[];
              const paramFilter =
                teParamIds.length > 0 ? new Set(teParamIds) : null;
              const teIsaFilter = paramFilter ?? inlineFilter;
              const matched = state.transferEvents.filter((e) => {
                const teIsa = e.isa_user_id ?? 1;
                return (
                  e.transferred_at >= fromIso &&
                  e.transferred_at < toIso &&
                  (!enforceSrcMembership || allowedSrcIds.has(teIsa)) &&
                  (!teIsaFilter || teIsaFilter.has(teIsa))
                );
              });
              return Promise.resolve({
                results: matched.map((e) => ({
                  transfer_event_id: e.id,
                  person_id: e.fub_person_id,
                  transferred_at: e.transferred_at,
                  agent_id: e.agent_id,
                  status: e.status,
                  qa_status: e.qa_status ?? "pending",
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

describe("pickAnchoredTransferEvent", () => {
  const base = {
    person_id: 1,
    agent_id: 100 as number | null,
    status: "resolved" as const,
    qa_status: "pending" as const,
  };

  it("prefers exact transferred_at === first_at", () => {
    const first = "2026-04-20T10:00:00Z";
    const picked = pickAnchoredTransferEvent(first, [
      {
        transfer_event_id: 2,
        transferred_at: "2026-04-21T10:00:00Z",
        ...base,
      },
      {
        transfer_event_id: 1,
        transferred_at: first,
        ...base,
      },
    ]);
    expect(picked?.transfer_event_id).toBe(1);
  });

  it("returns null when every TE is outside the anchor window", () => {
    const first = "2026-04-20T10:00:00Z";
    const far = new Date(
      Date.parse(first) + FUNNEL_TE_ANCHOR_MAX_MS + 86400000,
    ).toISOString();
    expect(
      pickAnchoredTransferEvent(first, [
        {
          transfer_event_id: 1,
          transferred_at: far,
          ...base,
        },
      ]),
    ).toBeNull();
  });

  it("tie-breaks equidistant rows against current best after a closer row replaced first candidate", () => {
    const first = "2026-04-20T10:00:00.000Z";
    const firstMs = Date.parse(first);
    const picked = pickAnchoredTransferEvent(first, [
      {
        transfer_event_id: 5,
        transferred_at: new Date(firstMs + 20).toISOString(),
        ...base,
      },
      {
        transfer_event_id: 100,
        transferred_at: new Date(firstMs + 10).toISOString(),
        ...base,
      },
      {
        transfer_event_id: 50,
        transferred_at: new Date(firstMs + 10).toISOString(),
        ...base,
      },
    ]);
    expect(picked?.transfer_event_id).toBe(50);
  });

  it("tie-breaks multiple equidistant rows to smallest transfer_event_id", () => {
    const first = "2026-04-20T10:00:00.000Z";
    const t = new Date(Date.parse(first) + 5).toISOString();
    const picked = pickAnchoredTransferEvent(first, [
      {
        transfer_event_id: 300,
        transferred_at: t,
        ...base,
      },
      {
        transfer_event_id: 100,
        transferred_at: t,
        ...base,
      },
      {
        transfer_event_id: 200,
        transferred_at: t,
        ...base,
      },
    ]);
    expect(picked?.transfer_event_id).toBe(100);
  });
});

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

  it("pins stage 1 to first-occurrence when a person re-appears later", async () => {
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
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(1);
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
    expect(pending!.hint).toMatch(/not implemented|ingestion/i);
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

  it("honors qaApprovedRequiredForFunnel on accepted and qualifying stages", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      settingsRows: [{ key: "qaApprovedRequiredForFunnel", value_json: "true" }],
      tagEvents: [
        { fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" },
        { fub_person_id: 2, occurred_at: "2026-04-20T11:00:00Z" },
      ],
      transferEvents: [
        {
          id: 11,
          fub_person_id: 1,
          transferred_at: "2026-04-20T10:01:00Z",
          agent_id: 100,
          status: "resolved",
          qa_status: "approved",
        },
        {
          id: 12,
          fub_person_id: 2,
          transferred_at: "2026-04-20T11:01:00Z",
          agent_id: 100,
          status: "resolved",
          qa_status: "pending",
        },
      ],
      calls: [
        { transfer_event_id: 11, duration_seconds: 180 },
        { transfer_event_id: 12, duration_seconds: 180 },
      ],
    });

    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["connected_to_agent"]!.count).toBe(2);
    expect(byKey["accepted_by_agent"]!.count).toBe(1);
    expect(byKey["qualifying_call"]!.count).toBe(1);
  });

  it("treats minCallDurationSeconds=0 as a valid threshold", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      settingsRows: [{ key: "minCallDurationSeconds", value_json: "0" }],
      tagEvents: [{ fub_person_id: 1, occurred_at: "2026-04-20T10:00:00Z" }],
      transferEvents: [
        {
          id: 11,
          fub_person_id: 1,
          transferred_at: "2026-04-20T10:01:00Z",
          agent_id: 100,
          status: "resolved",
        },
      ],
      calls: [{ transfer_event_id: 11, duration_seconds: 0 }],
    });

    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["accepted_by_agent"]!.count).toBe(1);
    expect(byKey["qualifying_call"]!.count).toBe(1);
  });

  /**
   * Stage 1 aligns with Pace / leaderboard: `requireActiveIsa` drops inactive roster credits.
   */
  it("excludes inactive roster ISAs from transfer_made like Pace", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      isas: [
        { fub_user_id: 10, active: 1 },
        { fub_user_id: 11, active: 0 },
      ],
      tagEvents: [
        {
          fub_person_id: 1,
          occurred_at: "2026-04-20T10:00:00Z",
          isa_user_id: 10,
        },
        {
          fub_person_id: 2,
          occurred_at: "2026-04-20T11:00:00Z",
          isa_user_id: 11,
        },
      ],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
  });

  it("anchors transfer_events across calendar days when within 7d of first_at", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        {
          fub_person_id: 1,
          occurred_at: "2026-04-20T23:00:00Z",
          isa_user_id: 1,
        },
      ],
      transferEvents: [
        {
          id: 101,
          fub_person_id: 1,
          isa_user_id: 1,
          transferred_at: "2026-04-21T02:00:00Z",
          agent_id: 50,
          status: "resolved",
          qa_status: "pending",
        },
      ],
      calls: [{ transfer_event_id: 101, duration_seconds: 120 }],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(1);
    expect(byKey["accepted_by_agent"]!.count).toBe(1);
    expect(byKey["qualifying_call"]!.count).toBe(1);
  });

  it("does not anchor a TE farther than the anchor window from first_at", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        {
          fub_person_id: 99,
          occurred_at: "2026-04-20T10:00:00Z",
          isa_user_id: 1,
        },
      ],
      transferEvents: [
        {
          id: 200,
          fub_person_id: 99,
          isa_user_id: 1,
          transferred_at: new Date(
            Date.parse("2026-04-20T10:00:00Z") +
              FUNNEL_TE_ANCHOR_MAX_MS +
              86_400_000,
          ).toISOString(),
          agent_id: 50,
          status: "resolved",
          qa_status: "pending",
        },
      ],
      calls: [{ transfer_event_id: 200, duration_seconds: 120 }],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(0);
    expect(byKey["accepted_by_agent"]!.count).toBe(0);
    expect(byKey["qualifying_call"]!.count).toBe(0);
  });

  it("shows zero downstream stages when tag cohort has no transfer_events row", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        {
          fub_person_id: 7,
          occurred_at: "2026-04-20T10:00:00Z",
          isa_user_id: 1,
        },
      ],
      transferEvents: [],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(0);
    const diag = await computeQualityFunnelDiagnostics(env, FROM, TO);
    expect(diag.persons_without_anchor_transfer).toBe(1);
    expect(diag.persons_with_anchor_transfer).toBe(0);
  });

  it("counts monitoring-only anchored TE as zero connected until resolved", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      tagEvents: [
        {
          fub_person_id: 8,
          occurred_at: "2026-04-20T12:00:00Z",
          isa_user_id: 1,
        },
      ],
      transferEvents: [
        {
          id: 301,
          fub_person_id: 8,
          isa_user_id: 1,
          transferred_at: "2026-04-20T12:00:05Z",
          agent_id: null,
          status: "monitoring",
          qa_status: "pending",
        },
      ],
      calls: [],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(0);
    const diag = await computeQualityFunnelDiagnostics(env, FROM, TO);
    expect(diag.persons_with_anchor_transfer).toBe(1);
    expect(diag.anchor_monitoring_or_stale_no_agent).toBe(1);
  });

  /**
   * Regression: previously, the funnel's TE-load INNER JOIN on
   * `isas.active = 1` against `te.isa_user_id` dropped legitimate
   * resolved transfers when FUB had reassigned the lead to the
   * receiving agent (auto-upserted as `active = 0`) and recorded that
   * id on the transfer_events row. After the fix, the cohort is the
   * single active-ISA gate; TE rows are matched by `fub_person_id`
   * only, so stages 2–4 still count for the cohort person.
   */
  it("counts downstream stages even when te.isa_user_id is inactive (FUB post-transfer reassign)", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      isas: [
        { fub_user_id: 1, active: 1 },
        { fub_user_id: 999, active: 0 },
      ],
      tagEvents: [
        {
          fub_person_id: 42,
          occurred_at: "2026-04-20T10:00:00Z",
          isa_user_id: 1,
        },
      ],
      transferEvents: [
        {
          id: 401,
          fub_person_id: 42,
          isa_user_id: 999,
          transferred_at: "2026-04-20T10:01:00Z",
          agent_id: 50,
          status: "resolved",
          qa_status: "approved",
        },
      ],
      calls: [{ transfer_event_id: 401, duration_seconds: 180 }],
    });
    const out = await computeQualityFunnel(env, FROM, TO);
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(1);
    expect(byKey["accepted_by_agent"]!.count).toBe(1);
    expect(byKey["qualifying_call"]!.count).toBe(1);
    const diag = await computeQualityFunnelDiagnostics(env, FROM, TO);
    expect(diag.persons_with_anchor_transfer).toBe(1);
    expect(diag.anchor_with_agent_id).toBe(1);
  });

  /**
   * Regression: chip filter mismatch — the cohort filters by re-attributed
   * `isa_user_id` (so a chip-selected active ISA admits the cohort person),
   * but the at-write-time `te.isa_user_id` may differ. The previous
   * `te.isa_user_id IN (chips)` filter dropped the TE row even though the
   * cohort person was admitted, zeroing stages 2–4 under chip selection.
   */
  it("counts downstream stages under chip filter even when te.isa_user_id differs from the chip", async () => {
    const env = makeEnv({
      catalog: DEFAULT_CATALOG,
      isas: [
        { fub_user_id: 10, active: 1 },
        { fub_user_id: 77, active: 0 },
      ],
      tagEvents: [
        {
          fub_person_id: 55,
          occurred_at: "2026-04-20T10:00:00Z",
          isa_user_id: 10,
        },
      ],
      transferEvents: [
        {
          id: 501,
          fub_person_id: 55,
          isa_user_id: 77,
          transferred_at: "2026-04-20T10:02:00Z",
          agent_id: 200,
          status: "resolved",
          qa_status: "approved",
        },
      ],
      calls: [{ transfer_event_id: 501, duration_seconds: 120 }],
    });
    const out = await computeQualityFunnel(env, FROM, TO, { isaIds: [10] });
    const byKey = Object.fromEntries(out.stages.map((s) => [s.key, s]));
    expect(byKey["transfer_made"]!.count).toBe(1);
    expect(byKey["connected_to_agent"]!.count).toBe(1);
    expect(byKey["accepted_by_agent"]!.count).toBe(1);
    expect(byKey["qualifying_call"]!.count).toBe(1);
  });
});
