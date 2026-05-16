/**
 * @file apps/api/src/webhooks/verify.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").trim();
  if (clean.length === 0 || clean.length % 2 !== 0) return new Uint8Array();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(clean.substr(i * 2, 2), 16);
    if (Number.isNaN(byte)) return new Uint8Array();
    out[i] = byte;
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return result === 0;
}

async function hmacSha256(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return new Uint8Array(sig);
}

function base64(input: string): string {
  // btoa expects latin-1; for the raw JSON bodies FUB sends this is fine.
  // Fall back to manual encoding if any byte is outside latin-1 range.
  try {
    return btoa(input);
  } catch {
    const bytes = new TextEncoder().encode(input);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
    return btoa(bin);
  }
}

/**
 * Verify a Follow Up Boss webhook signature.
 *
 * Per https://docs.followupboss.com/reference/webhooks-guide, FUB computes:
 *   HMAC-SHA256(key = X-System-Key, message = base64(rawJsonBody))
 * and sends the lowercase hex digest in the `FUB-Signature` header.
 *
 * The signing key is the same `X-System-Key` we use for outbound API calls,
 * so no separate "webhook secret" is needed on FUB's side.
 */
export async function verifyFubSignature(
  env: Pick<Env, "FOLLOW_UP_BOSS_X_SYSTEM_KEY">,
  rawBody: string,
  signatureHeader: string | null,
): Promise<boolean> {
  if (!signatureHeader) return false;
  const key = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;
  if (!key) return false;
  const expected = await hmacSha256(key, base64(rawBody));
  const provided = hexToBytes(signatureHeader);
  if (provided.length === 0) return false;
  return bytesEqual(expected, provided);
}
