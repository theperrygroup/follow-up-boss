/**
 * @file apps/api/test/backfill-transfer-events-scheduled.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (backfill-transfer-events-scheduled.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi, afterEach } from "vitest";
import {
  CRON_TE_BACKFILL_DAILY,
  runScheduledTeBackfill,
} from "../src/cron/backfillTransferEventsScheduled.js";
import type { Env } from "../src/env.js";
import { makeEnv } from "./support/reconcile-transfers-mock-env.js";

describe("runScheduledTeBackfill", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("skips when TE_BACKFILL_SCHEDULED_ENABLED is not true without touching DB", async () => {
    const env = {
      ENVIRONMENT: "production",
      TE_BACKFILL_SCHEDULED_ENABLED: "false",
      DB: {
        prepare() {
          throw new Error("DB must not be used when disabled");
        },
      },
    } as unknown as Env;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await runScheduledTeBackfill(env);
    logSpy.mockRestore();
    expect(r.skipped).toBe(true);
    expect(r.skipReason).toBe("TE_BACKFILL_SCHEDULED_ENABLED!=true");
    expect(r.cron).toBe(CRON_TE_BACKFILL_DAILY);
  });

  it("skips when ENVIRONMENT is development", async () => {
    const env = {
      ENVIRONMENT: "development",
      TE_BACKFILL_SCHEDULED_ENABLED: "true",
      DB: {
        prepare() {
          throw new Error("DB must not run in development skip");
        },
      },
    } as unknown as Env;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await runScheduledTeBackfill(env);
    logSpy.mockRestore();
    expect(r.skipped).toBe(true);
    expect(r.skipReason).toBe("ENVIRONMENT=development");
  });

  it("calls backfill with rolling window from TE_BACKFILL_WINDOW_DAYS", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-15T12:00:00.000Z"));

    const base = makeEnv({ tagEvents: [], transferEvents: [] });
    const env = Object.assign(base, {
      ENVIRONMENT: "production",
      TE_BACKFILL_SCHEDULED_ENABLED: "true",
      TE_BACKFILL_WINDOW_DAYS: "7",
      TE_BACKFILL_MAX_INSERTS_PER_RUN: "400",
    }) as Env;

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await runScheduledTeBackfill(env);
    logSpy.mockRestore();

    expect(r.skipped).toBe(false);
    expect(r.to).toBe("2026-04-15T12:00:00.000Z");
    expect(r.from).toBe("2026-04-08T12:00:00.000Z");
    expect(r.inserted).toBe(0);
    expect(r.candidates).toBe(0);
  });
});
