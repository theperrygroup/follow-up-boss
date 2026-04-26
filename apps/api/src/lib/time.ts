export function nowIso(): string {
  return new Date().toISOString();
}

export function isoFromMsAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

export function isoPlusMinutes(minutes: number, base: Date = new Date()): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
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
