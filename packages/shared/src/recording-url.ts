/**
 * Follow Up Boss may return a non-URL privacy placeholder in `recordingUrl`
 * instead of omitting the field; using that string as an HTML `href` resolves
 * it relative to the dashboard origin (broken links).
 */
export function isUsableRecordingUrl(raw: string | null | undefined): boolean {
  if (raw == null) return false;
  const s = raw.trim();
  if (s.length < 12) return false;
  if (!/^https?:\/\//i.test(s)) return false;
  if (/hidden\s+for\s+privacy/i.test(s)) return false;
  return true;
}
