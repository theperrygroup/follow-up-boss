/**
 * @file apps/api/src/lib/time.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function isoFromMsAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

export function isoPlusMinutes(minutes: number, base: Date = new Date()): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}

export function nextCheckDelayMinutes(ageMinutes: number): 1 | 5 | 10 {
  if (ageMinutes < 10) return 1;
  if (ageMinutes < 30) return 5;
  return 10;
}

export function isoFloor(value: string, granularity: "hour" | "day"): string {
  const d = new Date(value);
  if (granularity === "hour") {
    d.setUTCMinutes(0, 0, 0);
  } else {
    d.setUTCHours(0, 0, 0, 0);
  }
  return d.toISOString();
}

export function clampRange(
  fromIso: string | undefined,
  toIso: string | undefined,
  defaultDays = 1,
): { from: string; to: string } {
  const to = toIso ? new Date(toIso) : new Date();
  const from = fromIso
    ? new Date(fromIso)
    : new Date(to.getTime() - defaultDays * 24 * 60 * 60 * 1000);
  if (from > to) {
    throw new Error("`from` must be earlier than `to`");
  }
  return { from: from.toISOString(), to: to.toISOString() };
}
