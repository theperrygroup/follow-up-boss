#!/usr/bin/env node

/**
 * @file apps/api/scripts/backfill-leads-first-call.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Backfill `leads.first_call_time` from MIN(call timestamp) per person (Unix seconds).
 * Only updates rows where `first_call_time` IS NULL.
 *
 *   node scripts/backfill-leads-first-call.mjs --days=365 --apply
 */

import { d1ExecuteJson, firstResultRows } from "./lib/wrangler-d1.mjs";

function parseArgs(argv) {
  let apply = false;
  let days = 365;
  let local = false;
  for (const a of argv) {
    if (a === "--apply") apply = true;
    else if (a === "--local") local = true;
    else if (a.startsWith("--days=")) days = Number.parseInt(a.slice("--days=".length), 10);
  }
  if (!Number.isFinite(days) || days < 1) throw new Error("bad --days");
  return { apply, days, remote: !local };
}

function sqlEscape(str) {
  return str.replace(/'/g, "''");
}

function main() {
  const { apply, days, remote } = parseArgs(process.argv.slice(2));
  const fromIso = new Date(Date.now() - days * 86400000).toISOString();
  const fromLit = sqlEscape(fromIso);

  const sql = `
    SELECT c.fub_person_id AS pid,
           MIN(CAST(strftime('%s', COALESCE(c.created_at, c.called_at)) AS INTEGER)) AS first_ts
    FROM calls c
    WHERE COALESCE(c.created_at, c.called_at) >= '${fromLit}'
      AND c.fub_person_id IS NOT NULL
    GROUP BY c.fub_person_id
  `;
  const rows = firstResultRows(d1ExecuteJson(sql, { remote }));
  const pending = rows.filter(
    (r) =>
      r.pid != null &&
      r.first_ts != null &&
      Number.isFinite(Number(r.first_ts)),
  );
  console.log(`Found ${pending.length} person ids with call activity since ${fromIso}`);

  if (!apply) {
    console.log("Dry-run — pass --apply to UPDATE leads WHERE first_call_time IS NULL");
    return;
  }

  let updated = 0;
  const BATCH = 30;
  for (let i = 0; i < pending.length; i += BATCH) {
    const slice = pending.slice(i, i + BATCH);
    const cases = slice
      .map((r) => `WHEN ${Number(r.pid)} THEN ${Number(r.first_ts)}`)
      .join(" ");
    const ids = slice.map((r) => Number(r.pid)).join(",");
    const upd = `
      UPDATE leads
      SET first_call_time = CASE fub_person_id ${cases} END
      WHERE fub_person_id IN (${ids})
        AND first_call_time IS NULL
    `;
    d1ExecuteJson(upd, { remote });
    updated += slice.length;
  }
  console.log(`Issued batched UPDATEs covering ${updated} cohort rows (skipped already-set first_call_time).`);
}

main();
