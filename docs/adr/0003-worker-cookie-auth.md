# ADR 0003: Worker-side cookie auth and Cloudflare Access kill-switch

**Status:** Accepted  

**Context**

The dashboard needs authentication for `/api/*`. Options included Cloudflare Zero Trust / Access in front of the app, or application-level auth.

**Decision**

Use **Worker-side signed cookie auth** (`cookieGuard`): login routes issue an HttpOnly cookie signed with `AUTH_COOKIE_SECRET`; user records and PBKDF2 password hashes live in the `AUTH_USERS_JSON` secret. Public routes: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` registered **before** the guard.

Mirror the **kill-switch** pattern used for `accessGuard`: if `AUTH_COOKIE_SECRET` or `AUTH_USERS_JSON` is empty in production, cookie auth self-disables with a boot warning (same operational shape as Access guard). **Cloudflare Access is intentionally not used** in production configuration documented in `.cursorrules`.

**Consequences**

- Webhook routes remain outside cookie auth; they rely on signature verification instead.
- Password reset v2 is deferred to a planned design (email routing + admin CLI)—see `memory-bank/v2-password-reset-plan.md`.

**Related narrative:** [`memory-bank/decisions.md`](../../memory-bank/decisions.md) — entries for 2026-04-26 cookie auth, auth hardening, and Access guard retention.
