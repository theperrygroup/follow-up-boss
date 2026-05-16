#!/usr/bin/env node

/**
 * @file apps/api/scripts/infer-appointments-historical.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Drain `POST /api/manager/infer-appointments` in a loop (100 rows per Worker call)
 * until `processed === 0`. Requires `--apply`.
 *
 * Cookie: `--cookie=` **or** `AUTH_DEV_COOKIE` in `apps/api/.dev.vars`
 * (full header value, e.g. `auth=<payload>.<sig>`).
 *
 *   API_BASE_URL=https://isa-web.theperry.group node scripts/infer-appointments-historical.mjs --apply
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let apply = false;
  let maxBatches = 500;
  /** @type {string | null} */
  let cookie = null;
  /** @type {string | null} */
  let apiBase = process.env.API_BASE_URL ?? null;
  let pauseMs = 1000;

  for (const a of argv) {
    if (a === "--apply") apply = true;
    else if (a.startsWith("--cookie=")) cookie = a.slice("--cookie=".length);
    else if (a.startsWith("--api=")) apiBase = a.slice("--api=".length);
    else if (a.startsWith("--max-batches="))
      maxBatches = Number.parseInt(a.slice("--max-batches=".length), 10);
    else if (a.startsWith("--pause-ms="))
      pauseMs = Number.parseInt(a.slice("--pause-ms=".length), 10);
  }
  return { apply, maxBatches, cookie, apiBase, pauseMs };
}

function readDevVarsCookie() {
  const p = path.join(API_ROOT, ".dev.vars");
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, "utf8");
  for (const line of text.split("\n")) {
    const m = /^\s*AUTH_DEV_COOKIE\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[1].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    return v || null;
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function cookieHeader(raw) {
  const t = raw.trim();
  if (t.toLowerCase().startsWith("cookie:")) return t.slice(7).trim();
  return t;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const api = (opts.apiBase ?? "https://isa-web.theperry.group").replace(/\/+$/, "");
  const cookieRaw = opts.cookie ?? readDevVarsCookie();

  if (!opts.apply) {
    console.log(`API=${api}`);
    console.log(
      `cookie=${cookieRaw ? "(set)" : "(missing — use AUTH_DEV_COOKIE in .dev.vars or --cookie=)"}`,
    );
    console.log("Pass --apply to run the inference loop.");
    return;
  }

  if (!cookieRaw) {
    throw new Error(
      "Missing cookie: set AUTH_DEV_COOKIE in apps/api/.dev.vars or pass --cookie=",
    );
  }

  const url = `${api}/api/manager/infer-appointments`;
  let batches = 0;
  let totalProcessed = 0;
  const hdr = cookieHeader(cookieRaw);

  while (batches < opts.maxBatches) {
    batches += 1;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Cookie: hdr,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`infer-appointments: invalid JSON ${res.status}: ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      throw new Error(`infer-appointments HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const processed = Number(json.processed ?? 0);
    totalProcessed += processed;
    console.log(
      `batch ${batches}: processed=${processed} showed=${json.showed ?? 0} noShow=${json.noShow ?? 0}`,
    );
    if (processed === 0) break;
    await sleep(opts.pauseMs);
  }

  console.log(`Done after ${batches} batches; total processed=${totalProcessed}`);
}

await main();
