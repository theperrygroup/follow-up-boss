#!/usr/bin/env node

/**
 * @file apps/api/scripts/bootstrap-pipeline-maps.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Seeds the manager-editable funnel maps (`pipeline_stage_map`,
 * `appointment_outcome_map`) with every FUB pipeline-stage and
 * appointment-outcome the account currently exposes via REST. Existing
 * rows are left untouched (`ON CONFLICT DO NOTHING`) so manual class
 * assignments survive re-runs. New rows land with `stage_class` /
 * `outcome_class = 'unmapped'` so the funnel-warnings panel surfaces them.
 *
 * Usage (against the **remote** D1 used by the production Worker):
 *
 *   FOLLOW_UP_BOSS_API_KEY=... \
 *   FOLLOW_UP_BOSS_X_SYSTEM_KEY=... \
 *   node apps/api/scripts/bootstrap-pipeline-maps.mjs --remote
 *
 * Pass `--local` to apply against the wrangler local-dev D1 instead.
 *
 * Lead-stage map is seeded by migration 0011 with sensible defaults;
 * after the first deploy run `bootstrap-pipeline-maps.mjs --pull-stages`
 * to discover any custom team Lead Stages and queue them as `unmapped`.
 */

import process from "node:process";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const args = new Set(process.argv.slice(2));
const remote = args.has("--remote");
const local = args.has("--local");
const pullStages = args.has("--pull-stages");

if (!remote && !local) {
  console.error("Pass --remote or --local to choose the D1 environment.");
  process.exit(1);
}

function loadDotenv(path) {
  try {
    const text = readFileSync(path, "utf8");
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
    }
    return out;
  } catch {
    return {};
  }
}

const env = {
  ...loadDotenv("apps/api/.dev.vars"),
  ...loadDotenv("apps/api/.env"),
  ...process.env,
};

const apiKey = env.FOLLOW_UP_BOSS_OWNER_API_KEY ?? env.FOLLOW_UP_BOSS_API_KEY;
const xSystem = env.FOLLOW_UP_BOSS_X_SYSTEM ?? "ThePerryGroupBarry";
const xSystemKey = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;
const baseUrl = (env.FUB_BASE_URL ?? "https://api.followupboss.com/v1").replace(/\/+$/, "");

if (!apiKey || !xSystemKey) {
  console.error(
    "Missing FUB credentials. Set FOLLOW_UP_BOSS_API_KEY (or _OWNER_) and FOLLOW_UP_BOSS_X_SYSTEM_KEY in env / .env / .dev.vars.",
  );
  process.exit(1);
}

function authHeader() {
  return `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
}

function headers() {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: authHeader(),
    "X-System": xSystem,
    "X-System-Key": xSystemKey,
  };
}

async function fubGet(path) {
  const res = await fetch(`${baseUrl}${path}`, { headers: headers() });
  if (!res.ok) {
    throw new Error(`GET ${path} -> ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

async function listAll(resourceName, listKey) {
  const out = [];
  let next = null;
  while (true) {
    const path = next
      ? `/${resourceName}?next=${encodeURIComponent(next)}&limit=100`
      : `/${resourceName}?limit=100`;
    const data = await fubGet(path);
    const rows = Array.isArray(data[listKey]) ? data[listKey] : [];
    for (const r of rows) out.push(r);
    next = data?._metadata?.next ?? null;
    if (!next) break;
  }
  return out;
}

function escapeSqlString(s) {
  if (s == null) return "NULL";
  return `'${String(s).replace(/'/g, "''")}'`;
}

async function buildSql() {
  const stmts = [];

  console.log("Fetching pipelines...");
  const pipelines = await listAll("pipelines", "pipelines");
  console.log(`  found ${pipelines.length} pipelines`);
  for (const p of pipelines) {
    const stages = Array.isArray(p.stages) ? p.stages : [];
    for (const st of stages) {
      stmts.push(
        `INSERT INTO pipeline_stage_map (pipeline_stage_id, pipeline_id, stage_class, display_label) ` +
          `VALUES (${Number(st.id)}, ${Number(p.id)}, 'unmapped', ${escapeSqlString(st.name)}) ` +
          `ON CONFLICT(pipeline_stage_id) DO NOTHING;`,
      );
    }
  }

  console.log("Fetching appointment outcomes...");
  let outcomes = [];
  try {
    outcomes = await listAll("appointmentOutcomes", "appointmentOutcomes");
    console.log(`  found ${outcomes.length} outcomes`);
  } catch (err) {
    console.warn(`  appointmentOutcomes fetch failed: ${err.message}`);
  }
  for (const o of outcomes) {
    stmts.push(
      `INSERT INTO appointment_outcome_map (outcome_id, outcome_class, display_label) ` +
        `VALUES (${Number(o.id)}, 'unmapped', ${escapeSqlString(o.name)}) ` +
        `ON CONFLICT(outcome_id) DO NOTHING;`,
    );
  }

  if (pullStages) {
    console.log("Fetching lead stages...");
    let stages = [];
    try {
      stages = await listAll("stages", "stages");
      console.log(`  found ${stages.length} lead stages`);
    } catch (err) {
      console.warn(`  stages fetch failed: ${err.message}`);
    }
    for (const s of stages) {
      stmts.push(
        `INSERT INTO lead_stage_map (stage_name, stage_class) ` +
          `VALUES (${escapeSqlString(s.name)}, 'unmapped') ` +
          `ON CONFLICT(stage_name) DO NOTHING;`,
      );
    }
  }

  return stmts.join("\n");
}

async function main() {
  const sql = await buildSql();
  if (!sql) {
    console.log("No rows discovered. Nothing to do.");
    return;
  }

  // Write the generated SQL relative to the wrangler cwd (apps/api) so the
  // --file path passed to `wrangler d1 execute` resolves regardless of where
  // the script is invoked from. Recording both the absolute path (logged)
  // and the wrangler-relative path (passed via --file) keeps debugging easy.
  const wranglerCwd = "apps/api";
  const wranglerRelativeSqlPath = "scripts/bootstrap-pipeline-maps.generated.sql";
  const sqlPath = `${wranglerCwd}/${wranglerRelativeSqlPath}`;
  writeFileSync(sqlPath, sql + "\n", "utf8");
  console.log(`Wrote ${sqlPath} (${sql.split("\n").length} statements).`);

  const flag = remote ? "--remote" : "--local";
  console.log(`Applying with wrangler d1 execute fub-isa ${flag}...`);
  const result = spawnSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "fub-isa",
      flag,
      "--file",
      wranglerRelativeSqlPath,
    ],
    { stdio: "inherit", cwd: wranglerCwd },
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  console.log("Done. Visit the dashboard's Settings > Funnel maps tab to assign classes.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
