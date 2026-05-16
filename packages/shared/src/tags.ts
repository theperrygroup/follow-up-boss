/**
 * @file packages/shared/src/tags.ts
 * @purpose Canonical ISA tag strings, aliases for FUB queries, and normalization helpers for tag_state_json.
 * @connections apps/api webhooks and reconcile, apps/web KPIs, packages/shared/types.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

/**
 * Canonical Follow Up Boss ISA tag strings. Hyphenated workflow / completion
 * tags use ALL CAPS after the `ISA-` prefix; live transfer outcome tags use
 * underscores (FUB convention).
 */
export const ISA_TAGS = [
  "ISA_TRANSFER_SUCCESSFUL",
  "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  "ISA_TRANSFER_UNSUCCESSFUL",
  "ISA-HANDOFF",
  "ISA-WORKING",
  "ISA-RECYCLE",
  "ISA-VIEWED",
] as const;

/**
 * Workflow / completion tags only for the hourly heatmap "All tag touches"
 * metric — excludes `ISA_TRANSFER_*` outcomes (those map to "Successful transfers"
 * mode or other KPI tiles).
 */
export const ISA_HEATMAP_TOUCH_TAGS = [
  "ISA-VIEWED",
  "ISA-WORKING",
  "ISA-RECYCLE",
  "ISA-HANDOFF",
] as const;

export type IsaTag = (typeof ISA_TAGS)[number];

/** Canonical set for O(1) exact-match checks. */
export const ISA_TAG_SET: ReadonlySet<string> = new Set(ISA_TAGS);

const CANONICAL_BY_NORMALIZED: Map<string, IsaTag> = new Map();

function registerCanonical(t: IsaTag) {
  CANONICAL_BY_NORMALIZED.set(t.toLowerCase().replaceAll("_", "-"), t);
}

for (const t of ISA_TAGS) {
  registerCanonical(t);
  CANONICAL_BY_NORMALIZED.set(t, t);
}
CANONICAL_BY_NORMALIZED.set("transferred to agent", "ISA-HANDOFF");

/**
 * All query strings to pass to FUB `GET /people?tags=…` for one logical tag
 * while orgs may still use legacy label text in FUB. Union results and
 * de-dupe by person id when reconciling; writes use {@link normalizeIsaTag}.
 */
export const TAG_QUERY_ALIASES: { readonly [K in IsaTag]: readonly string[] } = {
  ISA_TRANSFER_SUCCESSFUL: [
    "ISA_TRANSFER_SUCCESSFUL",
  ],
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: [
    "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  ],
  ISA_TRANSFER_UNSUCCESSFUL: ["ISA_TRANSFER_UNSUCCESSFUL"],
  "ISA-HANDOFF": ["ISA-HANDOFF", "TRANSFERRED TO AGENT"],
  "ISA-WORKING": ["ISA-WORKING", "ISA-Working"],
  "ISA-RECYCLE": ["ISA-RECYCLE", "ISA-Recycle"],
  "ISA-VIEWED": ["ISA-VIEWED", "ISA-Viewed"],
};

/**
 * Stable snake_case keys for APIs and external tools (not the FUB tag string).
 */
export const TAG_API_SLUGS: { readonly [K in IsaTag]: string } = {
  ISA_TRANSFER_SUCCESSFUL: "isa_transfer_successful",
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE:
    "isa_attempted_transfer_realtor_unavailable",
  ISA_TRANSFER_UNSUCCESSFUL: "isa_transfer_unsuccessful",
  "ISA-HANDOFF": "isa_handoff",
  "ISA-WORKING": "isa_working",
  "ISA-RECYCLE": "isa_recycle",
  "ISA-VIEWED": "isa_viewed",
};

/**
 * Return canonical IsaTag, or null if the string is not a known ISA tag
 * (including all legacy/alias forms). Trims; uses casefold for lookup.
 */
export function normalizeIsaTag(value: string): IsaTag | null {
  const raw = value.trim();
  if (raw.length === 0) return null;
  if (ISA_TAG_SET.has(raw)) return raw as IsaTag;
  const lower = raw.toLowerCase();
  if (lower === "transferred to agent") return "ISA-HANDOFF";
  const dashNorm = lower.replaceAll("_", "-");
  return CANONICAL_BY_NORMALIZED.get(dashNorm) ?? CANONICAL_BY_NORMALIZED.get(lower) ?? null;
}

export function isIsaTag(value: string): value is IsaTag {
  return normalizeIsaTag(value) !== null;
}

/** Canonical tag string for a known ISA label (e.g. after normalize). */
export function toCanonicalIsaTag(value: string): IsaTag {
  const n = normalizeIsaTag(value);
  if (n === null) {
    throw new TypeError(`Not an ISA tag: ${JSON.stringify(value)}`);
  }
  return n;
}

/**
 * Returns normalized tags, preserving order, one entry per first-seen
 * logical ISA tag. Non-ISA tags pass through unchanged in order.
 */
export function normalizeTagListForStorage(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const isa = normalizeIsaTag(t);
    if (isa !== null) {
      if (seen.has(isa)) continue;
      seen.add(isa);
      out.push(isa);
    } else {
      if (seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export const TAG_LABELS: Record<IsaTag, string> = {
  ISA_TRANSFER_SUCCESSFUL: "Transfer Successful",
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: "Attempted (Realtor Unavailable)",
  ISA_TRANSFER_UNSUCCESSFUL: "Transfer Unsuccessful",
  "ISA-HANDOFF": "Handoff (no live transfer)",
  "ISA-WORKING": "Working",
  "ISA-RECYCLE": "Recycled",
  "ISA-VIEWED": "Viewed",
};

export const TAG_COLORS: Record<IsaTag, string> = {
  ISA_TRANSFER_SUCCESSFUL: "#10b981",
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: "#f59e0b",
  ISA_TRANSFER_UNSUCCESSFUL: "#ef4444",
  "ISA-HANDOFF": "#64748b",
  "ISA-WORKING": "#3b82f6",
  "ISA-RECYCLE": "#8b5cf6",
  "ISA-VIEWED": "#94a3b8",
};
