/**
 * @file apps/api/src/lib/access.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Context, Next } from "hono";
import type { AccessIdentity, AppContext } from "../env.js";

interface CachedKey {
  key: CryptoKey;
  fetchedAt: number;
}

const KEY_TTL_MS = 60 * 60 * 1000;
const keyCache = new Map<string, CachedKey>();

interface AccessJwk {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
  x?: string;
  y?: string;
  crv?: string;
}

interface AccessJwks {
  keys?: AccessJwk[];
  public_certs?: Array<{ kid: string; cert: string }>;
}

function decodeBase64Url(input: string): Uint8Array {
  const pad = "=".repeat((4 - (input.length % 4)) % 4);
  const base64 = (input + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function decodeJwt(jwt: string): { header: Record<string, unknown>; payload: Record<string, unknown>; signingInput: string; signature: Uint8Array } | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const headerJson = new TextDecoder().decode(decodeBase64Url(parts[0]!));
    const payloadJson = new TextDecoder().decode(decodeBase64Url(parts[1]!));
    return {
      header: JSON.parse(headerJson),
      payload: JSON.parse(payloadJson),
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: decodeBase64Url(parts[2]!),
    };
  } catch {
    return null;
  }
}

async function fetchKey(teamDomain: string, kid: string): Promise<CryptoKey | null> {
  const cacheKey = `${teamDomain}:${kid}`;
  const cached = keyCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < KEY_TTL_MS) return cached.key;

  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const res = await fetch(certsUrl, { cf: { cacheTtl: 600, cacheEverything: true } });
  if (!res.ok) return null;
  const jwks = (await res.json()) as AccessJwks;
  const jwk = jwks.keys?.find((k) => k.kid === kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk as JsonWebKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  keyCache.set(cacheKey, { key, fetchedAt: Date.now() });
  return key;
}

export async function verifyCloudflareAccess(opts: {
  jwt: string;
  teamDomain?: string;
  audience?: string;
}): Promise<AccessIdentity | null> {
  if (!opts.teamDomain) return null;
  const decoded = decodeJwt(opts.jwt);
  if (!decoded) return null;
  const kid = (decoded.header as { kid?: string }).kid;
  if (!kid) return null;
  const key = await fetchKey(opts.teamDomain, kid);
  if (!key) return null;
  const sigBuffer = new ArrayBuffer(decoded.signature.byteLength);
  new Uint8Array(sigBuffer).set(decoded.signature);
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    sigBuffer,
    new TextEncoder().encode(decoded.signingInput),
  );
  if (!ok) return null;
  const payload = decoded.payload as AccessIdentity & { exp?: number; aud?: string | string[] };
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
  if (opts.audience) {
    const aud = payload.aud;
    const matches = Array.isArray(aud) ? aud.includes(opts.audience) : aud === opts.audience;
    if (!matches) return null;
  }
  return payload;
}

export function accessGuard(opts: { teamDomain?: string; audience?: string }) {
  return async (c: Context<AppContext>, next: Next) => {
    if (c.env.ENVIRONMENT !== "production") {
      await next();
      return;
    }
    if (!opts.teamDomain || !opts.audience) {
      // Access guard is intentionally disabled when Cloudflare Access isn't
      // configured. Webhook signature verification still gates /webhooks/*.
      await next();
      return;
    }
    const jwt =
      c.req.header("Cf-Access-Jwt-Assertion") ??
      c.req.header("cf-access-jwt-assertion");
    if (!jwt) return c.json({ error: "access_required" }, 401);
    const identity = await verifyCloudflareAccess({
      jwt,
      teamDomain: opts.teamDomain,
      audience: opts.audience,
    });
    if (!identity) return c.json({ error: "access_invalid" }, 401);
    c.set("accessIdentity", identity);
    await next();
  };
}
