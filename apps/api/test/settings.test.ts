/**
 * @file apps/api/test/settings.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (settings.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { loadSettings } from "../src/services/settings.js";
import { DEFAULT_DASHBOARD_SETTINGS } from "@fub-isa/shared/dashboard-config";
import type { Env } from "../src/env.js";

interface SettingsRow {
  key: string;
  value_json: string;
}

function makeEnv(rows: SettingsRow[]): Env {
  return {
    DB: {
      prepare(_sql: string) {
        return {
          all: () => Promise.resolve({ results: rows }),
        };
      },
    },
  } as unknown as Env;
}

describe("loadSettings", () => {
  it("returns the static defaults when the table is empty", async () => {
    const env = makeEnv([]);
    const settings = await loadSettings(env);
    expect(settings).toEqual(DEFAULT_DASHBOARD_SETTINGS);
  });

  it("merges a partial thresholds row over the defaults", async () => {
    const env = makeEnv([
      {
        key: "thresholds",
        value_json: JSON.stringify({ targetDailyTransfers: 7 }),
      },
    ]);
    const settings = await loadSettings(env);
    expect(settings.thresholds.targetDailyTransfers).toBe(7);
    expect(settings.thresholds.minDailyTransfers).toBe(
      DEFAULT_DASHBOARD_SETTINGS.thresholds.minDailyTransfers,
    );
    expect(settings.thresholds.exceptionalDailyTransfers).toBe(
      DEFAULT_DASHBOARD_SETTINGS.thresholds.exceptionalDailyTransfers,
    );
  });

  it("applies all 4 known keys when present", async () => {
    const env = makeEnv([
      {
        key: "thresholds",
        value_json: JSON.stringify({
          minDailyTransfers: 1,
          targetDailyTransfers: 2,
          stretchDailyTransfers: 3,
          exceptionalDailyTransfers: 4,
        }),
      },
      {
        key: "rollingAverageWindows",
        value_json: JSON.stringify({
          hour: 1,
          day: 2,
          week: 3,
          month: 4,
        }),
      },
      { key: "minCallDurationSeconds", value_json: "120" },
      { key: "qaApprovedRequiredForFunnel", value_json: "true" },
    ]);
    const settings = await loadSettings(env);
    expect(settings.thresholds).toEqual({
      minDailyTransfers: 1,
      targetDailyTransfers: 2,
      stretchDailyTransfers: 3,
      exceptionalDailyTransfers: 4,
    });
    expect(settings.rollingAverageWindows).toEqual({
      hour: 1,
      day: 2,
      week: 3,
      month: 4,
    });
    expect(settings.minCallDurationSeconds).toBe(120);
    expect(settings.qaApprovedRequiredForFunnel).toBe(true);
  });

  it("falls back to defaults when value_json is malformed", async () => {
    const env = makeEnv([
      { key: "minCallDurationSeconds", value_json: "not-json" },
    ]);
    const settings = await loadSettings(env);
    expect(settings.minCallDurationSeconds).toBe(
      DEFAULT_DASHBOARD_SETTINGS.minCallDurationSeconds,
    );
  });

  it("ignores unknown keys without erroring", async () => {
    const env = makeEnv([
      { key: "futureFeatureFlag", value_json: '{"x":1}' },
      {
        key: "thresholds",
        value_json: JSON.stringify({ minDailyTransfers: 2 }),
      },
    ]);
    const settings = await loadSettings(env);
    expect(settings.thresholds.minDailyTransfers).toBe(2);
  });

  it("coerces a numeric qaApprovedRequiredForFunnel to boolean", async () => {
    const env = makeEnv([
      { key: "qaApprovedRequiredForFunnel", value_json: "1" },
    ]);
    const onSettings = await loadSettings(env);
    expect(onSettings.qaApprovedRequiredForFunnel).toBe(true);

    const env2 = makeEnv([
      { key: "qaApprovedRequiredForFunnel", value_json: "0" },
    ]);
    const offSettings = await loadSettings(env2);
    expect(offSettings.qaApprovedRequiredForFunnel).toBe(false);
  });

  it("coerces a string minCallDurationSeconds when numeric", async () => {
    const env = makeEnv([
      { key: "minCallDurationSeconds", value_json: '"75"' },
    ]);
    const settings = await loadSettings(env);
    expect(settings.minCallDurationSeconds).toBe(75);
  });

  it("coerces string qaApprovedRequiredForFunnel variants", async () => {
    const trueSettings = await loadSettings(
      makeEnv([{ key: "qaApprovedRequiredForFunnel", value_json: '"true"' }]),
    );
    expect(trueSettings.qaApprovedRequiredForFunnel).toBe(true);

    const falseSettings = await loadSettings(
      makeEnv([{ key: "qaApprovedRequiredForFunnel", value_json: '"false"' }]),
    );
    expect(falseSettings.qaApprovedRequiredForFunnel).toBe(false);

    const oneSettings = await loadSettings(
      makeEnv([{ key: "qaApprovedRequiredForFunnel", value_json: '"1"' }]),
    );
    expect(oneSettings.qaApprovedRequiredForFunnel).toBe(true);

    const zeroSettings = await loadSettings(
      makeEnv([{ key: "qaApprovedRequiredForFunnel", value_json: '"0"' }]),
    );
    expect(zeroSettings.qaApprovedRequiredForFunnel).toBe(false);
  });

  it("falls back to default on unsupported qa string values", async () => {
    const env = makeEnv([
      { key: "qaApprovedRequiredForFunnel", value_json: '"not-a-bool"' },
    ]);
    const settings = await loadSettings(env);
    expect(settings.qaApprovedRequiredForFunnel).toBe(
      DEFAULT_DASHBOARD_SETTINGS.qaApprovedRequiredForFunnel,
    );
  });

  it("rejects a thresholds payload that isn't an object", async () => {
    const env = makeEnv([
      { key: "thresholds", value_json: "42" },
    ]);
    const settings = await loadSettings(env);
    expect(settings.thresholds).toEqual(
      DEFAULT_DASHBOARD_SETTINGS.thresholds,
    );
  });

  it("rejects a non-finite minCallDurationSeconds", async () => {
    const env = makeEnv([
      { key: "minCallDurationSeconds", value_json: '"sixty"' },
    ]);
    const settings = await loadSettings(env);
    expect(settings.minCallDurationSeconds).toBe(
      DEFAULT_DASHBOARD_SETTINGS.minCallDurationSeconds,
    );
  });
});
