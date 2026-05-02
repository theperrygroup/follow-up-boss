/**
 * Pace chart per-ISA smoothed line styling when the chart-wide grouped trend
 * is declining (DV-005): keep ISA identity color from `colorForIsa`; encode
 * decline with dash + opacity — not red/green strokes.
 */
export function paceSmoothedStrokeDash(
  chartDeclining: boolean,
  emphasizeTrend: boolean,
): string | undefined {
  if (emphasizeTrend || !chartDeclining) return undefined;
  return "4 3";
}

export function paceSmoothedStrokeOpacity(
  chartDeclining: boolean,
  emphasizeTrend: boolean,
): number {
  if (emphasizeTrend) return 0.35;
  return chartDeclining ? 0.68 : 0.95;
}
