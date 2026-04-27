import type { Env } from "../env.js";
import {
  DEFAULT_DASHBOARD_SETTINGS,
  type DashboardSettings,
  type DashboardThresholds,
  type RollingAverageWindows,
} from "@fub-isa/shared/dashboard-config";

/**
 * Resolve the active dashboard settings: read every row from the `settings`
 * D1 table, JSON-parse it, and merge over the static defaults.
 *
 * - Missing rows fall back to the default for that key.
 * - Malformed JSON for a row falls back silently to the default and warns to
 *   `console.warn` so a bad write does not 500 the entire dashboard.
 * - Unknown row keys are ignored (they may have been removed in a code update
 *   but kept for data archaeology).
 *
 * Both the `/api/settings` GET handler and every chart route (pace,
 * leaderboard, funnel, heatmap, validation) call this helper so they see a
 * consistent snapshot.
 */
export async function loadSettings(env: Env): Promise<DashboardSettings> {
  const result = await env.DB.prepare(
    `SELECT key, value_json FROM settings`,
  ).all<{ key: string; value_json: string }>();

  const settings: DashboardSettings = {
    thresholds: { ...DEFAULT_DASHBOARD_SETTINGS.thresholds },
    rollingAverageWindows: { ...DEFAULT_DASHBOARD_SETTINGS.rollingAverageWindows },
    minCallDurationSeconds: DEFAULT_DASHBOARD_SETTINGS.minCallDurationSeconds,
    qaApprovedRequiredForFunnel:
      DEFAULT_DASHBOARD_SETTINGS.qaApprovedRequiredForFunnel,
  };

  for (const row of result.results ?? []) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.value_json);
    } catch {
      console.warn(`settings: failed to parse value_json for key=${row.key}`);
      continue;
    }
    applySettingRow(settings, row.key, parsed);
  }

  return settings;
}

function applySettingRow(
  settings: DashboardSettings,
  key: string,
  parsed: unknown,
): void {
  switch (key) {
    case "thresholds":
      if (parsed && typeof parsed === "object") {
        settings.thresholds = {
          ...settings.thresholds,
          ...(parsed as Partial<DashboardThresholds>),
        };
      }
      return;
    case "rollingAverageWindows":
      if (parsed && typeof parsed === "object") {
        settings.rollingAverageWindows = {
          ...settings.rollingAverageWindows,
          ...(parsed as Partial<RollingAverageWindows>),
        };
      }
      return;
    case "minCallDurationSeconds":
      if (typeof parsed === "number" && Number.isFinite(parsed)) {
        settings.minCallDurationSeconds = parsed;
      }
      return;
    case "qaApprovedRequiredForFunnel":
      if (typeof parsed === "boolean") {
        settings.qaApprovedRequiredForFunnel = parsed;
      } else if (typeof parsed === "number") {
        settings.qaApprovedRequiredForFunnel = parsed !== 0;
      }
      return;
    default:
      return;
  }
}
