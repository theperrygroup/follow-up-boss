/**
 * @file apps/api/src/lib/cookieAuth.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Context, Next } from "hono";
import type { AppContext } from "../env.js";

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH_BYTES = 32;
const PBKDF2_SALT_BYTES = 16;

const COOKIE_NAME = "auth";
const COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function formatPbkdf2Record(
  iterations: number,
  saltHex: string,
  hashHex: string,
): string {
  return ["pbkdf2", String(iterations), saltHex, hashHex].join("$");
}

const FAILED_LOGIN_DUMMY_HASH = formatPbkdf2Record(
  PBKDF2_ITERATIONS,
  "0".repeat(PBKDF2_SALT_BYTES * 2),
  "0".repeat(PBKDF2_HASH_BYTES * 2),
);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0) return null;
  if (!/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, "+").replace(/_/g, "/");
  try {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

// TS 5.7+ types Uint8Array as Uint8Array<ArrayBufferLike>, which doesn't
// satisfy Web Crypto's BufferSource (= Uint8Array<ArrayBuffer> | ArrayBuffer)
// under @cloudflare/workers-types. Copy into a fresh ArrayBuffer at the
// crypto-call boundary; this matches the pattern in src/lib/access.ts.
function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  // crypto.subtle.timingSafeEqual is a Workers-specific extension; fall back
  // to a manual constant-time XOR when unavailable (e.g. under Node tests).
  const subtle = crypto.subtle as unknown as {
    timingSafeEqual?: (x: ArrayBuffer, y: ArrayBuffer) => boolean;
  };
  if (
    typeof subtle.timingSafeEqual === "function" &&
    a.byteLength === b.byteLength
  ) {
    return subtle.timingSafeEqual(toBuffer(a), toBuffer(b));
  }
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function pbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number,
  byteLength: number,
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    toBuffer(encoder.encode(password)),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: toBuffer(salt), iterations },
    baseKey,
    byteLength * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS, PBKDF2_HASH_BYTES);
  return formatPbkdf2Record(PBKDF2_ITERATIONS, bytesToHex(salt), bytesToHex(hash));
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number.parseInt(parts[1]!, 10);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 10_000_000) {
    return false;
  }
  const salt = hexToBytes(parts[2]!);
  const expected = hexToBytes(parts[3]!);
  if (!salt || !expected) return false;
  const actual = await pbkdf2(password, salt, iterations, expected.byteLength);
  return timingSafeEqual(actual, expected);
}

interface CookiePayload {
  email: string;
  exp: number;
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    toBuffer(encoder.encode(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    toBuffer(encoder.encode(data)),
  );
  return new Uint8Array(sig);
}

export async function signCookie(
  payload: CookiePayload,
  secret: string,
): Promise<string> {
  const json = JSON.stringify(payload);
  const b64 = bytesToBase64Url(encoder.encode(json));
  const mac = await hmacSha256(secret, b64);
  return `${b64}.${bytesToHex(mac)}`;
}

export async function verifyCookie(
  value: string,
  secret: string,
): Promise<CookiePayload | null> {
  if (!value || !secret) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0 || dot === value.length - 1) return null;
  const b64 = value.slice(0, dot);
  const macHex = value.slice(dot + 1);
  const actualMac = hexToBytes(macHex);
  if (!actualMac) return null;
  let expectedMac: Uint8Array;
  try {
    expectedMac = await hmacSha256(secret, b64);
  } catch {
    return null;
  }
  if (!timingSafeEqual(actualMac, expectedMac)) return null;
  const bodyBytes = base64UrlToBytes(b64);
  if (!bodyBytes) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(decoder.decode(bodyBytes));
  } catch {
    return null;
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    typeof (payload as CookiePayload).email !== "string" ||
    typeof (payload as CookiePayload).exp !== "number"
  ) {
    return null;
  }
  const p = payload as CookiePayload;
  if (p.exp < Math.floor(Date.now() / 1000)) return null;
  return p;
}

interface StoredUser {
  email: string;
  passwordHash: string;
}

export function findUser(usersJson: string, email: string): StoredUser | null {
  if (!usersJson || !email) return null;
  let users: unknown;
  try {
    users = JSON.parse(usersJson);
  } catch {
    return null;
  }
  if (!Array.isArray(users)) return null;
  const target = email.trim().toLowerCase();
  if (!target) return null;
  for (const u of users) {
    if (
      u &&
      typeof u === "object" &&
      typeof (u as StoredUser).email === "string" &&
      typeof (u as StoredUser).passwordHash === "string" &&
      (u as StoredUser).email.trim().toLowerCase() === target
    ) {
      return u as StoredUser;
    }
  }
  return null;
}

export function parseCookieHeader(header: string, name: string): string | null {
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function setAuthCookie(c: Context<AppContext>, value: string): void {
  c.header(
    "Set-Cookie",
    `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
  );
}

function clearAuthCookie(c: Context<AppContext>): void {
  c.header(
    "Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  );
}

export interface CookieGuardOptions {
  secret?: string;
  users?: string;
}

export function cookieGuard(opts: CookieGuardOptions) {
  return async (c: Context<AppContext>, next: Next): Promise<void | Response> => {
    if (c.env.ENVIRONMENT !== "production") {
      await next();
      return;
    }
    if (!opts.secret || !opts.users) {
      // Self-disable when not configured (mirrors accessGuard kill-switch shape).
      // The boot warning in apps/api/src/index.ts surfaces this state in wrangler tail.
      await next();
      return;
    }
    const cookie = parseCookieHeader(c.req.header("Cookie") ?? "", COOKIE_NAME);
    if (!cookie) return c.json({ error: "auth_required" }, 401);
    const payload = await verifyCookie(cookie, opts.secret);
    if (!payload) return c.json({ error: "auth_required" }, 401);
    c.set("user", { email: payload.email });
    await next();
  };
}

export async function loginHandler(c: Context<AppContext>): Promise<Response> {
  const secret = c.env.AUTH_COOKIE_SECRET;
  const usersJson = c.env.AUTH_USERS_JSON;
  if (!secret || !usersJson) {
    return c.json({ error: "auth_unavailable" }, 503);
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_body" }, 400);
  }
  const email =
    body && typeof body === "object" && typeof (body as { email?: unknown }).email === "string"
      ? ((body as { email: string }).email as string)
      : "";
  const password =
    body && typeof body === "object" && typeof (body as { password?: unknown }).password === "string"
      ? ((body as { password: string }).password as string)
      : "";
  if (!email || !password) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const user = findUser(usersJson, email);
  // Always run PBKDF2 against either the real or a dummy hash, so the wall-clock
  // cost of "user not found" matches "user found, wrong password". Prevents
  // email enumeration via response timing AND adds ~80-100ms of natural friction
  // to brute-force attempts.
  const ok = await verifyPassword(password, user?.passwordHash ?? FAILED_LOGIN_DUMMY_HASH);
  if (!user || !ok) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const exp = Math.floor(Date.now() / 1000) + COOKIE_MAX_AGE_SECONDS;
  const cookieValue = await signCookie({ email: user.email, exp }, secret);
  setAuthCookie(c, cookieValue);
  return c.json({ email: user.email });
}

export function logoutHandler(c: Context<AppContext>): Response {
  clearAuthCookie(c);
  return c.body(null, 204);
}

export async function meHandler(c: Context<AppContext>): Promise<Response> {
  if (c.env.ENVIRONMENT !== "production") {
    return c.json({ email: "dev@local" });
  }
  const secret = c.env.AUTH_COOKIE_SECRET;
  const usersJson = c.env.AUTH_USERS_JSON;
  if (!secret || !usersJson) {
    // Mirror the cookieGuard self-disable: tell the SPA there is no auth so
    // it does not get stuck on a login form that cannot be satisfied.
    return c.json({ email: "auth-disabled" });
  }
  const cookie = parseCookieHeader(c.req.header("Cookie") ?? "", COOKIE_NAME);
  if (!cookie) return c.json({ error: "auth_required" }, 401);
  const payload = await verifyCookie(cookie, secret);
  if (!payload) return c.json({ error: "auth_required" }, 401);
  return c.json({ email: payload.email });
}
