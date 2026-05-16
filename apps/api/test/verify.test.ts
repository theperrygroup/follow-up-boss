/**
 * @file apps/api/test/verify.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (verify.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { verifyFubSignature } from "../src/webhooks/verify.js";
import type { Env } from "../src/env.js";

function makeEnv(systemKey: string): Pick<Env, "FOLLOW_UP_BOSS_X_SYSTEM_KEY"> {
  return { FOLLOW_UP_BOSS_X_SYSTEM_KEY: systemKey } as Pick<
    Env,
    "FOLLOW_UP_BOSS_X_SYSTEM_KEY"
  >;
}

/**
 * Mirrors the official PHP example from
 * https://docs.followupboss.com/reference/webhooks-guide :
 *   hash_hmac('sha256', base64_encode($context), YOUR_X-SYSTEM-KEY)
 */
function fubSign(systemKey: string, rawBody: string): string {
  const b64 = Buffer.from(rawBody, "utf8").toString("base64");
  return createHmac("sha256", systemKey).update(b64).digest("hex");
}

describe("verifyFubSignature (FUB X-System-Key model)", () => {
  const systemKey = "test-x-system-key-keep-it-quiet";
  const payload = JSON.stringify({
    event: "peopleTagsCreated",
    eventId: "evt_123",
    resourceIds: [301617],
    eventCreated: "2026-04-25T12:34:56Z",
  });

  it("accepts a correct lowercase hex signature", async () => {
    const sig = fubSign(systemKey, payload);
    const ok = await verifyFubSignature(makeEnv(systemKey), payload, sig);
    expect(ok).toBe(true);
  });

  it("accepts an uppercase hex signature", async () => {
    const sig = fubSign(systemKey, payload).toUpperCase();
    const ok = await verifyFubSignature(makeEnv(systemKey), payload, sig);
    expect(ok).toBe(true);
  });

  it("rejects a tampered body", async () => {
    const sig = fubSign(systemKey, payload);
    const ok = await verifyFubSignature(
      makeEnv(systemKey),
      payload + " ",
      sig,
    );
    expect(ok).toBe(false);
  });

  it("rejects with the wrong system key", async () => {
    const sig = fubSign(systemKey, payload);
    const ok = await verifyFubSignature(makeEnv("nope"), payload, sig);
    expect(ok).toBe(false);
  });

  it("rejects when no signature header is provided", async () => {
    const ok = await verifyFubSignature(makeEnv(systemKey), payload, null);
    expect(ok).toBe(false);
  });

  it("rejects empty / malformed hex", async () => {
    expect(await verifyFubSignature(makeEnv(systemKey), payload, "")).toBe(
      false,
    );
    expect(await verifyFubSignature(makeEnv(systemKey), payload, "zz")).toBe(
      false,
    );
    expect(await verifyFubSignature(makeEnv(systemKey), payload, "abc")).toBe(
      false,
    );
  });
});
