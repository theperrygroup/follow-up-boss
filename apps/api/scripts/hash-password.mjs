#!/usr/bin/env node

/**
 * @file apps/api/scripts/hash-password.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Mints a PBKDF2 password hash compatible with apps/api/src/lib/cookieAuth.ts.
 * Format: pbkdf2$<iterations>$<salt-hex>$<hash-hex>
 *
 * Usage:
 *   node apps/api/scripts/hash-password.mjs '<password>'
 *
 * Then splice the output into AUTH_USERS_JSON, e.g.:
 *   wrangler secret put AUTH_USERS_JSON
 *   [{"email":"john@theperry.group","passwordHash":"pbkdf2$..."}]
 */
import { pbkdf2Sync, randomBytes } from "node:crypto";
import process from "node:process";

const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

const password = process.argv[2];
if (typeof password !== "string" || password.length === 0) {
  console.error("Usage: node apps/api/scripts/hash-password.mjs '<password>'");
  process.exit(1);
}

if (password.length < 8) {
  console.error(
    "Refusing to hash a password shorter than 8 characters. Pick something stronger.",
  );
  process.exit(1);
}

const salt = randomBytes(SALT_BYTES);
const hash = pbkdf2Sync(password, salt, ITERATIONS, HASH_BYTES, "sha256");
process.stdout.write(
  `pbkdf2$${ITERATIONS}$${salt.toString("hex")}$${hash.toString("hex")}\n`,
);
