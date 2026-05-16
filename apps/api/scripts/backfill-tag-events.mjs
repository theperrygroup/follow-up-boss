#!/usr/bin/env node

/**
 * @file apps/api/scripts/backfill-tag-events.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Reconcile `tag_events` against the current FUB tag state.
 *
 * This script is a true sync, not a one-way append. For every ISA tag in
 * `ISA_TAGS` it:
 *
 *   1. Paginates `/people?tags=X` to learn the canonical set of leads that
 *      currently carry that tag in FUB.
 *   2. Upserts each lead's `leads` row (seeding `tag_state_json` if and only
 *      if the row is new or still at the default `'[]'` -- existing webhook
 *      state is never clobbered).
 *   3. Upserts any unseen `isas.fub_user_id` so leaderboard JOINs are not
 *      orphaned.
 *   4. Inserts a `tag_events` row for any `(tag, fub_person_id)` pair that
 *      FUB reports but D1 lacks, using
 *      `ON CONFLICT(tag, fub_person_id) DO NOTHING` so a real webhook
 *      `eventCreated` is never overwritten by our `lastActivity` proxy.
 *   5. Deletes "ghost" `tag_events` rows -- pairs where D1 has the row but
 *      FUB no longer reports the person under that tag (typically because
 *      the tag was applied in FUB after we registered the webhook, captured
 *      by us, then later removed in FUB; we don't subscribe to
 *      `peopleTagsRemoved`, so re-running this script is currently the only
 *      way these rows get cleaned up).
 *
 * After a successful run, `SELECT tag, COUNT(*) FROM tag_events GROUP BY tag`
 * matches the FUB UI's `?tags=X` totals exactly.
 *
 * Caveats
 * -------
 *  - FUB's REST API does not expose per-tag application timestamps. New rows
 *    use `COALESCE(person.lastActivity, person.updated, person.created)` as
 *    the `occurred_at` proxy and record which proxy fired in `raw_json` so a
 *    later run can revisit the choice without losing the audit trail.
 *  - `isa_user_id` on backfilled rows is the person's *current* assignee,
 *    which can drift from "who applied this tag" once a lead has been
 *    transferred away. There is no FUB API for historical assignment.
 *  - The `idx_tag_events_tag_person` UNIQUE INDEX (migration 0005) makes
 *    duplicate insertion impossible at the storage layer, so this script
 *    is safe to re-run as a periodic reconciliation.
 *
 * Usage
 * -----
 *   node apps/api/scripts/backfill-tag-events.mjs            # dry-run (default)
 *   node apps/api/scripts/backfill-tag-events.mjs --apply    # apply to remote D1
 *   node apps/api/scripts/backfill-tag-events.mjs --apply --local
 *                                                            # apply to local D1
 *
 * Required env (read from apps/api/.env, apps/api/.dev.vars, or process):
 *   FOLLOW_UP_BOSS_OWNER_API_KEY (preferred) or FOLLOW_UP_BOSS_API_KEY
 *   FOLLOW_UP_BOSS_X_SYSTEM_KEY
 *   FOLLOW_UP_BOSS_X_SYSTEM (default "ThePerryGroupBarry")
 */

import process from "node:process";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APPS_API_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(APPS_API_DIR, "../..");

const ISA_TAGS = [
  "ISA_TRANSFER_SUCCESSFUL",
  "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  "ISA_TRANSFER_UNSUCCESSFUL",
  "ISA-HANDOFF",
  "ISA-WORKING",
  "ISA-RECYCLE",
  "ISA-VIEWED",
];

/** @type {Record<string, string[]>} */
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

const FUB_FIELDS =
  "id,name,emails,phones,source,sourceId,sourceUrl,assignedUserId,assignedTo,tags,created,updated,lastActivity";

const args = new Set(process.argv.slice(2));
const dryRun = !args.has("--apply");
const local = args.has("--local");

function loadDotenv(p) {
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
  ...loadDotenv(path.join(APPS_API_DIR, ".dev.vars")),
  ...loadDotenv(path.join(APPS_API_DIR, ".env")),
  ...process.env,
};

const apiKey = env.FOLLOW_UP_BOSS_OWNER_API_KEY ?? env.FOLLOW_UP_BOSS_API_KEY;
const apiKeyKind = env.FOLLOW_UP_BOSS_OWNER_API_KEY ? "owner" : "standard";
const xSystem = env.FOLLOW_UP_BOSS_X_SYSTEM ?? "ThePerryGroupBarry";
const xSystemKey = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;
const baseUrl = (env.FUB_BASE_URL ?? "https://api.followupboss.com/v1").replace(
  /\/+$/,
  "",
);

if (!apiKey || !xSystemKey) {
  console.error(
    "Missing FUB credentials. Set FOLLOW_UP_BOSS_OWNER_API_KEY (or _API_KEY) and FOLLOW_UP_BOSS_X_SYSTEM_KEY in apps/api/.env or environment.",
  );
  process.exit(1);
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

function sqlString(s) {
  if (s === null || s === undefined) return "NULL";
  return `'${String(s).replace(/'/g, "''")}'`;
}

function sqlNum(n) {
  if (n === null || n === undefined) return "NULL";
  const v = Number(n);
  return Number.isFinite(v) ? String(v) : "NULL";
}

function pickPhone(person) {
  return person.phones?.find((p) => p?.value)?.value ?? null;
}
function pickEmail(person) {
  return person.emails?.find((e) => e?.value)?.value ?? null;
}

function pickProxy(person) {
  if (person.lastActivity) return { occurredAt: person.lastActivity, source: "lastActivity" };
  if (person.updated) return { occurredAt: person.updated, source: "updated" };
  if (person.created) return { occurredAt: person.created, source: "created" };
  return { occurredAt: new Date().toISOString(), source: "now" };
}

async function paginateTag(tag) {
  const records = [];
  let next = null;
  let pages = 0;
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
    pages++;
    for (const p of data.people ?? []) records.push(p);
    next = data._metadata?.next ?? null;
    if (!next) break;
  }
  return { records, pages };
}

function runWranglerJsonCommand(commandSql) {
  const args = [
    "--workspace",
    "apps/api",
    "wrangler",
    "d1",
    "execute",
    "fub-isa",
    local ? "--local" : "--remote",
    "--json",
    "--command",
    commandSql,
  ];
  const out = execFileSync("npx", args, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  }).toString();
  const start = out.indexOf("[");
  if (start < 0) {
    throw new Error(`Could not find JSON in wrangler output:\n${out.slice(0, 800)}`);
  }
  return JSON.parse(out.slice(start));
}

function runWranglerFile(filePath) {
  const args = [
    "--workspace",
    "apps/api",
    "wrangler",
    "d1",
    "execute",
    "fub-isa",
    local ? "--local" : "--remote",
    "--file",
    filePath,
  ];
  execFileSync("npx", args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function readExistingTagEventIndex() {
  const parsed = runWranglerJsonCommand(
    "SELECT tag, fub_person_id FROM tag_events",
  );
  const results = parsed[0]?.results ?? [];
  const byTag = new Map();
  for (const r of results) {
    let s = byTag.get(r.tag);
    if (!s) {
      s = new Set();
      byTag.set(r.tag, s);
    }
    s.add(r.fub_person_id);
  }
  return byTag;
}

function readExistingLeadStateMap() {
  const parsed = runWranglerJsonCommand(
    "SELECT fub_person_id, tag_state_json FROM leads",
  );
  const results = parsed[0]?.results ?? [];
  const map = new Map();
  for (const r of results) map.set(r.fub_person_id, r.tag_state_json ?? "[]");
  return map;
}

function readExistingIsaIds() {
  const parsed = runWranglerJsonCommand("SELECT fub_user_id FROM isas");
  const results = parsed[0]?.results ?? [];
  const set = new Set();
  for (const r of results) set.add(r.fub_user_id);
  return set;
}

function buildIsaUpserts(personMap, existingIsaIds) {
  const seen = new Map();
  for (const { person } of personMap.values()) {
    const id = typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    if (id == null) continue;
    if (existingIsaIds.has(id) || seen.has(id)) continue;
    seen.set(id, person.assignedTo ?? null);
  }
  const lines = [];
  for (const [id, name] of seen) {
    lines.push(
      `INSERT INTO isas (fub_user_id, name, active) VALUES (${sqlNum(id)}, ${sqlString(name)}, 0) ` +
        `ON CONFLICT(fub_user_id) DO UPDATE SET name = COALESCE(excluded.name, isas.name);`,
    );
  }
  return { lines, count: seen.size };
}

function buildLeadUpserts(personMap, existingLeadStates) {
  const lines = [];
  let inserted = 0;
  let seeded = 0;
  let skippedAlreadySeeded = 0;
  for (const { person } of personMap.values()) {
    const personId = person.id;
    const phone = pickPhone(person);
    const email = pickEmail(person);
    const leadUrl = person.sourceUrl ?? null;
    const sourceId = typeof person.sourceId === "number" ? person.sourceId : null;
    const source = person.source ?? null;
    const assignedUserId =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    const tagsJson = JSON.stringify(Array.isArray(person.tags) ? person.tags : []);

    const existing = existingLeadStates.get(personId);
    const existingIsEmpty = !existing || existing === "[]" || existing.trim() === "";

    if (existing === undefined) inserted++;
    else if (existingIsEmpty) seeded++;
    else skippedAlreadySeeded++;

    lines.push(
      `INSERT INTO leads (fub_person_id, phone, email, source, source_id, lead_url, last_seen_assigned_user_id, tag_state_json, updated_at) ` +
        `VALUES (${sqlNum(personId)}, ${sqlString(phone)}, ${sqlString(email)}, ${sqlString(source)}, ${sqlNum(sourceId)}, ${sqlString(leadUrl)}, ${sqlNum(assignedUserId)}, ${sqlString(tagsJson)}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ` +
        `ON CONFLICT(fub_person_id) DO UPDATE SET ` +
        `phone = COALESCE(excluded.phone, leads.phone), ` +
        `email = COALESCE(excluded.email, leads.email), ` +
        `source = COALESCE(excluded.source, leads.source), ` +
        `source_id = COALESCE(excluded.source_id, leads.source_id), ` +
        `lead_url = COALESCE(excluded.lead_url, leads.lead_url), ` +
        `last_seen_assigned_user_id = COALESCE(excluded.last_seen_assigned_user_id, leads.last_seen_assigned_user_id), ` +
        `tag_state_json = CASE WHEN leads.tag_state_json IS NULL OR leads.tag_state_json = '[]' OR leads.tag_state_json = '' THEN excluded.tag_state_json ELSE leads.tag_state_json END, ` +
        `updated_at = excluded.updated_at;`,
    );
  }
  return { lines, inserted, seeded, skippedAlreadySeeded };
}

function buildTagEventReconcile(personMap, existingByTag) {
  const lines = [];
  const proxyHist = { lastActivity: 0, updated: 0, created: 0, now: 0 };
  let totalCandidates = 0;
  let alreadyPresent = 0;
  let inserted = 0;
  let deletedGhosts = 0;

  const fubByTag = new Map();
  for (const tag of ISA_TAGS) fubByTag.set(tag, new Set());

  for (const { person, isaTags } of personMap.values()) {
    const proxy = pickProxy(person);
    const isaUserId =
      typeof person.assignedUserId === "number" ? person.assignedUserId : null;
    for (const tag of isaTags) {
      totalCandidates++;
      fubByTag.get(tag)?.add(person.id);
      const existing = existingByTag.get(tag);
      if (existing && existing.has(person.id)) {
        alreadyPresent++;
        continue;
      }
      proxyHist[proxy.source]++;
      const raw = JSON.stringify({
        backfill: true,
        backfill_source: proxy.source,
        backfill_run_at: new Date().toISOString(),
        person_summary: {
          id: person.id,
          assignedUserId: isaUserId,
          assignedTo: person.assignedTo ?? null,
          created: person.created ?? null,
          updated: person.updated ?? null,
          lastActivity: person.lastActivity ?? null,
          tags: Array.isArray(person.tags) ? person.tags : [],
        },
      });
      lines.push(
        `INSERT INTO tag_events (tag, fub_person_id, isa_user_id, occurred_at, raw_json) ` +
          `VALUES (${sqlString(tag)}, ${sqlNum(person.id)}, ${sqlNum(isaUserId)}, ${sqlString(proxy.occurredAt)}, ${sqlString(raw)}) ` +
          `ON CONFLICT(tag, fub_person_id) DO NOTHING;`,
      );
      inserted++;
    }
  }

  const ghostsByTag = new Map();
  for (const [tag, existing] of existingByTag) {
    if (!ISA_TAGS.includes(tag)) continue;
    const fubSet = fubByTag.get(tag) ?? new Set();
    const ghosts = [];
    for (const pid of existing) {
      if (!fubSet.has(pid)) ghosts.push(pid);
    }
    if (ghosts.length > 0) ghostsByTag.set(tag, ghosts);
    deletedGhosts += ghosts.length;
  }

  for (const [tag, ghosts] of ghostsByTag) {
    const idList = ghosts.join(",");
    lines.push(
      `DELETE FROM tag_events WHERE tag = ${sqlString(tag)} AND fub_person_id IN (${idList});`,
    );
  }

  return {
    lines,
    totalCandidates,
    alreadyPresent,
    inserted,
    deletedGhosts,
    ghostsByTag,
    proxyHist,
  };
}

async function main() {
  console.log(
    `Backfill mode: ${dryRun ? "dry-run" : "APPLY"} target=${local ? "local" : "remote"} D1`,
  );
  console.log(`FUB API key kind: ${apiKeyKind}`);
  console.log(`FUB base URL: ${baseUrl}`);
  console.log("");

  console.log("Step 1: read existing D1 state...");
  const existingByTag = readExistingTagEventIndex();
  const existingLeadStates = readExistingLeadStateMap();
  const existingIsaIds = readExistingIsaIds();
  let totalExistingTagEvents = 0;
  for (const s of existingByTag.values()) totalExistingTagEvents += s.size;
  console.log(
    `  tag_events rows: ${totalExistingTagEvents}, leads rows: ${existingLeadStates.size}, isas rows: ${existingIsaIds.size}`,
  );
  console.log("");

  console.log("Step 2: paginate FUB for each ISA tag...");
  const personMap = new Map();
  let totalApiCalls = 0;
  for (const tag of ISA_TAGS) {
    const aliases = TAG_QUERY_ALIASES[tag] ?? [tag];
    for (const queryTag of aliases) {
      const t0 = Date.now();
      const { records, pages } = await paginateTag(queryTag);
      totalApiCalls += pages;
      console.log(
        `  ${`${tag} (${queryTag})`.padEnd(48)} ${String(records.length).padStart(6)} people  ${pages} page(s)  ${Date.now() - t0}ms`,
      );
      for (const p of records) {
        const personId = p.id;
        if (!Number.isFinite(personId)) continue;
        const existing = personMap.get(personId);
        if (existing) {
          if (!existing.isaTags.has(tag)) existing.isaTags.add(tag);
          existing.person = p;
        } else {
          personMap.set(personId, { person: p, isaTags: new Set([tag]) });
        }
      }
    }
  }
  for (const entry of personMap.values()) {
    entry.isaTags = [...entry.isaTags];
  }
  console.log(`  unique people across all ISA tags: ${personMap.size}`);
  console.log(`  FUB API calls used: ${totalApiCalls}`);
  console.log("");

  console.log("Step 3: build SQL statements...");
  const isaResult = buildIsaUpserts(personMap, existingIsaIds);
  const leadResult = buildLeadUpserts(personMap, existingLeadStates);
  const tagResult = buildTagEventReconcile(personMap, existingByTag);

  console.log(`  isas upserts:                ${isaResult.count} new id(s)`);
  console.log(
    `  leads:  insert=${leadResult.inserted}  seed-tag-state=${leadResult.seeded}  preserve-existing-tag-state=${leadResult.skippedAlreadySeeded}`,
  );
  console.log(
    `  tag_events:  fub-candidates=${tagResult.totalCandidates}  already-present=${tagResult.alreadyPresent}  insert=${tagResult.inserted}  delete-ghosts=${tagResult.deletedGhosts}`,
  );
  if (tagResult.ghostsByTag.size > 0) {
    for (const [tag, ghosts] of tagResult.ghostsByTag) {
      console.log(
        `    ghosts ${tag}: ${ghosts.length} (${ghosts.slice(0, 5).join(",")}${ghosts.length > 5 ? ",..." : ""})`,
      );
    }
  }
  console.log(
    `  proxy histogram:  ${JSON.stringify(tagResult.proxyHist)}`,
  );
  console.log("");

  const sql =
    [
      "-- Generated by apps/api/scripts/backfill-tag-events.mjs",
      `-- Generated at: ${new Date().toISOString()}`,
      `-- Target: ${local ? "local" : "remote"} D1`,
      "",
      ...isaResult.lines,
      "",
      ...leadResult.lines,
      "",
      ...tagResult.lines,
      "",
    ].join("\n");

  const sqlPath = path.join(APPS_API_DIR, "scripts", "backfill-tag-events.generated.sql");
  writeFileSync(sqlPath, sql, "utf8");
  console.log(
    `  wrote ${sql.split("\n").length} lines (${(sql.length / 1024).toFixed(1)} KB) to ${path.relative(REPO_ROOT, sqlPath)}`,
  );
  console.log("");

  if (dryRun) {
    console.log(
      "Dry-run complete. Re-run with --apply to write to D1.\n" +
        "  node apps/api/scripts/backfill-tag-events.mjs --apply" +
        (local ? " --local" : ""),
    );
    return;
  }

  const totalLines =
    isaResult.lines.length + leadResult.lines.length + tagResult.lines.length;
  if (totalLines === 0) {
    console.log("Nothing to apply -- D1 is already in sync with FUB.");
    return;
  }

  console.log(`Step 4: apply SQL via wrangler d1 execute --${local ? "local" : "remote"} --file=...`);
  runWranglerFile(sqlPath);
  console.log("");
  console.log("Done.");
}

main().catch((err) => {
  console.error("\nbackfill failed:", err);
  process.exit(1);
});
