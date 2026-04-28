import { buildKpiDefinitionsHtml } from "@fub-isa/shared";

/**
 * Downloads a one-page HTML manager reference (print to PDF from the browser).
 * PDF generation is intentionally omitted — print dialog is the portable fallback.
 */
export function downloadKpiDefinitionsFile(rangeLabel: string): void {
  const html = buildKpiDefinitionsHtml({
    rangeLabel,
    generatedAt: new Date(),
  });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "isa-kpi-definitions.html";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
