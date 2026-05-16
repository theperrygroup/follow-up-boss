/**
 * @file packages/shared/src/kpi-definitions-export.ts
 * @purpose Build a self-contained HTML document of KPI definitions for manager print/download.
 * @connections apps/web export flow, kpi-manager-tooltips.ts
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

import { KPI_TOOLTIP_DEFINITIONS, KPI_TOOLTIP_GROUPS } from "./kpi-manager-tooltips.js";

export interface KpiDefinitionsExportOptions {
  /** ISO range label for the document header, e.g. dashboard range. */
  rangeLabel?: string;
  generatedAt?: Date;
}

/**
 * Single-page HTML reference for managers (download or print).
 * Styling is self-contained for blob URL download / window.open + print.
 */
export function buildKpiDefinitionsHtml(opts: KpiDefinitionsExportOptions = {}): string {
  const generatedAt = opts.generatedAt ?? new Date();
  const rangeLine = opts.rangeLabel
    ? `<p class="meta">Range: ${escapeHtml(opts.rangeLabel)}</p>`
    : "";

  const sections = KPI_TOOLTIP_DEFINITIONS.map((def) => {
    const group = KPI_TOOLTIP_GROUPS[def.groupId];
    const refs =
      def.patternReferences && def.patternReferences.length > 0
        ? `<p class="refs"><strong>Pattern refs:</strong> ${def.patternReferences.map(escapeHtml).join(" ")}</p>`
        : "";
    return `
    <section class="card">
      <div class="card-head" style="border-left-color: ${escapeHtml(group.headerColor)}">
        <span class="group">${escapeHtml(group.label)}</span>
        <h2>${escapeHtml(def.displayLabel)}</h2>
        <p class="rawtag">${escapeHtml(def.rawTag)}</p>
      </div>
      <p><strong>Meaning:</strong> ${escapeHtml(def.managementMeaning)}</p>
      <p><strong>Management insight:</strong> ${escapeHtml(def.managementInsight)}</p>
      <p><strong>Audit / reporting:</strong> ${escapeHtml(def.auditNote)}</p>
      ${refs}
    </section>`;
  }).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>ISA KPI definitions — manager reference</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 24px; color: #111; line-height: 1.45; font-size: 13px; }
    h1 { font-size: 1.25rem; margin-bottom: 0.25rem; }
    .meta { color: #555; margin: 0 0 1rem 0; font-size: 12px; }
    .card { margin-bottom: 1.25rem; padding-bottom: 1rem; border-bottom: 1px solid #e5e7eb; }
    .card:last-child { border-bottom: none; }
    .card-head { border-left: 4px solid #64748b; padding-left: 12px; margin-bottom: 8px; }
    .group { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
    h2 { font-size: 1rem; margin: 4px 0 2px 0; }
    .rawtag { font-family: ui-monospace, monospace; font-size: 12px; color: #374151; margin: 0 0 8px 0; }
    .refs { font-size: 12px; color: #4b5563; }
    @media print { body { margin: 12mm; } .card { break-inside: avoid; } }
  </style>
</head>
<body>
  <h1>ISA KPI definitions — manager reference</h1>
  <p class="meta">Generated ${escapeHtml(generatedAt.toLocaleString())}</p>
  ${rangeLine}
  ${sections}
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
