/**
 * @file apps/api/src/lib/communication-window.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { bucketKey } from "./buckets.js";

export type CommunicationPeriod = "day" | "week";

/**
 * First instant (UTC ISO) whose `bucketKey(..., "day", appTz)` equals the given
 * calendar components, found by coarse minute scan (DST-safe bracket).
 */
export function findLocalDayStartIso(
  year: number,
  month: number,
  day: number,
  appTz: string,
): string {
  const target = `${year.toString().padStart(4, "0")}-${month
    .toString()
    .padStart(2, "0")}-${day.toString().padStart(2, "0")}T00:00:00`;
  const seed = Date.UTC(year, month - 1, day);
  for (let delta = -48 * 3600000; delta <= 48 * 3600000; delta += 60000) {
    const t = seed + delta;
    const iso = new Date(t).toISOString();
    if (bucketKey(iso, "day", appTz) === target) return iso;
  }
  throw new TypeError(
    `findLocalDayStartIso: could not resolve local midnight for ${target} in ${appTz}`,
  );
}

function parseYmdFromDayKey(dayKey: string): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(dayKey);
  if (!m) throw new TypeError(`parseYmdFromDayKey: bad key ${dayKey}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function addWallDays(y: number, mo: number, d: number, deltaDays: number): { y: number; m: number; d: number } {
  const x = new Date(Date.UTC(y, mo - 1, d + deltaDays));
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() };
}

/**
 * Inclusive-exclusive window `[fromIso, toIsoExclusive)` for communication counts,
 * anchored on the calendar day of `toIso` in `appTz`.
 * - `day`: one local calendar day.
 * - `week`: seven consecutive local calendar days ending on that anchor day.
 */
export function communicationWindowBounds(
  toIso: string,
  period: CommunicationPeriod,
  appTz: string,
): { fromIso: string; toIsoExclusive: string; anchorDayKey: string } {
  const anchorDayKey = bucketKey(toIso, "day", appTz);
  const endParts = parseYmdFromDayKey(anchorDayKey);
  const daySpan = period === "day" ? 1 : 7;
  const startParts = addWallDays(endParts.y, endParts.m, endParts.d, -(daySpan - 1));

  const fromIso = findLocalDayStartIso(startParts.y, startParts.m, startParts.d, appTz);
  const nextAfterEnd = addWallDays(endParts.y, endParts.m, endParts.d, 1);
  const toIsoExclusive = findLocalDayStartIso(nextAfterEnd.y, nextAfterEnd.m, nextAfterEnd.d, appTz);

  return { fromIso, toIsoExclusive, anchorDayKey };
}
