/**
 * @file apps/api/scripts/lib/wrangler-d1.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** `apps/api` root (parent of `scripts/`). */
export const API_ROOT = path.resolve(__dirname, "..", "..");

/**
 * Run `wrangler d1 execute fub-isa --command …` and parse JSON stdout.
 * @param {string} sql
 * @param {{ remote?: boolean }} opts
 */
export function d1ExecuteJson(sql, opts = {}) {
  const remote = opts.remote !== false;
  const args = ["wrangler", "d1", "execute", "fub-isa", "--json"];
  if (remote) args.push("--remote");
  args.push("--command", sql);
  let stdout;
  try {
    stdout = execFileSync("npx", args, {
      cwd: API_ROOT,
      encoding: "utf8",
      maxBuffer: 100 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`wrangler d1 execute failed: ${msg}`);
  }
  return parseWranglerJsonStdout(stdout);
}

/**
 * Wrangler 3.x mixes its deprecation banner into stdout. The actual `--json`
 * payload is the LAST balanced top-level `[...]` document in the buffer.
 * Walk from the end, count `]` vs `[` ignoring strings, and slice once both
 * counters meet at zero.
 * @param {string} raw
 */
export function parseWranglerJsonStdout(raw) {
  const text = raw.replace(/\r\n/g, "\n");
  const end = text.lastIndexOf("]");
  if (end === -1) {
    throw new Error(`unexpected wrangler stdout (no closing bracket): ${text.slice(0, 400)}`);
  }
  let depth = 0;
  let inString = false;
  let escape = false;
  let start = -1;
  for (let i = end; i >= 0; i--) {
    const ch = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "]") depth++;
    else if (ch === "[") {
      depth--;
      if (depth === 0) {
        start = i;
        break;
      }
    }
  }
  if (start === -1) {
    throw new Error(`unexpected wrangler stdout (no balanced JSON array): ${text.slice(0, 400)}`);
  }
  return JSON.parse(text.slice(start, end + 1));
}

/** @param {unknown} parsed */
export function firstResultRows(parsed) {
  const chunk = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!chunk || typeof chunk !== "object") return [];
  const r = chunk.results;
  return Array.isArray(r) ? r : [];
}
