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
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`wrangler d1 execute failed: ${msg}`);
  }
  const trimmed = stdout.trim();
  const start = trimmed.lastIndexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`unexpected wrangler stdout (no JSON array): ${trimmed.slice(0, 400)}`);
  }
  return JSON.parse(trimmed.slice(start, end + 1));
}

/** @param {unknown} parsed */
export function firstResultRows(parsed) {
  const chunk = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!chunk || typeof chunk !== "object") return [];
  const r = chunk.results;
  return Array.isArray(r) ? r : [];
}
