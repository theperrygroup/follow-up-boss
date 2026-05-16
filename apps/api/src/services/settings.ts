/**
 * @file apps/api/src/services/settings.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import {
  DEFAULT_DASHBOARD_SETTINGS,
  type CommunicationTargets,
  type DashboardSettings,
  type DashboardThresholds,
  type FunnelEntryDedupRule,
  type ManagerTargets,
  type RollingAverageWindows,
} from "@fub-isa/shared/dashboard-config";

// Reused by sanitize* when a loaded row is structurally invalid
const DEFAULT_THRESHOLDS: DashboardThresholds = {
  ...DEFAULT_DASHBOARD_SETTINGS.thresholds,
};
const DEFAULT_ROLLING: RollingAverageWindows = {
  ...DEFAULT_DASHBOARD_SETTINGS.rollingAverageWindows,
};
const DEFAULT_COMM_TARGETS: CommunicationTargets = {
  ...DEFAULT_DASHBOARD_SETTINGS.communicationTargets,
};
const DEFAULT_MANAGER_TARGETS: ManagerTargets = {
  ...DEFAULT_DASHBOARD_SETTINGS.managerTargets,
};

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
    funnelEntryDedupRule: DEFAULT_DASHBOARD_SETTINGS.funnelEntryDedupRule,
    funnelHandoffAssignmentWindowMinutes:
      DEFAULT_DASHBOARD_SETTINGS.funnelHandoffAssignmentWindowMinutes,
    funnelHandoffRetentionMinutesForAccepted:
      DEFAULT_DASHBOARD_SETTINGS.funnelHandoffRetentionMinutesForAccepted,
    handoffWorkbackActivityWindowDays:
      DEFAULT_DASHBOARD_SETTINGS.handoffWorkbackActivityWindowDays,
    communicationTargets: { ...DEFAULT_COMM_TARGETS },
    managerTargets: { ...DEFAULT_MANAGER_TARGETS },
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
        const merged: DashboardThresholds = {
          ...settings.thresholds,
          ...(parsed as Partial<DashboardThresholds>),
        };
        const sanitized = sanitizeThresholds(merged, key);
        settings.thresholds = sanitized;
      }
      return;
    case "rollingAverageWindows":
      if (parsed && typeof parsed === "object") {
        const merged: RollingAverageWindows = {
          ...settings.rollingAverageWindows,
          ...(parsed as Partial<RollingAverageWindows>),
        };
        const sanitized = sanitizeRollingWindows(merged, key);
        settings.rollingAverageWindows = sanitized;
      }
      return;
    case "minCallDurationSeconds":
      {
        const value = coerceFiniteNumber(parsed);
        if (value !== null) {
          settings.minCallDurationSeconds = value;
        }
      }
      return;
    case "qaApprovedRequiredForFunnel":
      {
        const value = coerceBoolean(parsed);
        if (value !== null) {
          settings.qaApprovedRequiredForFunnel = value;
        }
      }
      return;
    case "funnelEntryDedupRule":
      {
        const value = coerceFunnelEntryDedupRule(parsed);
        if (value !== null) {
          settings.funnelEntryDedupRule = value;
        }
      }
      return;
    case "funnelHandoffAssignmentWindowMinutes":
      {
        const value = coerceFiniteNumber(parsed);
        if (value !== null && value >= 0 && value <= 24 * 60 * 30) {
          settings.funnelHandoffAssignmentWindowMinutes = Math.floor(value);
        }
      }
      return;
    case "funnelHandoffRetentionMinutesForAccepted":
      {
        const value = coerceFiniteNumber(parsed);
        if (value !== null && value >= 0 && value <= 24 * 60 * 30) {
          settings.funnelHandoffRetentionMinutesForAccepted = Math.floor(value);
        }
      }
      return;
    case "handoffWorkbackActivityWindowDays":
      {
        const value = coerceFiniteNumber(parsed);
        if (value !== null && value >= 1 && value <= 90) {
          settings.handoffWorkbackActivityWindowDays = Math.floor(value);
        }
      }
      return;
    case "communicationTargets":
      if (parsed && typeof parsed === "object") {
        const sanitized = sanitizeCommunicationTargets(
          { ...settings.communicationTargets, ...(parsed as Partial<CommunicationTargets>) },
          key,
        );
        settings.communicationTargets = sanitized;
      }
      return;
    case "managerTargets":
      if (parsed && typeof parsed === "object") {
        const sanitized = sanitizeManagerTargets(
          { ...settings.managerTargets, ...(parsed as Partial<ManagerTargets>) },
          key,
        );
        settings.managerTargets = sanitized;
      }
      return;
    default:
      return;
  }
}

const VALID_DEDUP_RULES: FunnelEntryDedupRule[] = [
  "live_wins",
  "handoff_wins",
  "count_both",
];

function coerceFunnelEntryDedupRule(raw: unknown): FunnelEntryDedupRule | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  return (VALID_DEDUP_RULES as string[]).includes(v)
    ? (v as FunnelEntryDedupRule)
    : null;
}

function coerceFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    return null;
  }
  return n;
}

function coerceBoolean(raw: unknown): boolean | null {
  if (typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw !== 0;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  return null;
}

const THRESHOLD_FIELD_KEYS: Array<keyof DashboardThresholds> = [
  "minDailyTransfers",
  "targetDailyTransfers",
  "stretchDailyTransfers",
  "exceptionalDailyTransfers",
];

/** Drop invalid D1 / manual rows so a bad value cannot poison charts. */
function sanitizeThresholds(
  raw: DashboardThresholds,
  rowKey: string,
): DashboardThresholds {
  const out: DashboardThresholds = { ...DEFAULT_THRESHOLDS };
  for (const f of THRESHOLD_FIELD_KEYS) {
    const v = raw[f];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1000) {
      console.warn(
        `settings: ignoring invalid ${rowKey} field ${String(f)}=${String(v)}`,
      );
      continue;
    }
    out[f] = v;
  }
  if (out.minDailyTransfers > out.targetDailyTransfers) {
    console.warn(
      `settings: ${rowKey} thresholds failed ordering; falling back to defaults for thresholds row`,
    );
    return { ...DEFAULT_THRESHOLDS };
  }
  if (out.targetDailyTransfers > out.stretchDailyTransfers) {
    console.warn(
      `settings: ${rowKey} thresholds failed ordering; falling back to defaults for thresholds row`,
    );
    return { ...DEFAULT_THRESHOLDS };
  }
  if (out.stretchDailyTransfers > out.exceptionalDailyTransfers) {
    console.warn(
      `settings: ${rowKey} thresholds failed ordering; falling back to defaults for thresholds row`,
    );
    return { ...DEFAULT_THRESHOLDS };
  }
  return out;
}

const ROLLING_FIELD_KEYS: Array<keyof RollingAverageWindows> = [
  "hour",
  "day",
  "week",
  "month",
];

const COMM_TARGET_FIELDS: Array<keyof CommunicationTargets> = [
  "dailyCalls",
  "dailyEmails",
  "dailySms",
];

const MANAGER_TARGET_FIELDS: Array<keyof ManagerTargets> = [
  "isaDailyTransferGoal",
  "teamDailyTransferTarget",
];

function sanitizeManagerTargets(
  raw: ManagerTargets,
  rowKey: string,
): ManagerTargets {
  const out: ManagerTargets = { ...DEFAULT_MANAGER_TARGETS };
  for (const f of MANAGER_TARGET_FIELDS) {
    const v = raw[f];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100000) {
      console.warn(
        `settings: ignoring invalid ${rowKey} field ${String(f)}=${String(v)}`,
      );
      continue;
    }
    out[f] = Math.floor(v);
  }
  return out;
}

function sanitizeCommunicationTargets(
  raw: CommunicationTargets,
  rowKey: string,
): CommunicationTargets {
  const out: CommunicationTargets = { ...DEFAULT_COMM_TARGETS };
  for (const f of COMM_TARGET_FIELDS) {
    const v = raw[f];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 50000) {
      console.warn(
        `settings: ignoring invalid ${rowKey} field ${String(f)}=${String(v)}`,
      );
      continue;
    }
    out[f] = Math.floor(v);
  }
  return out;
}

function sanitizeRollingWindows(
  raw: RollingAverageWindows,
  rowKey: string,
): RollingAverageWindows {
  const out: RollingAverageWindows = { ...DEFAULT_ROLLING };
  for (const f of ROLLING_FIELD_KEYS) {
    const v = raw[f];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 365) {
      console.warn(
        `settings: ignoring invalid ${rowKey} field ${String(f)}=${String(v)}`,
      );
      continue;
    }
    out[f] = v;
  }
  return out;
}
