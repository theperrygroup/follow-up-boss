/**
 * @file packages/shared/src/index.ts
 * @purpose Barrel re-exports for `@fub-isa/shared` so apps import one entry without deep paths.
 * @connections apps/api, apps/web, package.json exports map
 * @owner ISA Dashboard / Shared types
 * @last-reviewed 2026-05-15
 */

export * from "./tags.js";
export * from "./types.js";
export * from "./dashboard-config.js";
export * from "./normalization.js";
export * from "./kpi-manager-tooltips.js";
export * from "./kpi-pattern-alerts.js";
export * from "./kpi-definitions-export.js";
export * from "./heatmap-metrics.js";
export * from "./pace-metric.js";
export * from "./performance-chart-math.js";
export * from "./recording-url.js";
export * from "./call-audit-score.js";
export * from "./call-audit-recency.js";
export * from "./janus.js";
