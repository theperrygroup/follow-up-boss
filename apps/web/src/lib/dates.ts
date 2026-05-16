/**
 * @file apps/web/src/lib/dates.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

export function startOfTodayLocal(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfTodayLocal(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export function localToInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Convert an HTML `datetime-local` value (`YYYY-MM-DDTHH:mm`, optional `:ss`)
 * to an ISO-8601 UTC instant. Uses the **local** calendar/wall clock (browser
 * timezone), not `Date.parse` / ISO-without-offset rules, which differ by engine
 * and process TZ (e.g. CI `TZ=UTC`).
 */
export function inputValueToIso(v: string): string {
  const trimmed = v.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!m) {
    throw new RangeError("Invalid datetime-local value");
  }
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] != null ? Number(m[6]) : 0;
  const d = new Date(year, monthIndex, day, hour, minute, second, 0);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError("Invalid datetime-local value");
  }
  return d.toISOString();
}

export function formatBucket(iso: string, granularity: "hour" | "day"): string {
  const d = new Date(iso);
  if (granularity === "hour") {
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
    });
  }
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
