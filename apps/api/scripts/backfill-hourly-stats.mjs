#!/usr/bin/env node

/**
 * @file apps/api/scripts/backfill-hourly-stats.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Recompute `hourly_stats` from `calls` + `transfer_events` over the last N days.
 * Dry-run by default; pass `--apply` to DELETE overlapping buckets and INSERT fresh sums.
 *
 *   node scripts/backfill-hourly-stats.mjs --days=90 --apply
 *
 * Uses `wrangler d1 execute --remote` (omit `--remote` with `--local`).
 */

import { d1ExecuteJson, firstResultRows } from "./lib/wrangler-d1.mjs";
import { bucketHourKey } from "./lib/hour-bucket.mjs";

const APP_TZ = "America/Denver";

function parseArgs(argv) {
  let apply = false;
  let days = 90;
  let remote = true;
  let local = false;
  for (const a of argv) {
    if (a === "--apply") apply = true;
    else if (a === "--remote") remote = true;
    else if (a === "--local") {
      local = true;
      remote = false;
    } else if (a.startsWith("--days=")) days = Number.parseInt(a.slice("--days=".length), 10);
  }
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    throw new Error("--days=N must be between 1 and 3650");
  }
  return { apply, days, remote: local ? false : remote };
}

function sqlEscape(str) {
  return str.replace(/'/g, "''");
}

function fetchScalar(sql, remote) {
  const rows = firstResultRows(d1ExecuteJson(sql, { remote }));
  const k = Object.keys(rows[0] ?? {})[0];
  if (!k) return null;
  const v = rows[0][k];
  return typeof v === "number" ? v : v != null ? Number(v) : null;
}

function loadMinConvSeconds(remote) {
  const sql = `SELECT value_json FROM settings WHERE key = 'minCallDurationSeconds' LIMIT 1`;
  const rows = firstResultRows(d1ExecuteJson(sql, { remote }));
  const raw = rows[0]?.value_json;
  if (raw == null) return 60;
  try {
    const n = Number.parseInt(JSON.parse(raw), 10);
    return Number.isFinite(n) && n >= 0 ? n : 60;
  } catch {
    const n = Number.parseInt(String(raw), 10);
    return Number.isFinite(n) && n >= 0 ? n : 60;
  }
}

function main() {
  const { apply, days, remote } = parseArgs(process.argv.slice(2));
  const flag = remote ? "--remote" : "--local";
  console.log(
    `hourly_stats backfill (${flag}) days=${days} minConvSeconds=<from settings> apply=${apply}`,
  );

  const minConv = loadMinConvSeconds(remote);
  console.log(`Using minCallDurationSeconds=${minConv} for conversations column`);

  const fromIso = new Date(Date.now() - days * 86400000).toISOString();
  const fromLit = sqlEscape(fromIso);

  const outboundPred =
    "(c.call_type = 'outbound' OR (c.call_type IS NULL AND c.is_incoming = 0))";

  const callsSql = `
    SELECT COALESCE(c.created_at, c.called_at) AS ts,
           CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS isa_id,
           COALESCE(c.duration, c.duration_seconds, 0) AS dur
    FROM calls c
    WHERE ${outboundPred}
      AND COALESCE(c.created_at, c.called_at) >= '${fromLit}'
      AND CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) IS NOT NULL
  `;

  const callRows = firstResultRows(d1ExecuteJson(callsSql, { remote }));
  const xferSql = `
    SELECT transferred_at AS ts, isa_user_id AS isa_id
    FROM transfer_events
    WHERE isa_user_id IS NOT NULL
      AND transferred_at >= '${fromLit}'
  `;
  const xferRows = firstResultRows(d1ExecuteJson(xferSql, { remote }));

  /** @type {Map<string, { dials: number; conversations: number; transfers: number; talk: number }>} */
  const agg = new Map();

  for (const r of callRows) {
    const ts = r.ts;
    const isaId = r.isa_id;
    const dur = Number(r.dur ?? 0);
    if (!ts || isaId == null) continue;
    let hour;
    try {
      hour = bucketHourKey(ts, APP_TZ);
    } catch {
      continue;
    }
    const key = `${hour}|${isaId}`;
    let cell = agg.get(key);
    if (!cell) {
      cell = { dials: 0, conversations: 0, transfers: 0, talk: 0 };
      agg.set(key, cell);
    }
    cell.dials += 1;
    if (dur >= minConv) cell.conversations += 1;
    cell.talk += Math.max(0, Math.floor(dur));
  }

  for (const r of xferRows) {
    const ts = r.ts;
    const isaId = r.isa_id;
    if (!ts || isaId == null) continue;
    let hour;
    try {
      hour = bucketHourKey(ts, APP_TZ);
    } catch {
      continue;
    }
    const key = `${hour}|${isaId}`;
    let cell = agg.get(key);
    if (!cell) {
      cell = { dials: 0, conversations: 0, transfers: 0, talk: 0 };
      agg.set(key, cell);
    }
    cell.transfers += 1;
  }

  let minBucket = null;
  let maxBucket = null;
  for (const key of agg.keys()) {
    const hour = key.split("|")[0];
    if (!hour) continue;
    if (minBucket == null || hour < minBucket) minBucket = hour;
    if (maxBucket == null || hour > maxBucket) maxBucket = hour;
  }

  console.log(
    `Aggregated ${agg.size} (hour_bucket, isa_id) cells from ${callRows.length} call rows + ${xferRows.length} transfer rows`,
  );

  if (!apply) {
    console.log("Dry-run only — pass --apply to DELETE overlapping hourly_stats and INSERT.");
    return;
  }

  if (minBucket && maxBucket) {
    const del = `DELETE FROM hourly_stats WHERE hour_bucket >= '${sqlEscape(minBucket)}' AND hour_bucket <= '${sqlEscape(maxBucket)}'`;
    d1ExecuteJson(del, { remote });
    console.log(`Deleted hourly_stats in [${minBucket}, ${maxBucket}]`);
  }

  const entries = [...agg.entries()];
  const BATCH = 40;
  for (let i = 0; i < entries.length; i += BATCH) {
    const slice = entries.slice(i, i + BATCH);
    const values = slice
      .map(([key, c]) => {
        const [hour, isa] = key.split("|");
        return `('${sqlEscape(hour)}', ${Number(isa)}, ${c.dials}, ${c.conversations}, ${c.transfers}, ${c.talk})`;
      })
      .join(", ");
    const ins = `
      INSERT INTO hourly_stats (hour_bucket, isa_id, dials, conversations, transfers, talk_time_seconds)
      VALUES ${values}
      ON CONFLICT(hour_bucket, isa_id) DO UPDATE SET
        dials = excluded.dials,
        conversations = excluded.conversations,
        transfers = excluded.transfers,
        talk_time_seconds = excluded.talk_time_seconds
    `;
    d1ExecuteJson(ins, { remote });
  }
  console.log(`Upserted ${entries.length} hourly_stats rows.`);

  const verify = fetchScalar(`SELECT COUNT(*) AS n FROM hourly_stats`, remote);
  console.log(`hourly_stats row count (total table): ${verify}`);
}

main();
