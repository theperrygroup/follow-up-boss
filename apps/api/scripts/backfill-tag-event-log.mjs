#!/usr/bin/env node

/**
 * @file apps/api/scripts/backfill-tag-event-log.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Bootstrap the append-only `tag_event_log` (migration 0008) from the
 * historical sources we already have in D1:
 *
 *   1. `webhook_log` peopleTagsCreated rows  -- "true" history within the
 *      30-day retention window. The webhook payload only carries
 *      `resourceIds` (FUB never embeds the tag list), so this script
 *      pairs each historical webhook with the lead's CURRENT ISA tags
 *      from `tag_events` and writes one log row per (tag, person)
 *      using `body.eventCreated` as `occurred_at` and `body.eventId` as
 *      the idempotency key. The partial UNIQUE on
 *      (tag, fub_person_id, event_id) makes re-runs a no-op for any
 *      webhook that has already been imported. The MIN(occurred_at)
 *      reducer in the dashboard always picks the EARLIEST observation,
 *      so a remove/re-add cycle in the live data cannot inflate the
 *      historical first-application date.
 *
 *   2. `tag_events` fallback -- for any (tag, fub_person_id) pair that
 *      step 1 did not produce a row for (e.g. the original webhook
 *      pre-dates the 30-day retention window, or the row was loaded
 *      via a previous reconcile run rather than a webhook), we append
 *      a single best-effort row using `tag_events.occurred_at` and
 *      `source = 'backfill_tag_events'`. We can't do better without
 *      true historical webhook data.
 *
 * The dashboard's first-occurrence semantic queries `tag_event_log`
 * with `MIN(occurred_at) GROUP BY (tag, fub_person_id)`; this script
 * is therefore a one-time bootstrap that converges the existing
 * 39/16/10-style "today" inflation toward true first-application
 * counts for any (tag, lead) pair whose first webhook is still inside
 * the retention window. After this runs the going-forward webhook
 * handler keeps the log fresh on every delivery.
 *
 * Idempotency
 * -----------
 *  - Step 1 inserts use `(tag, fub_person_id, event_id)` matching: the
 *    first time we import an `eventId` it lands; subsequent runs hit
 *    the partial UNIQUE and become no-ops.
 *  - Step 2 inserts pre-load all current `tag_event_log`
 *    `(tag, fub_person_id)` pairs and skip writing if any row already
 *    exists for that pair. Re-runs do not duplicate the fallback row.
 *  - The script writes a single generated SQL file and applies it via
 *    `wrangler d1 execute --file`; you can inspect the file before
 *    apply.
 *
 * Usage
 * -----
 *   node apps/api/scripts/backfill-tag-event-log.mjs               # dry-run (default)
 *   node apps/api/scripts/backfill-tag-event-log.mjs --apply       # apply to remote D1
 *   node apps/api/scripts/backfill-tag-event-log.mjs --apply --local
 *                                                                  # apply to local D1
 */

import process from "node:process";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APPS_API_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(APPS_API_DIR, "../..");

export const ISA_TAG_SET = new Set([
  "ISA_TRANSFER_SUCCESSFUL",
  "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  "ISA_TRANSFER_UNSUCCESSFUL",
  "ISA-HANDOFF",
  "ISA-WORKING",
  "ISA-RECYCLE",
  "ISA-VIEWED",
  "ISA-Viewed",
  "ISA-Working",
  "ISA-Recycle",
  "TRANSFERRED TO AGENT",
]);

const args = new Set(process.argv.slice(2));
const dryRun = !args.has("--apply");
const local = args.has("--local");

export function sqlString(s) {
  if (s === null || s === undefined) return "NULL";
  return `'${String(s).replace(/'/g, "''")}'`;
}

export function sqlNum(n) {
  if (n === null || n === undefined) return "NULL";
  const v = Number(n);
  return Number.isFinite(v) ? String(v) : "NULL";
}

/**
 * Convert the raw `tag_events` query result into the
 * `personId -> [{tag, isa_user_id, occurred_at}]` shape consumed by
 * `buildWebhookBackfillStatements`. ISA tags only.
 */
export function indexTagEventsByPerson(rows) {
  const byPerson = new Map();
  for (const r of rows) {
    if (!ISA_TAG_SET.has(r.tag)) continue;
    let arr = byPerson.get(r.fub_person_id);
    if (!arr) {
      arr = [];
      byPerson.set(r.fub_person_id, arr);
    }
    arr.push(r);
  }
  return byPerson;
}

/**
 * Convert existing `tag_event_log` rows into the
 * `(byPair, presentPairs)` indexes used by the backfill builders.
 * `byPair` keys map to a Set of `event_id | "<null>"`; `presentPairs`
 * is the set of `(tag|fub_person_id)` keys with at least one row.
 */
export function indexExistingLog(rows) {
  const byPair = new Map();
  const presentPairs = new Set();
  for (const r of rows) {
    const key = `${r.tag}|${r.fub_person_id}`;
    presentPairs.add(key);
    let s = byPair.get(key);
    if (!s) {
      s = new Set();
      byPair.set(key, s);
    }
    s.add(r.event_id ?? "<null>");
  }
  return { byPair, presentPairs };
}

function runWranglerJsonCommand(commandSql) {
  const wrangleArgs = [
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
  const out = execFileSync("npx", wrangleArgs, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  }).toString();
  const start = out.indexOf("[");
  if (start < 0) {
    throw new Error(
      `Could not find JSON in wrangler output:\n${out.slice(0, 800)}`,
    );
  }
  return JSON.parse(out.slice(start));
}

function runWranglerFile(filePath) {
  const wrangleArgs = [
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
  execFileSync("npx", wrangleArgs, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function readWebhookLog() {
  const parsed = runWranglerJsonCommand(
    "SELECT id, event_id, received_at, body_json FROM webhook_log " +
      "WHERE event = 'peopleTagsCreated' ORDER BY received_at ASC",
  );
  return parsed[0]?.results ?? [];
}

function readTagEvents() {
  const parsed = runWranglerJsonCommand(
    "SELECT tag, fub_person_id, isa_user_id, occurred_at FROM tag_events",
  );
  const results = parsed[0]?.results ?? [];
  return { rows: results, byPerson: indexTagEventsByPerson(results) };
}

function readExistingLogPairs() {
  const parsed = runWranglerJsonCommand(
    "SELECT tag, fub_person_id, event_id FROM tag_event_log",
  );
  const results = parsed[0]?.results ?? [];
  return indexExistingLog(results);
}

export function buildWebhookBackfillStatements(
  webhookRows,
  byPerson,
  byPair,
  presentPairs,
) {
  const lines = [];
  let rowsConsidered = 0;
  let rowsSkippedNoIsaTags = 0;
  let pairsAlreadyImported = 0;
  let pairsToInsert = 0;
  let webhooksWithBadJson = 0;

  for (const row of webhookRows) {
    rowsConsidered++;
    let body;
    try {
      body = JSON.parse(row.body_json);
    } catch {
      webhooksWithBadJson++;
      continue;
    }
    const eventCreated =
      typeof body.eventCreated === "string" ? body.eventCreated : row.received_at;
    const eventId =
      typeof body.eventId === "string" && body.eventId.length > 0
        ? body.eventId
        : null;
    const personIds = Array.isArray(body.resourceIds) ? body.resourceIds : [];

    for (const pidRaw of personIds) {
      const pid = Number(pidRaw);
      if (!Number.isFinite(pid)) continue;
      const isaTagsForPerson = byPerson.get(pid) ?? [];
      if (isaTagsForPerson.length === 0) {
        rowsSkippedNoIsaTags++;
        continue;
      }
      for (const te of isaTagsForPerson) {
        const pairKey = `${te.tag}|${pid}`;
        const existingForPair = byPair.get(pairKey);
        const eventIdKey = eventId ?? "<null>";
        if (existingForPair && existingForPair.has(eventIdKey)) {
          pairsAlreadyImported++;
          continue;
        }
        // Skip writing duplicate (tag, person, event_id=NULL) rows
        // within a single backfill run: the partial UNIQUE only
        // protects rows where event_id IS NOT NULL.
        if (eventId === null && existingForPair && existingForPair.has("<null>")) {
          pairsAlreadyImported++;
          continue;
        }
        pairsToInsert++;
        let s = byPair.get(pairKey);
        if (!s) {
          s = new Set();
          byPair.set(pairKey, s);
        }
        s.add(eventIdKey);
        // The fallback step (`buildTagEventsFallback`) gates on
        // `presentPairs`, so we have to mark the pair as present
        // here too -- otherwise step 2 would re-insert this same
        // (tag, lead) under `source = 'backfill_tag_events'` and
        // double-write the row.
        if (presentPairs) presentPairs.add(pairKey);

        const raw = JSON.stringify({
          backfill: true,
          backfill_source: "webhook_log",
          backfill_webhook_log_id: row.id,
          backfill_run_at: new Date().toISOString(),
          eventId,
          eventCreated,
          received_at: row.received_at,
        });
        lines.push(
          `INSERT INTO tag_event_log (tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json) ` +
            `VALUES (${sqlString(te.tag)}, ${sqlNum(pid)}, ${sqlNum(te.isa_user_id)}, ${sqlString(eventCreated)}, ${sqlString(eventId)}, 'backfill_webhook_log', ${sqlString(raw)});`,
        );
      }
    }
  }

  return {
    lines,
    rowsConsidered,
    rowsSkippedNoIsaTags,
    pairsAlreadyImported,
    pairsToInsert,
    webhooksWithBadJson,
  };
}

export function buildTagEventsFallback(tagEvents, presentPairs) {
  const lines = [];
  let alreadyHavePair = 0;
  let inserted = 0;
  for (const r of tagEvents) {
    if (!ISA_TAG_SET.has(r.tag)) continue;
    const pairKey = `${r.tag}|${r.fub_person_id}`;
    if (presentPairs.has(pairKey)) {
      alreadyHavePair++;
      continue;
    }
    presentPairs.add(pairKey);
    inserted++;
    const raw = JSON.stringify({
      backfill: true,
      backfill_source: "tag_events",
      backfill_run_at: new Date().toISOString(),
      tag_events_occurred_at: r.occurred_at,
    });
    lines.push(
      `INSERT INTO tag_event_log (tag, fub_person_id, isa_user_id, occurred_at, event_id, source, raw_json) ` +
        `VALUES (${sqlString(r.tag)}, ${sqlNum(r.fub_person_id)}, ${sqlNum(r.isa_user_id)}, ${sqlString(r.occurred_at)}, NULL, 'backfill_tag_events', ${sqlString(raw)});`,
    );
  }
  return { lines, alreadyHavePair, inserted };
}

async function main() {
  console.log(
    `Backfill mode: ${dryRun ? "dry-run" : "APPLY"} target=${local ? "local" : "remote"} D1`,
  );
  console.log("");

  console.log("Step 1: read existing D1 state...");
  const webhookRows = readWebhookLog();
  const { rows: tagEventRows, byPerson } = readTagEvents();
  const { byPair, presentPairs } = readExistingLogPairs();
  console.log(
    `  webhook_log peopleTagsCreated rows: ${webhookRows.length}, tag_events rows: ${tagEventRows.length}, existing tag_event_log pairs: ${presentPairs.size}`,
  );
  console.log("");

  console.log("Step 2: build SQL for webhook_log -> tag_event_log...");
  const webhookResult = buildWebhookBackfillStatements(
    webhookRows,
    byPerson,
    byPair,
    presentPairs,
  );
  console.log(
    `  webhooks scanned=${webhookResult.rowsConsidered}` +
      `  bad-json=${webhookResult.webhooksWithBadJson}` +
      `  resources-without-current-isa-tags=${webhookResult.rowsSkippedNoIsaTags}` +
      `  pairs-already-imported=${webhookResult.pairsAlreadyImported}` +
      `  pairs-to-insert=${webhookResult.pairsToInsert}`,
  );
  console.log("");

  console.log("Step 3: build SQL for tag_events fallback...");
  const fallbackResult = buildTagEventsFallback(tagEventRows, presentPairs);
  console.log(
    `  tag_events fallback rows:  already-covered=${fallbackResult.alreadyHavePair}  insert=${fallbackResult.inserted}`,
  );
  console.log("");

  const sql =
    [
      "-- Generated by apps/api/scripts/backfill-tag-event-log.mjs",
      `-- Generated at: ${new Date().toISOString()}`,
      `-- Target: ${local ? "local" : "remote"} D1`,
      "",
      "-- Step A: import historical peopleTagsCreated webhooks (last ~30d)",
      ...webhookResult.lines,
      "",
      "-- Step B: best-effort fallback from tag_events (anything older or non-webhook-sourced)",
      ...fallbackResult.lines,
      "",
    ].join("\n");

  const sqlPath = path.join(
    APPS_API_DIR,
    "scripts",
    "backfill-tag-event-log.generated.sql",
  );
  writeFileSync(sqlPath, sql, "utf8");
  console.log(
    `  wrote ${sql.split("\n").length} lines (${(sql.length / 1024).toFixed(1)} KB) to ${path.relative(REPO_ROOT, sqlPath)}`,
  );
  console.log("");

  if (dryRun) {
    console.log(
      "Dry-run complete. Re-run with --apply to write to D1.\n" +
        "  node apps/api/scripts/backfill-tag-event-log.mjs --apply" +
        (local ? " --local" : ""),
    );
    return;
  }

  const totalLines =
    webhookResult.lines.length + fallbackResult.lines.length;
  if (totalLines === 0) {
    console.log("Nothing to apply -- tag_event_log is already in sync.");
    return;
  }

  console.log(
    `Step 4: apply SQL via wrangler d1 execute --${local ? "local" : "remote"} --file=...`,
  );
  runWranglerFile(sqlPath);
  console.log("");
  console.log("Done.");
}

// Only run main() when invoked as a script (not when imported by tests).
// Normalize argv[1] to a file URL so paths containing spaces behave the
// same way as import.meta.url.
const invokedAs =
  process.argv[1] && process.argv[1].length > 0
    ? pathToFileURL(path.resolve(process.argv[1])).href
    : null;
if (invokedAs && import.meta.url === invokedAs) {
  main().catch((err) => {
    console.error("\nbackfill-tag-event-log failed:", err);
    process.exit(1);
  });
}
