/**
 * @file apps/api/src/lib/isa-attribution.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { IsaTag } from "@fub-isa/shared/tags";

/**
 * Resolves which FUB user id should receive ISA workflow credit when persisting
 * tag rows from `peopleTagsCreated`.
 *
 * For tags that appear in `addedIsaTags`, prefer `previousAssignedUserId` (the
 * lead assignee stored before this webhook overwrote `leads.last_seen_assigned_user_id`)
 * so a same-payload reassignment to the receiving agent does not steal credit from the ISA.
 *
 * For snapshot-only log rows (tag not newly added), use current `assignedUserId`.
 */
export function creditIsaUserIdForTag(
  tag: IsaTag,
  addedIsaTags: readonly IsaTag[],
  previousAssignedUserId: number | null,
  assignedUserId: number | null,
): number | null {
  if (addedIsaTags.includes(tag)) {
    return previousAssignedUserId ?? assignedUserId;
  }
  return assignedUserId;
}
