/**
 * @file apps/api/test/cookieAuth.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (cookieAuth.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it } from "vitest";
import {
  findUser,
  hashPassword,
  parseCookieHeader,
  signCookie,
  verifyCookie,
  verifyPassword,
} from "../src/lib/cookieAuth.js";

describe("cookieAuth password hashing", () => {
  it("verifies a correct password", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("correct horse battery staple", stored)).toBe(
      true,
    );
  });

  it("rejects a wrong password", async () => {
    const stored = await hashPassword("hunter2");
    expect(await verifyPassword("hunter3", stored)).toBe(false);
  });

  it("produces a unique salt per call", async () => {
    const a = await hashPassword("same");
    const b = await hashPassword("same");
    expect(a).not.toBe(b);
    expect(await verifyPassword("same", a)).toBe(true);
    expect(await verifyPassword("same", b)).toBe(true);
  });

  it("emits a canonical pbkdf2 record shape", async () => {
    const stored = await hashPassword("shape-check");
    const parts = stored.split("$");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("pbkdf2");
    expect(parts[1]).toBe("100000");
    expect(parts[2]).toMatch(/^[0-9a-f]+$/);
    expect(parts[2]).toHaveLength(32);
    expect(parts[3]).toMatch(/^[0-9a-f]+$/);
    expect(parts[3]).toHaveLength(64);
  });

  it("accepts a well-formed synthetic record as parseable input", async () => {
    const synthetic = ["pbkdf2", "100000", "00".repeat(16), "00".repeat(32)].join(
      "$",
    );
    expect(await verifyPassword("definitely-not-zero", synthetic)).toBe(false);
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "not-a-hash")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2$abc")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2$100000$zz$00")).toBe(false);
    expect(await verifyPassword("x", "argon2$1$00$00")).toBe(false);
    expect(
      await verifyPassword(
        "x",
        `pbkdf2$1$${"00".repeat(16)}$${"00".repeat(32)}`,
      ),
    ).toBe(false);
  });
});

describe("cookieAuth signed cookie", () => {
  const secret = "test-secret-please-do-not-use-in-prod";

  it("roundtrips a payload", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const value = await signCookie({ email: "a@b.co", exp }, secret);
    const decoded = await verifyCookie(value, secret);
    expect(decoded?.email).toBe("a@b.co");
    expect(decoded?.exp).toBe(exp);
  });

  it("rejects expired cookies", async () => {
    const exp = Math.floor(Date.now() / 1000) - 1;
    const value = await signCookie({ email: "a@b.co", exp }, secret);
    expect(await verifyCookie(value, secret)).toBeNull();
  });

  it("rejects with the wrong secret", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const value = await signCookie({ email: "a@b.co", exp }, secret);
    expect(await verifyCookie(value, "different-secret")).toBeNull();
  });

  it("rejects a tampered MAC", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const value = await signCookie({ email: "a@b.co", exp }, secret);
    const dot = value.lastIndexOf(".");
    const tampered = value.slice(0, dot + 1) + "00".repeat(32);
    expect(await verifyCookie(tampered, secret)).toBeNull();
  });

  it("rejects a tampered payload (MAC mismatch)", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const value = await signCookie({ email: "a@b.co", exp }, secret);
    const dot = value.lastIndexOf(".");
    const fakePayload = btoa('{"email":"evil@bad.com","exp":9999999999}')
      .replace(/=+$/, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const tampered = fakePayload + value.slice(dot);
    expect(await verifyCookie(tampered, secret)).toBeNull();
  });

  it("rejects malformed values", async () => {
    expect(await verifyCookie("", secret)).toBeNull();
    expect(await verifyCookie("no-dot", secret)).toBeNull();
    expect(await verifyCookie(".", secret)).toBeNull();
    expect(await verifyCookie("a.", secret)).toBeNull();
    expect(await verifyCookie(".b", secret)).toBeNull();
    expect(await verifyCookie("xx.zz", secret)).toBeNull();
  });
});

describe("cookieAuth findUser", () => {
  const stub = `pbkdf2$100000$${"00".repeat(16)}$${"00".repeat(32)}`;
  const usersJson = JSON.stringify([
    { email: "John@TPG.com", passwordHash: stub },
    { email: "second@theperry.group", passwordHash: stub },
  ]);

  it("matches case-insensitively", () => {
    expect(findUser(usersJson, "john@tpg.com")?.email).toBe("John@TPG.com");
    expect(findUser(usersJson, "JOHN@TPG.COM")?.email).toBe("John@TPG.com");
  });

  it("trims input", () => {
    expect(findUser(usersJson, "  john@tpg.com  ")?.email).toBe("John@TPG.com");
  });

  it("returns null on no match", () => {
    expect(findUser(usersJson, "nobody@x.co")).toBeNull();
  });

  it("returns null on empty/missing inputs", () => {
    expect(findUser("", "a@b.co")).toBeNull();
    expect(findUser(usersJson, "")).toBeNull();
    expect(findUser(usersJson, "   ")).toBeNull();
  });

  it("returns null on bad JSON or wrong shape", () => {
    expect(findUser("{not json", "a@b.co")).toBeNull();
    expect(findUser('{"not":"array"}', "a@b.co")).toBeNull();
    expect(findUser("[]", "a@b.co")).toBeNull();
    expect(findUser('[{"email":"x"}]', "x")).toBeNull();
  });
});

describe("cookieAuth parseCookieHeader", () => {
  it("finds a cookie by name", () => {
    expect(parseCookieHeader("auth=abc.def", "auth")).toBe("abc.def");
    expect(parseCookieHeader("foo=1; auth=abc.def; bar=2", "auth")).toBe(
      "abc.def",
    );
  });

  it("trims whitespace around values", () => {
    expect(parseCookieHeader("auth=  abc.def  ", "auth")).toBe("abc.def");
  });

  it("returns null when missing", () => {
    expect(parseCookieHeader("", "auth")).toBeNull();
    expect(parseCookieHeader("foo=1; bar=2", "auth")).toBeNull();
  });
});
