export const ISA_TAGS = [
  "ISA_TRANSFER_SUCCESSFUL",
  "ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE",
  "ISA_TRANSFER_UNSUCCESSFUL",
  "ISA-Working",
  "ISA-Recycle",
  "ISA-Viewed",
] as const;

export type IsaTag = (typeof ISA_TAGS)[number];

export const ISA_TAG_SET: ReadonlySet<string> = new Set(ISA_TAGS);

export function isIsaTag(value: string): value is IsaTag {
  return ISA_TAG_SET.has(value);
}

export const TAG_LABELS: Record<IsaTag, string> = {
  ISA_TRANSFER_SUCCESSFUL: "Transfer Successful",
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: "Attempted (Realtor Unavailable)",
  ISA_TRANSFER_UNSUCCESSFUL: "Transfer Unsuccessful",
  "ISA-Working": "Working",
  "ISA-Recycle": "Recycled",
  "ISA-Viewed": "Viewed",
};

export const TAG_COLORS: Record<IsaTag, string> = {
  ISA_TRANSFER_SUCCESSFUL: "#10b981",
  ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE: "#f59e0b",
  ISA_TRANSFER_UNSUCCESSFUL: "#ef4444",
  "ISA-Working": "#3b82f6",
  "ISA-Recycle": "#8b5cf6",
  "ISA-Viewed": "#94a3b8",
};
