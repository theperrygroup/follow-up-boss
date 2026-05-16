/**
 * @file apps/api/src/routes/settings.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext } from "../env.js";
import {
  DEFAULT_DASHBOARD_SETTINGS,
  SETTINGS_KEYS,
  type CommunicationTargets,
  type DashboardSettings,
  type DashboardThresholds,
  type ManagerTargets,
  type RollingAverageWindows,
  type SettingsKey,
} from "@fub-isa/shared/dashboard-config";
import { loadSettings } from "../services/settings.js";

/**
 * `/api/settings` -- shared dashboard configuration (thresholds, rolling
 * windows, min call duration, etc). The single source of truth that every
 * chart, leaderboard, and tooltip reads. Defaults come from
 * `@fub-isa/shared/dashboard-config`; D1 rows in the `settings` table override
 * any subset of keys.
 *
 * GET returns the fully-resolved object so the SPA never has to know which
 * keys are persisted vs. defaulted. PUT accepts a partial patch (any subset
 * of `SETTINGS_KEYS`) and persists each key as its own row, returning the new
 * resolved object so the SPA does not need a round-trip.
 */
export const settingsRoute = new Hono<AppContext>();

settingsRoute.get("/", async (c) => {
  const settings = await loadSettings(c.env);
  return c.json(settings);
});

settingsRoute.put("/", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid_body" }, 400);
  }

  const errors: string[] = [];
  const updates: Array<{ key: SettingsKey; valueJson: string }> = [];

  for (const key of SETTINGS_KEYS) {
    if (!(key in (body as Record<string, unknown>))) continue;
    const incoming = (body as Record<string, unknown>)[key];
    const validated = validateSettingValue(key, incoming);
    if (validated.ok) {
      updates.push({ key, valueJson: JSON.stringify(validated.value) });
    } else {
      errors.push(`${key}: ${validated.error}`);
    }
  }

  if (errors.length > 0) {
    return c.json({ error: "validation_failed", details: errors }, 400);
  }
  if (updates.length === 0) {
    return c.json({ error: "no_known_keys_in_body" }, 400);
  }

  const updatedBy = c.var.user?.email ?? null;
  const stmts = updates.map((u) =>
    c.env.DB.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by)
       VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
    ).bind(u.key, u.valueJson, updatedBy),
  );
  await c.env.DB.batch(stmts);

  const settings = await loadSettings(c.env);
  return c.json(settings);
});

type ValidateResult<T> = { ok: true; value: T } | { ok: false; error: string };

function validateSettingValue(
  key: SettingsKey,
  raw: unknown,
): ValidateResult<unknown> {
  switch (key) {
    case "thresholds":
      return validateThresholds(raw);
    case "rollingAverageWindows":
      return validateRollingWindows(raw);
    case "minCallDurationSeconds":
      return validateNonNegativeInt(raw, 0, 24 * 60 * 60);
    case "qaApprovedRequiredForFunnel":
      if (typeof raw !== "boolean") {
        return { ok: false, error: "expected boolean" };
      }
      return { ok: true, value: raw };
    case "funnelEntryDedupRule":
      if (
        typeof raw !== "string" ||
        !["live_wins", "handoff_wins", "count_both"].includes(raw)
      ) {
        return {
          ok: false,
          error: "expected one of live_wins | handoff_wins | count_both",
        };
      }
      return { ok: true, value: raw };
    case "funnelHandoffAssignmentWindowMinutes":
      return validateNonNegativeInt(raw, 0, 24 * 60 * 30);
    case "funnelHandoffRetentionMinutesForAccepted":
      return validateNonNegativeInt(raw, 0, 24 * 60 * 30);
    case "handoffWorkbackActivityWindowDays":
      return validateNonNegativeInt(raw, 1, 90);
    case "communicationTargets":
      return validateCommunicationTargets(raw);
    case "managerTargets":
      return validateManagerTargets(raw);
    default: {
      const _missing: never = key;
      return { ok: false, error: `unsupported settings key: ${String(_missing)}` };
    }
  }
}

function validateThresholds(raw: unknown): ValidateResult<DashboardThresholds> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "expected object" };
  }
  const merged: DashboardThresholds = {
    ...DEFAULT_DASHBOARD_SETTINGS.thresholds,
    ...(raw as Partial<DashboardThresholds>),
  };
  const fields: Array<keyof DashboardThresholds> = [
    "minDailyTransfers",
    "targetDailyTransfers",
    "stretchDailyTransfers",
    "exceptionalDailyTransfers",
  ];
  for (const f of fields) {
    if (
      typeof merged[f] !== "number" ||
      !Number.isFinite(merged[f]) ||
      merged[f] < 0 ||
      merged[f] > 1000
    ) {
      return { ok: false, error: `${String(f)} must be a finite number 0..1000` };
    }
  }
  if (merged.minDailyTransfers > merged.targetDailyTransfers) {
    return { ok: false, error: "minDailyTransfers must be <= targetDailyTransfers" };
  }
  if (merged.targetDailyTransfers > merged.stretchDailyTransfers) {
    return { ok: false, error: "targetDailyTransfers must be <= stretchDailyTransfers" };
  }
  if (merged.stretchDailyTransfers > merged.exceptionalDailyTransfers) {
    return { ok: false, error: "stretchDailyTransfers must be <= exceptionalDailyTransfers" };
  }
  return { ok: true, value: merged };
}

function validateRollingWindows(
  raw: unknown,
): ValidateResult<RollingAverageWindows> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "expected object" };
  }
  const merged: RollingAverageWindows = {
    ...DEFAULT_DASHBOARD_SETTINGS.rollingAverageWindows,
    ...(raw as Partial<RollingAverageWindows>),
  };
  const fields: Array<keyof RollingAverageWindows> = ["hour", "day", "week", "month"];
  for (const f of fields) {
    const v = merged[f];
    if (!Number.isInteger(v) || v < 1 || v > 365) {
      return { ok: false, error: `${String(f)} must be an integer 1..365` };
    }
  }
  return { ok: true, value: merged };
}

function validateNonNegativeInt(
  raw: unknown,
  min: number,
  max: number,
): ValidateResult<number> {
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return { ok: false, error: "expected integer" };
  }
  if (raw < min || raw > max) {
    return { ok: false, error: `must be in [${min}, ${max}]` };
  }
  return { ok: true, value: raw };
}

function validateManagerTargets(raw: unknown): ValidateResult<ManagerTargets> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "expected object" };
  }
  const merged: ManagerTargets = {
    ...DEFAULT_DASHBOARD_SETTINGS.managerTargets,
    ...(raw as Partial<ManagerTargets>),
  };
  const fields: Array<keyof ManagerTargets> = [
    "isaDailyTransferGoal",
    "teamDailyTransferTarget",
  ];
  for (const f of fields) {
    const v = merged[f];
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0 || v > 100000) {
      return {
        ok: false,
        error: `${String(f)} must be an integer 0..100000`,
      };
    }
  }
  return { ok: true, value: merged };
}

function validateCommunicationTargets(raw: unknown): ValidateResult<CommunicationTargets> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "expected object" };
  }
  const merged: CommunicationTargets = {
    ...DEFAULT_DASHBOARD_SETTINGS.communicationTargets,
    ...(raw as Partial<CommunicationTargets>),
  };
  const fields: Array<keyof CommunicationTargets> = ["dailyCalls", "dailyEmails", "dailySms"];
  for (const f of fields) {
    const v = merged[f];
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0 || v > 50000) {
      return {
        ok: false,
        error: `${String(f)} must be an integer 0..50000 (use 0 for dynamic gauge max only)`,
      };
    }
  }
  return { ok: true, value: merged };
}

/**
 * Re-export so the API tests and consumers can spot-check the contract
 * without re-importing the shared package directly.
 */
export type { DashboardSettings };
