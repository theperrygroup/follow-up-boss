/**
 * @file apps/api/src/lib/tag-diff.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import {
  isIsaTag,
  type IsaTag,
  normalizeIsaTag,
  normalizeTagListForStorage,
} from "@fub-isa/shared/tags";

/**
 * Returns the ISA tags present in `current` that were NOT in `previous`,
 * using canonical tag identity (legacy spellings in either list match).
 * Order of `current` is preserved. Duplicates within `current` are de-duped.
 *
 * Pure / side-effect free so it can be unit tested without any FUB or D1 mocks.
 */
export function diffNewIsaTags(
  current: readonly string[],
  previous: readonly string[],
): IsaTag[] {
  const prev = new Set<IsaTag>();
  for (const t of previous) {
    const n = normalizeIsaTag(t);
    if (n) prev.add(n);
  }
  const out: IsaTag[] = [];
  const seen = new Set<IsaTag>();
  for (const raw of current) {
    const n = normalizeIsaTag(raw);
    if (n == null) continue;
    if (prev.has(n)) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}
