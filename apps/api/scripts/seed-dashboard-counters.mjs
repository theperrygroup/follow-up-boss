#!/usr/bin/env node

/**
 * @file apps/api/scripts/seed-dashboard-counters.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Seed `dashboard_counters` baseline metrics (manager / ops diagnostics).
 * Dry-run by default; `--apply` writes rows. All counts are scoped to `--days`.
 *
 *   node scripts/seed-dashboard-counters.mjs --days=90 --apply
 */

import { d1ExecuteJson, firstResultRows } from "./lib/wrangler-d1.mjs";

function parseArgs(argv) {
  let apply = false;
  let days = 90;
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

function scalar(sql, remote) {
  const rows = firstResultRows(d1ExecuteJson(sql, { remote }));
  const k = Object.keys(rows[0] ?? {})[0];
  if (!k) return 0;
  const v = rows[0][k];
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function main() {
  const { apply, days, remote } = parseArgs(process.argv.slice(2));
  const fromIso = new Date(Date.now() - days * 86400000).toISOString();
  const fromLit = sqlEscape(fromIso);
  const outboundPred =
    "(call_type = 'outbound' OR (call_type IS NULL AND is_incoming = 0))";

  const calls = scalar(
    `SELECT COUNT(*) AS n FROM calls WHERE ${outboundPred} AND COALESCE(created_at, called_at) >= '${fromLit}'`,
    remote,
  );
  const transfers = scalar(
    `SELECT COUNT(*) AS n FROM transfer_events WHERE transferred_at >= '${fromLit}'`,
    remote,
  );
  const msgs = scalar(
    `SELECT COUNT(*) AS n FROM isa_outbound_messages WHERE occurred_at >= '${fromLit}'`,
    remote,
  );

  console.log(`Window from ${fromIso}: outbound_calls=${calls} transfers=${transfers} outbound_messages=${msgs}`);

  const nowUx = Math.floor(Date.now() / 1000);
  const metrics = [
    [`outbound_calls_${days}d`, calls],
    [`transfer_events_${days}d`, transfers],
    [`isa_outbound_messages_${days}d`, msgs],
  ];

  if (!apply) {
    console.log("Dry-run — pass --apply to INSERT OR REPLACE dashboard_counters");
    return;
  }

  for (const [name, val] of metrics) {
    const sql = `
      INSERT INTO dashboard_counters (metric_name, metric_value, updated_at)
      VALUES ('${sqlEscape(name)}', ${Math.floor(val)}, ${nowUx})
      ON CONFLICT(metric_name) DO UPDATE SET
        metric_value = excluded.metric_value,
        updated_at = excluded.updated_at
    `;
    d1ExecuteJson(sql, { remote });
  }
  console.log(`Upserted ${metrics.length} dashboard_counters rows.`);
}

main();
