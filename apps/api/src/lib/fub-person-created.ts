/**
 * Parse Follow Up Boss person creation time from API-shaped objects.
 * The REST payload typically exposes `created` (ISO-8601); some shapes use `createdAt`.
 */
export function fubPersonCreatedUnix(person: {
  created?: string | null;
  createdAt?: string | null;
}): number | null {
  for (const key of ["created", "createdAt"] as const) {
    const raw = person[key];
    if (typeof raw !== "string" || !raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    return Math.floor(ms / 1000);
  }
  return null;
}
