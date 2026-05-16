/**
 * @file apps/api/test/webhook-settle-batch.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (webhook-settle-batch.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi } from "vitest";
import {
  settleAllLimited,
  settleWebhookBatch,
} from "../src/webhooks/handlers.js";
import type { Env } from "../src/env.js";

describe("settleAllLimited", () => {
  it("invokes every id with concurrency 1 in order", async () => {
    const order: number[] = [];
    await settleAllLimited(
      "seq",
      [1, 2, 3],
      1,
      async (id) => {
        order.push(id);
      },
    );
    expect(order).toEqual([1, 2, 3]);
  });

});

describe("settleWebhookBatch", () => {
  it("delegates to unlimited parallel path when WEBHOOK_SETTLE_CONCURRENCY unset", async () => {
    const env = {} as Env;
    const fn = vi.fn(async () => {});
    await settleWebhookBatch(env, "x", [10, 20], fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("uses settleAllLimited when WEBHOOK_SETTLE_CONCURRENCY is positive", async () => {
    const env = { WEBHOOK_SETTLE_CONCURRENCY: "1" } as Env;
    const order: number[] = [];
    await settleWebhookBatch(env, "y", [1, 2, 3], async (id) => {
      order.push(id);
    });
    expect(order).toEqual([1, 2, 3]);
  });
});
