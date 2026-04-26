import { isIsaTag, type IsaTag } from "@fub-isa/shared/tags";

/**
 * Returns the ISA tags present in `current` that were NOT in `previous`.
 * Order of `current` is preserved. Duplicates within `current` are de-duped.
 *
 * Pure / side-effect free so it can be unit tested without any FUB or D1 mocks.
 */
export function diffNewIsaTags(
  current: readonly string[],
  previous: readonly string[],
): IsaTag[] {
  const previousSet = new Set(previous);
  const seen = new Set<IsaTag>();
  const out: IsaTag[] = [];
  for (const t of current) {
    if (!isIsaTag(t)) continue;
    if (previousSet.has(t)) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}
