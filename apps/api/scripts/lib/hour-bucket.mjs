/**
 * @file apps/api/scripts/lib/hour-bucket.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Hour bucket key matching `bucketKey(iso, "hour", appTz)` in `src/lib/buckets.ts`
 * (en-CA + h23 + IANA tz). Used by D1 backfill scripts (no TS runtime).
 */

const formatterCache = new Map();

function getFormatter(appTz) {
  let f = formatterCache.get(appTz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: appTz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
    });
    formatterCache.set(appTz, f);
  }
  return f;
}

export function bucketHourKey(iso, appTz) {
  const d = new Date(iso);
  const f = getFormatter(appTz);
  const parts = {};
  for (const p of f.formatToParts(d)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const y = parts.year;
  const m = parts.month;
  const day = parts.day;
  if (!y || !m || !day) {
    throw new TypeError(`bucketHourKey: missing date parts for ${iso} tz=${appTz}`);
  }
  const h = parts.hour ?? "00";
  return `${y}-${m}-${day}T${h === "24" ? "00" : h}:00:00`;
}
