#!/usr/bin/env node

/**
 * @file apps/api/scripts/backfill-tag-events-reattribute.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations/0001_init.sql (tag_events), 0008_tag_event_log.sql (tag_event_log), apps/api/src/webhooks/handlers.ts (processPersonTagsChange)
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-19
 */

/**
 * Re-attribute existing `tag_events` rows whose `isa_user_id` is stale
 * relative to the latest observation in `tag_event_log`.
 *
 * Background
 * ----------
 * Prior to the 2026-05-19 fix in `processPersonTagsChange`, the webhook
 * handler only called `Db.insertTagEvent` for tags that were *newly*
 * added in that webhook payload (`addedIsaTags`). Snapshot-only
 * observations — where the lead already carried the ISA tag from a
 * previous ISA — were written to `tag_event_log` but never refreshed the
 * `tag_events` state row. So a lead re-assigned to a new ISA continued
 * to appear under the *original* ISA's name in the Live activity feed
 * (`GET /api/events/recent`), which INNER JOINs `tag_events.isa_user_id`
 * to the active ISA roster.
 *
 * The going-forward fix (handlers.ts) now upserts `tag_events` on every
 * snapshot, but it cannot retroactively re-stamp rows that were last
 * touched before the deploy. This one-time backfill picks the most
 * recent `tag_event_log` row per `(tag, fub_person_id)` and re-stamps
 * `tag_events.isa_user_id` / `occurred_at` / `raw_json` accordingly,
 * but ONLY when the latest log row is strictly newer than the current
 * `tag_events.occurred_at` AND credits a different (non-null) ISA. This
 * mirrors the safety guard in `Db.insertTagEvent` (`ON CONFLICT ...
 * WHERE excluded.occurred_at > tag_events.occurred_at`) so the backfill
 * is a no-op against rows the handler has already converged.
 *
 * Idempotency
 * -----------
 * - The selection query gates on `latest.occurred_at > te.occurred_at`
 *   AND `latest.isa_user_id IS NOT NULL` AND
 *   `latest.isa_user_id != te.isa_user_id`. Re-running converges to
 *   zero candidate rows.
 * - The generated SQL is a single `UPDATE` per row; dry-run by default,
 *   write to D1 only with `--apply`.
 *
 * Usage
 * -----
 *   node apps/api/scripts/backfill-tag-events-reattribute.mjs
 *     # dry-run (default), writes generated SQL preview file
 *   node apps/api/scripts/backfill-tag-events-reattribute.mjs --apply
 *     # apply to remote D1
 *   node apps/api/scripts/backfill-tag-events-reattribute.mjs --apply --local
 *     # apply to local D1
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

/**
 * Selects (tag, fub_person_id) pairs whose latest `tag_event_log` row
 * disagrees with `tag_events.isa_user_id` AND is strictly newer. The
 * SELECT includes the active-roster check so we never re-stamp a state
 * row to an inactive/unknown user (mirrors Live activity's INNER JOIN).
 */
export function readReattributionCandidates() {
  const sql = `
    WITH latest AS (
      SELECT tag, fub_person_id, isa_user_id, occurred_at,
             ROW_NUMBER() OVER (
               PARTITION BY tag, fub_person_id
               ORDER BY datetime(occurred_at) DESC, id DESC
             ) AS rn
      FROM tag_event_log
    )
    SELECT te.tag                AS tag,
           te.fub_person_id      AS fub_person_id,
           te.isa_user_id        AS old_isa_user_id,
           te.occurred_at        AS old_occurred_at,
           latest.isa_user_id    AS new_isa_user_id,
           latest.occurred_at    AS new_occurred_at
    FROM tag_events te
    INNER JOIN latest
      ON latest.tag = te.tag
     AND latest.fub_person_id = te.fub_person_id
     AND latest.rn = 1
    INNER JOIN isas i
      ON i.fub_user_id = latest.isa_user_id
     AND i.active = 1
    WHERE latest.isa_user_id IS NOT NULL
      AND latest.isa_user_id != te.isa_user_id
      AND datetime(latest.occurred_at) > datetime(te.occurred_at)
  `.replace(/\s+/g, " ").trim();
  const parsed = runWranglerJsonCommand(sql);
  return parsed[0]?.results ?? [];
}

export function buildReattributionStatements(candidates, runStartedAt) {
  const lines = [];
  for (const r of candidates) {
    const raw = JSON.stringify({
      backfill: true,
      backfill_source: "tag_event_log_reattribute",
      backfill_run_at: runStartedAt,
      previous_isa_user_id: r.old_isa_user_id,
      previous_occurred_at: r.old_occurred_at,
      new_isa_user_id: r.new_isa_user_id,
      new_occurred_at: r.new_occurred_at,
    });
    lines.push(
      `UPDATE tag_events SET ` +
        `isa_user_id = ${sqlNum(r.new_isa_user_id)}, ` +
        `occurred_at = ${sqlString(r.new_occurred_at)}, ` +
        `raw_json    = ${sqlString(raw)} ` +
        `WHERE tag = ${sqlString(r.tag)} AND fub_person_id = ${sqlNum(r.fub_person_id)};`,
    );
  }
  return lines;
}

async function main() {
  console.log(
    `Re-attribution backfill: ${dryRun ? "dry-run" : "APPLY"} target=${local ? "local" : "remote"} D1`,
  );
  console.log("");

  console.log("Step 1: scan tag_events vs latest tag_event_log...");
  const candidates = readReattributionCandidates();
  console.log(`  candidates needing re-attribution: ${candidates.length}`);

  const byNewIsa = new Map();
  for (const c of candidates) {
    byNewIsa.set(c.new_isa_user_id, (byNewIsa.get(c.new_isa_user_id) ?? 0) + 1);
  }
  if (byNewIsa.size > 0) {
    console.log("  rows per receiving ISA (top 10):");
    [...byNewIsa.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .forEach(([isaId, n]) => console.log(`    isa_user_id=${isaId}  rows=${n}`));
  }
  console.log("");

  const runStartedAt = new Date().toISOString();
  const stmts = buildReattributionStatements(candidates, runStartedAt);

  const sqlBody = [
    "-- Generated by apps/api/scripts/backfill-tag-events-reattribute.mjs",
    `-- Generated at: ${runStartedAt}`,
    `-- Target: ${local ? "local" : "remote"} D1`,
    `-- Rows: ${stmts.length}`,
    "",
    ...stmts,
    "",
  ].join("\n");

  const sqlPath = path.join(
    APPS_API_DIR,
    "scripts",
    "backfill-tag-events-reattribute.generated.sql",
  );
  writeFileSync(sqlPath, sqlBody, "utf8");
  console.log(
    `  wrote ${stmts.length} UPDATE statements (${(sqlBody.length / 1024).toFixed(1)} KB) to ${path.relative(REPO_ROOT, sqlPath)}`,
  );
  console.log("");

  if (dryRun) {
    console.log(
      "Dry-run complete. Re-run with --apply to write to D1.\n" +
        "  node apps/api/scripts/backfill-tag-events-reattribute.mjs --apply" +
        (local ? " --local" : ""),
    );
    return;
  }

  if (stmts.length === 0) {
    console.log("Nothing to apply -- tag_events is already converged with tag_event_log.");
    return;
  }

  console.log(
    `Step 2: apply SQL via wrangler d1 execute --${local ? "local" : "remote"} --file=...`,
  );
  runWranglerFile(sqlPath);
  console.log("");
  console.log("Done.");
}

const invokedAs =
  process.argv[1] && process.argv[1].length > 0
    ? pathToFileURL(path.resolve(process.argv[1])).href
    : null;
if (invokedAs && import.meta.url === invokedAs) {
  main().catch((err) => {
    console.error("\nbackfill-tag-events-reattribute failed:", err);
    process.exit(1);
  });
}
