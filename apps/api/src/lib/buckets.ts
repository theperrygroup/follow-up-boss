export type Granularity = "hour" | "day";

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
 * Returns the dense list of bucket keys between `fromIso` (inclusive) and
 * `toIso` (exclusive). Day granularity steps by one calendar day and hour
 * granularity steps by one calendar hour, both in the supplied tz; the
 * result is a strictly-increasing array of bucket keys produced by the
 * same {@link bucketKey} function so a zero-observation bucket renders as
 * a gap in the chart instead of being silently dropped.
 *
 * Implementation notes:
 *  - We use `bucketKey` itself to detect when we have crossed into a new
 *    bucket, so we never reproduce the DST math here. Each iteration steps
 *    by `granularity === "hour" ? 30min : 6h` (always strictly less than
 *    one bucket), then re-keys; the dedupe-on-change loop emits one entry
 *    per bucket boundary even across DST transitions.
 *  - The result is bounded by `(toIso - fromIso) / step` iterations, so
 *    a 90-day day-bucket range produces ≤ 360 iterations + 90 keys.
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
  const stepMs = granularity === "hour" ? 30 * 60_000 : 6 * 60 * 60_000;
  const out: string[] = [];
  let cursor = fromMs;
  let lastKey: string | null = null;
  while (cursor < toMs) {
    const key = bucketKey(new Date(cursor).toISOString(), granularity, appTz);
    if (key !== lastKey) {
      out.push(key);
      lastKey = key;
    }
    cursor += stepMs;
  }
  return out;
}
