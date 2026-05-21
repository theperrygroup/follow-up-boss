/**
 * @file apps/api/src/janus/tokens.ts
 * @purpose Janus per-ISA Bearer token generation, hashing, and constant-time comparison helpers.
 * @connections apps/api/src/janus/auth-bearer.ts, apps/api/src/janus/agents-admin.ts, D1 table `janus_agent_keys`
 * @owner ISA Dashboard / Janus ingest
 * @last-reviewed 2026-05-20
 *
 * @remarks
 * Tokens are issued at admin create / rotate time and returned to the
 * operator **once**. Only the SHA-256 hash and the first 12 plaintext
 * characters are persisted; the prefix is the lookup key during ingest
 * verification, the hash is the secret check.
 */

const PLAINTEXT_PREFIX_LEN = 12;
const PLAINTEXT_RAW_BYTES = 32;
const TOKEN_PREFIX_LITERAL = "janus_";

/**
 * Constant-time hex string comparator. Both inputs must already be
 * lowercase hex of the same length; mismatched lengths short-circuit
 * (length is not secret).
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Returns hex(SHA-256(input)). Uses Web Crypto so this works in both
 * Workers and Node (vitest) without polyfills.
 */
export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const ab = new ArrayBuffer(data.byteLength);
  new Uint8Array(ab).set(data);
  const digest = await crypto.subtle.digest("SHA-256", ab);
  const bytes = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Generates a fresh plaintext Janus Bearer token of the form
 * `janus_<base64url(32 random bytes)>`. Operators paste the result into
 * the extension's "Dashboard Sync Key" field; the receiver only ever
 * sees the SHA-256 hash + 12-char prefix afterwards.
 */
export function generatePlaintextToken(): string {
  const raw = crypto.getRandomValues(new Uint8Array(PLAINTEXT_RAW_BYTES));
  return `${TOKEN_PREFIX_LITERAL}${bytesToBase64Url(raw)}`;
}

/** Length of the plaintext prefix used for D1 lookup + operator display. */
export const TOKEN_PREFIX_LENGTH = PLAINTEXT_PREFIX_LEN;

/** Extracts the lookup prefix (first {@link TOKEN_PREFIX_LENGTH} chars). */
export function tokenPrefix(plaintext: string): string {
  return plaintext.slice(0, PLAINTEXT_PREFIX_LEN);
}

/**
 * Generates a random `agent_<base64url(12 bytes)>` id. Stable + URL-safe
 * for use in path params (`/api/janus/agents/:id/...`).
 */
export function generateAgentId(): string {
  const raw = crypto.getRandomValues(new Uint8Array(12));
  return `agent_${bytesToBase64Url(raw)}`;
}

/** Generates a random `key_<base64url(12 bytes)>` id for `janus_agent_keys.id`. */
export function generateKeyId(): string {
  const raw = crypto.getRandomValues(new Uint8Array(12));
  return `key_${bytesToBase64Url(raw)}`;
}
