/**
 * @file apps/api/test/defer-webhook-work.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (defer-webhook-work.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi } from "vitest";
import type { Context } from "hono";
import { deferWebhookWork } from "../src/webhooks/handlers.js";
import type { AppContext } from "../src/env.js";
import { createWaitUntilHarness } from "./support/waitUntilHarness.js";

describe("deferWebhookWork", () => {
  it("registers the promise on executionCtx.waitUntil when present", async () => {
    const { executionCtx, drain } = createWaitUntilHarness();
    const c = { executionCtx } as unknown as Context<AppContext>;

    let ran = false;
    deferWebhookWork(
      c,
      "test-label",
      Promise.resolve().then(() => {
        ran = true;
      }),
    );

    expect(ran).toBe(false);
    await drain();
    expect(ran).toBe(true);
  });

  it("runs the promise inline when executionCtx.waitUntil throws", async () => {
    const badCtx = {
      waitUntil: (): void => {
        throw new Error("no ctx");
      },
      passThroughOnException(): void {
        /* stub */
      },
      props: {},
    };
    const c = { executionCtx: badCtx } as unknown as Context<AppContext>;

    const fn = vi.fn();
    deferWebhookWork(c, "test-label", Promise.resolve().then(fn));

    await new Promise((r) => setTimeout(r, 0));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
