import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { verifyFubSignature } from "../src/webhooks/verify.js";
import type { Env } from "../src/env.js";

function makeEnv(secret: string): Env {
  return { FOLLOW_UP_BOSS_WEBHOOK_SECRET: secret } as unknown as Env;
}

function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

describe("verifyFubSignature", () => {
  const secret = "test-secret-keep-it-quiet";
  const payload = JSON.stringify({
    event: "peopleTagsCreated",
    eventId: "evt_123",
    resourceIds: [301617],
    eventCreated: "2026-04-25T12:34:56Z",
  });

  it("accepts a correct lowercase hex signature", async () => {
    const sig = hmacHex(secret, payload);
    const ok = await verifyFubSignature(makeEnv(secret), payload, sig);
    expect(ok).toBe(true);
  });

  it("accepts an uppercase hex signature", async () => {
    const sig = hmacHex(secret, payload).toUpperCase();
    const ok = await verifyFubSignature(makeEnv(secret), payload, sig);
    expect(ok).toBe(true);
  });

  it("rejects a tampered body", async () => {
    const sig = hmacHex(secret, payload);
    const ok = await verifyFubSignature(
      makeEnv(secret),
      payload + " ",
      sig,
    );
    expect(ok).toBe(false);
  });

  it("rejects with the wrong secret", async () => {
    const sig = hmacHex(secret, payload);
    const ok = await verifyFubSignature(makeEnv("nope"), payload, sig);
    expect(ok).toBe(false);
  });

  it("rejects when no signature header is provided", async () => {
    const ok = await verifyFubSignature(makeEnv(secret), payload, null);
    expect(ok).toBe(false);
  });

  it("rejects empty / malformed hex", async () => {
    expect(await verifyFubSignature(makeEnv(secret), payload, "")).toBe(false);
    expect(await verifyFubSignature(makeEnv(secret), payload, "zz")).toBe(false);
    expect(await verifyFubSignature(makeEnv(secret), payload, "abc")).toBe(false);
  });
});
