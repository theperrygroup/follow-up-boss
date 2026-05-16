#!/usr/bin/env node

/**
 * @file apps/api/scripts/export-agent-isa-pipeline-counts.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Export how many distinct leads each assigned agent has in FUB right now that
 * carry at least one canonical ISA tag (same set as packages/shared/src/tags.ts).
 *
 * Definition: "pipeline" = the lead's current assignee (`assignedUserId`).
 * Output columns: one count per canonical ISA tag (a lead with multiple tags
 * increments multiple tag columns). **`total_distinct_isa_leads`** is distinct
 * people with ≥1 ISA tag for that assignee. A final **`TOTAL (sum across agents)`**
 * row sums tag columns and **`total_distinct_isa_leads`** across assignees (sum of
 * distinct counts equals unique ISA-tagged people account-wide).
 *
 * Usage:
 *   node apps/api/scripts/export-agent-isa-pipeline-counts.mjs --out isa-counts.csv
 *
 * Relative `--out` paths are resolved against the monorepo root (two levels above
 * `apps/api`, i.e. the `follow-up-boss/` checkout root), not `process.cwd()`, so
 * `npm --workspace apps/api run export:agent-isa-pipeline-counts` still writes
 * `follow-up-boss/isa-agent-pipeline-counts.csv` by default.
 *
 * Env (apps/api/.env, apps/api/.dev.vars, or process):
 *   FOLLOW_UP_BOSS_OWNER_API_KEY or FOLLOW_UP_BOSS_API_KEY
 *   FOLLOW_UP_BOSS_X_SYSTEM_KEY
 *   FOLLOW_UP_BOSS_X_SYSTEM (optional)
 *   FUB_BASE_URL (optional)
 */

import process from "node:process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APPS_API_DIR = path.resolve(__dirname, "..");
/** Repo root is `follow-up-boss/` (`apps/api` → `apps` → root). */
const REPO_ROOT = path.resolve(APPS_API_DIR, "..", "..");

/** Keep in sync with packages/shared/src/tags.ts `ISA_TAGS`. */
const ISA_TAGS = [
  "ISA_TRANSFER_SUCCESSFUL",
  "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  "ISA_TRANSFER_UNSUCCESSFUL",
  "ISA-HANDOFF",
  "ISA-WORKING",
  "ISA-RECYCLE",
  "ISA-VIEWED",
];

/** Keep in sync with packages/shared/src/tags.ts `TAG_QUERY_ALIASES`. */
const TAG_QUERY_ALIASES = {
  ISA_TRANSFER_SUCCESSFUL: ["ISA_TRANSFER_SUCCESSFUL"],
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: [
    "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  ],
  ISA_TRANSFER_UNSUCCESSFUL: ["ISA_TRANSFER_UNSUCCESSFUL"],
  "ISA-HANDOFF": ["ISA-HANDOFF", "TRANSFERRED TO AGENT"],
  "ISA-WORKING": ["ISA-WORKING", "ISA-Working"],
  "ISA-RECYCLE": ["ISA-RECYCLE", "ISA-Recycle"],
  "ISA-VIEWED": ["ISA-VIEWED", "ISA-Viewed"],
};

const FUB_FIELDS = "id,assignedUserId,name,assignedTo,tags";

function loadDotenvFile(p) {
  try {
    const text = readFileSync(p, "utf8");
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq < 0) continue;
      out[t.slice(0, eq)] = t.slice(eq + 1);
    }
    return out;
  } catch {
    return {};
  }
}

const env = {
  ...loadDotenvFile(path.join(APPS_API_DIR, ".dev.vars")),
  ...loadDotenvFile(path.join(APPS_API_DIR, ".env")),
  ...process.env,
};

const apiKey = env.FOLLOW_UP_BOSS_OWNER_API_KEY ?? env.FOLLOW_UP_BOSS_API_KEY;
const xSystem = env.FOLLOW_UP_BOSS_X_SYSTEM ?? "ThePerryGroupBarry";
const xSystemKey = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;
const baseUrl = (env.FUB_BASE_URL ?? "https://api.followupboss.com/v1").replace(
  /\/+$/,
  "",
);

function parseArgs(argv) {
  let outPath = "isa-agent-pipeline-counts.csv";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" || a === "-o") {
      outPath = argv[i + 1] ?? outPath;
      i++;
    }
  }
  return { outPath };
}

function fubAuthHeader() {
  return `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
}

function fubHeaders() {
  return {
    Accept: "application/json",
    Authorization: fubAuthHeader(),
    "X-System": xSystem,
    "X-System-Key": xSystemKey,
  };
}

async function paginateTag(tag) {
  const records = [];
  let next = null;
  while (true) {
    const params = new URLSearchParams();
    params.set("tags", tag);
    params.set("limit", "100");
    params.set("fields", FUB_FIELDS);
    if (next) params.set("next", next);
    const url = `${baseUrl}/people?${params.toString()}`;
    const res = await fetch(url, { headers: fubHeaders() });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GET people?tags=${tag} -> ${res.status}: ${body.slice(0, 240)}`);
    }
    const data = await res.json();
    for (const p of data.people ?? []) records.push(p);
    next = data._metadata?.next ?? null;
    if (!next) break;
  }
  return records;
}

async function fetchAllUsers() {
  const users = [];
  let offset = 0;
  const limit = 100;
  while (true) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    const url = `${baseUrl}/users?${params.toString()}`;
    const res = await fetch(url, { headers: fubHeaders() });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GET users -> ${res.status}: ${body.slice(0, 240)}`);
    }
    const data = await res.json();
    const batch = data.users ?? [];
    users.push(...batch);
    if (batch.length < limit) break;
    offset += limit;
    if (offset > 100000) break;
  }
  return users;
}

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function main() {
  const { outPath } = parseArgs(process.argv.slice(2));

  if (!apiKey || !xSystemKey) {
    console.error(
      "Missing FUB credentials. Set FOLLOW_UP_BOSS_OWNER_API_KEY (or FOLLOW_UP_BOSS_API_KEY) and FOLLOW_UP_BOSS_X_SYSTEM_KEY.",
    );
    process.exit(1);
  }

  console.error("Fetching ISA-tagged people from FUB (one tag family at a time)...");
  const personMap = new Map();
  for (const tag of ISA_TAGS) {
    const aliases = TAG_QUERY_ALIASES[tag] ?? [tag];
    for (const queryTag of aliases) {
      const records = await paginateTag(queryTag);
      console.error(`  ${tag} (${queryTag}): ${records.length} rows`);
      for (const p of records) {
        const personId = p.id;
        if (!Number.isFinite(personId)) continue;
        let entry = personMap.get(personId);
        if (!entry) {
          entry = { person: p, canonicalTags: new Set() };
          personMap.set(personId, entry);
        }
        entry.canonicalTags.add(tag);
        entry.person = p;
      }
    }
  }
  console.error(`Unique people with any ISA tag: ${personMap.size}`);

  /** @type {Map<number|string, Set<number>>} */
  const agentAllPeople = new Map();
  /** @type {Map<number|string, Map<string, Set<number>>>} */
  const agentTagPeople = new Map();

  function ensureAgent(agentKey) {
    if (!agentAllPeople.has(agentKey)) {
      agentAllPeople.set(agentKey, new Set());
      const perTag = new Map();
      for (const t of ISA_TAGS) perTag.set(t, new Set());
      agentTagPeople.set(agentKey, perTag);
    }
  }

  for (const [personId, { person, canonicalTags }] of personMap) {
    const aid = person.assignedUserId;
    const agentKey = Number.isFinite(aid) ? aid : "__unassigned__";
    ensureAgent(agentKey);
    agentAllPeople.get(agentKey).add(personId);
    const perTag = agentTagPeople.get(agentKey);
    for (const t of canonicalTags) {
      const s = perTag.get(t);
      if (s) s.add(personId);
    }
  }

  console.error("Fetching users for names...");
  const users = await fetchAllUsers();
  const userById = new Map(users.map((u) => [u.id, u]));

  const tagHeaders = [...ISA_TAGS];
  const baseKeys = ["fub_user_id", "agent_name", "agent_email", "is_agent"];

  /** @param {number|string} agentKey */
  function rowForAgent(agentKey) {
    const idSet = agentAllPeople.get(agentKey);
    const perTag = agentTagPeople.get(agentKey);
    const distinct = idSet ? idSet.size : 0;
    /** @type {Record<string, string | number>} */
    const row = {};
    if (agentKey === "__unassigned__") {
      row.fub_user_id = "";
      row.agent_name = "Unassigned";
      row.agent_email = "";
      row.is_agent = "";
    } else {
      const u = userById.get(agentKey);
      row.fub_user_id = agentKey;
      row.agent_name = u?.name ?? "";
      row.agent_email = u?.email ?? "";
      row.is_agent = u?.isAgent === true ? "true" : u?.isAgent === false ? "false" : "";
    }
    for (const t of ISA_TAGS) {
      const n = perTag?.get(t)?.size ?? 0;
      row[t] = n;
    }
    row.total_distinct_isa_leads = distinct;
    return row;
  }

  const rows = [];
  for (const agentKey of agentAllPeople.keys()) {
    rows.push(rowForAgent(agentKey));
  }
  rows.sort((a, b) => b.total_distinct_isa_leads - a.total_distinct_isa_leads);

  /** @type {Record<string, string | number>} */
  const totalRow = {
    fub_user_id: "",
    agent_name: "TOTAL (sum across agents)",
    agent_email: "",
    is_agent: "",
  };
  for (const t of ISA_TAGS) {
    totalRow[t] = rows.reduce((sum, r) => sum + Number(r[t]), 0);
  }
  totalRow.total_distinct_isa_leads = rows.reduce(
    (sum, r) => sum + Number(r.total_distinct_isa_leads),
    0,
  );

  const header = [...baseKeys, ...tagHeaders, "total_distinct_isa_leads"];

  /** @param {Record<string, string | number>} r */
  function rowToLine(r) {
    return [
      ...baseKeys.map((k) => csvCell(r[k])),
      ...tagHeaders.map((t) => csvCell(r[t])),
      csvCell(r.total_distinct_isa_leads),
    ].join(",");
  }

  const lines = [
    header.join(","),
    ...rows.map(rowToLine),
    rowToLine(totalRow),
  ];
  const csv = `${lines.join("\n")}\n`;
  const resolvedOut = path.isAbsolute(outPath)
    ? outPath
    : path.resolve(REPO_ROOT, outPath);
  writeFileSync(resolvedOut, csv, "utf8");
  console.error(
    `Wrote ${rows.length} agent row(s) + 1 TOTAL row to ${resolvedOut}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
