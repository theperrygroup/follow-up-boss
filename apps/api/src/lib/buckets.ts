/**
 * @file apps/api/src/lib/buckets.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

export type Granularity = "hour" | "day";

/**
 * Default IANA tz used when `env.APP_TZ` is empty / undefined. Matches the
 * value shipped in `apps/api/wrangler.toml [vars]` so dev/preview falls back
 * to the same calendar bucketing as production. Audit AUD-2026-05-04: every
 * APP_TZ consumer now imports this constant so a missing binding cannot
 * produce a `UTC`-vs-`America/Denver` mismatch between manager and ISA paths.
 */
export const DEFAULT_APP_TZ = "America/Denver";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(
  appTz: string,
  granularity: Granularity,
): Intl.DateTimeFormat {
  const key = `${appTz}|${granularity}`;
  let f = formatterCache.get(key);
  if (f) return f;
  if (granularity === "hour") {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: appTz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
    });
  } else {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: appTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  formatterCache.set(key, f);
  return f;
}

/**
 * Returns a stable, lexicographically-sortable bucket key in the
 * supplied IANA time zone. Day buckets are DST-correct, since the
 * runtime's tz database resolves the local wall-clock components.
 *
 * Examples (APP_TZ = "America/Denver"):
 *   bucketKey("2025-11-02T07:30:00Z", "day")  -> "2025-11-02T00:00:00"
 *   bucketKey("2025-11-02T08:30:00Z", "day")  -> "2025-11-02T00:00:00"
 *   bucketKey("2025-11-02T07:30:00Z", "hour") -> "2025-11-02T01:00:00"
 */
export function bucketKey(
  iso: string,
  granularity: Granularity,
  appTz: string,
): string {
  const d = new Date(iso);
  const f = getFormatter(appTz, granularity);
  const parts: Record<string, string> = {};
  for (const p of f.formatToParts(d)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const y = parts.year;
  const m = parts.month;
  const day = parts.day;
  if (!y || !m || !day) {
    throw new TypeError(
      `bucketKey: missing year/month/day from Intl parts (iso=${iso}, granularity=${granularity}, appTz=${appTz}): ${JSON.stringify(parts)}`,
    );
  }
  if (granularity === "hour") {
    const h = parts.hour ?? "00";
    return `${y}-${m}-${day}T${h === "24" ? "00" : h}:00:00`;
  }
  return `${y}-${m}-${day}T00:00:00`;
}

/**
 * Unique sorted {@link bucketKey} values for `[fromIso, toIso)` in `appTz`.
 * Minute sampling ensures every local calendar bucket intersecting the UTC
 * window is present so charts do not drop counts that `/stats/summary` keeps.
 */
export function enumerateBuckets(
  fromIso: string,
  toIso: string,
  granularity: Granularity,
  appTz: string,
): string[] {
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
    return [];
  }
  const STEP_MS = 60 * 1000;
  const seen = new Set<string>();
  for (let t = fromMs; t < toMs; t += STEP_MS) {
    seen.add(bucketKey(new Date(t).toISOString(), granularity, appTz));
  }
  seen.add(
    bucketKey(new Date(Math.max(fromMs, toMs - 1)).toISOString(), granularity, appTz),
  );
  return [...seen].sort();
}
