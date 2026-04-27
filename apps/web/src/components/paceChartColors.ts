// Shared with TransferPaceChart and Leaderboard — lives in a separate module
// so lazy-loading the chart does not pull Recharts into the main chunk.
const PALETTE = [
  "#10b981",
  "#3b82f6",
  "#a855f7",
  "#f97316",
  "#ef4444",
  "#eab308",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
] as const;

/**
 * Deterministic per-ISA stroke color: leaderboard sparkline and main pace
 * chart must agree.
 */
export function colorForIsa(isaUserId: number): string {
  const idx = Math.abs(isaUserId) % PALETTE.length;
  return PALETTE[idx]!;
}
