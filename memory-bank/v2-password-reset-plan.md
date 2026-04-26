# v2 Password reset flow — plan (deferred)

**Status:** Not yet implemented. v1 (signed-cookie auth, users seeded via
`AUTH_USERS_JSON` Worker secret) is the current production path. This document
is the agreed-on shape for v2 so the next session can pick it up without
re-deriving it.

**Decided:** 2026-04-26 — defer v2; ship v1 first; use Cloudflare Email Routing
**Send Email** binding when v2 is built; CLI-only admin escape hatch.

---

## 1. Why v2 changes the data model

v1 keeps users in the `AUTH_USERS_JSON` Worker secret because there are only
two of them, the secret is mutable enough via `wrangler secret put`, and it
sidesteps the bootstrap chicken-and-egg of "I need an admin to seed the first
user." That works fine for "John / Caterina with passwords I personally typed
in," but it does **not** scale to "user forgot password and resets it
themselves" — Worker secrets are not safely mutable from inside the Worker at
request time.

v2 promotes users to a D1 table, keeps the same hash format (`pbkdf2$100000$
<salt-hex>$<hash-hex>`) and the same cookie format (HMAC-SHA-256 signed
`{ email, exp, ver }`), and adds a self-service reset flow driven from a
"Forgot password?" link on the existing login screen.

## 2. Schema (migration `0005_users_and_resets.sql`)

```sql
CREATE TABLE users (
  email                 TEXT PRIMARY KEY COLLATE NOCASE,
  password_hash         TEXT NOT NULL,
  password_version      INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL,
  password_updated_at   TEXT NOT NULL,
  last_login_at         TEXT
);

CREATE TABLE password_resets (
  email           TEXT NOT NULL COLLATE NOCASE,
  token_hash      TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  used_at         TEXT,
  created_at      TEXT NOT NULL,
  request_ip      TEXT,
  PRIMARY KEY (email, token_hash)
);

CREATE INDEX idx_password_resets_expires ON password_resets (expires_at);
```

`password_version` is the new ingredient. It's an integer baked into the
auth-cookie payload (`{ email, exp, ver }`) and cross-checked on every gated
request. Bumping it on reset (or on a manual "sign out everywhere") atomically
invalidates every cookie that user holds.

`token_hash` is `SHA-256(rawToken || AUTH_COOKIE_SECRET)`. Storing the hash
(peppered with the existing cookie secret) means a D1 read leak does **not**
yield usable reset links — an attacker would also need `AUTH_COOKIE_SECRET`,
which lives only in the Worker secret store.

## 3. Bootstrap and one-way migration off `AUTH_USERS_JSON`

A one-shot migration step copies the current `AUTH_USERS_JSON` array into
`users` on first deploy of v2. After that, the JSON secret is consulted **only
if** the `users` table is empty, so the Worker can still self-recover from a
wiped D1 in the worst case — but the steady-state source of truth is D1.

Plan: keep the JSON-fallback alive for at least one full successful end-to-end
reset, then remove it in a follow-up commit. Document that removal in
`decisions.md` when it happens.

## 4. Endpoints

| Method | Path                          | Public? | Purpose                                                                        |
| ------ | ----------------------------- | ------- | ------------------------------------------------------------------------------ |
| POST   | `/api/auth/reset-request`     | yes     | Body `{ email }`. Always returns `204` (no enumeration), with equal timing.    |
| POST   | `/api/auth/reset`             | yes     | Body `{ token, newPassword }`. Validates token, updates hash, bumps version.   |
| GET    | `/api/auth/reset/check`       | yes     | Query `?token=...`. Returns `{ valid: boolean }` so the SPA can fail-fast.     |

`/api/auth/{login,logout,me}` are unchanged in shape; they consult the D1
`users` table instead of `AUTH_USERS_JSON`.

## 5. Reset flow

**Reset request (user side):**

1. User clicks "Forgot password?" on `<Login>` → small `<ResetRequest>` form
   asks for the email address.
2. SPA `POST /api/auth/reset-request { email }`. The SPA shows the same toast
   on every reply ("If that address is registered, we've sent a reset link")
   regardless of outcome.
3. Worker:
   - Looks up the row in `users`. If not found, runs a dummy `SHA-256` plus
     a `setTimeout(50)` so the response time matches.
   - Generates a 32-byte token via `crypto.getRandomValues`, base64url-encoded.
   - Inserts a `password_resets` row with
     `token_hash = SHA-256(token + AUTH_COOKIE_SECRET)`,
     `expires_at = now + 30 min`,
     `request_ip = c.req.header("CF-Connecting-IP")`.
   - Sends an email via the `AUTH_EMAIL` send_email binding with a link:
     `https://isa-web.theperry.group/reset?token=<base64url>`.
   - Returns `204` either way.

**Reset apply:**

1. User opens the email link → SPA route `/reset?token=...` mounts
   `<ResetForm>`.
2. The form first calls `GET /api/auth/reset/check?token=...` to fail-fast on
   expired/used tokens before the user types a new password.
3. User submits a new password (twice, with min-length 8, optional
   zxcvbn-style strength check — see §11 open question).
4. SPA `POST /api/auth/reset { token, newPassword }`. Worker:
   - Recomputes `token_hash`, looks up the row.
   - Rejects if `used_at IS NOT NULL` or `expires_at < now`.
   - Validates new-password rules.
   - Hashes via the existing `hashPassword` (PBKDF2-SHA-256, identical to v1).
   - Updates `users.password_hash`, sets `password_updated_at = now`,
     increments `password_version`.
   - Marks the reset row `used_at = now`.
   - Issues a fresh `auth` cookie tied to the new `password_version` so the
     user is logged in.
5. SPA redirects to `/` and the dashboard renders normally.

**Cookie-verification change in `cookieGuard`:**

Decode `{ email, exp, ver }`, then
`SELECT password_version FROM users WHERE email = ?`. If `ver` does not match,
return `401`. One extra D1 read per gated request — negligible cost given
existing endpoints all hit D1, and we can cache it in-memory for ~30 s per
Worker isolate if it ever shows up in tail latency.

## 6. Email channel — Cloudflare Send Email binding

**Decided after researching the binding:** the
`destination_address` / `allowed_destination_addresses` / no-attribute forms of
the `[[send_email]]` binding all require the destination to be a **verified
Email Routing destination address** (anti-relay protection — Cloudflare won't
let Workers be a free open-relay). For two known users that's a one-time
click-the-confirmation-link cost per address, and zero ongoing cost; it stays
inside the existing Cloudflare account; it requires no third-party vendor.

```toml
[[send_email]]
name = "AUTH_EMAIL"
allowed_destination_addresses = [
  "john@theperry.group",
  "john.barry@theperry.group",
  # add Caterina's address(es) here once decided
]
```

```ts
import { EmailMessage } from "cloudflare:email";
import { createMimeMessage } from "mimetext";

async function sendResetEmail(env: Env, to: string, token: string) {
  const link = `https://isa-web.theperry.group/reset?token=${encodeURIComponent(token)}`;
  const msg = createMimeMessage();
  msg.setSender({ name: "ISA Dashboard", addr: "noreply@theperry.group" });
  msg.setRecipient(to);
  msg.setSubject("Reset your ISA Dashboard password");
  msg.addMessage({
    contentType: "text/plain",
    data:
      `We received a request to reset the password for ${to}.\n` +
      `If you made this request, open the link below within 30 minutes:\n\n` +
      `    ${link}\n\n` +
      `If you didn't request this, ignore this email — your password won't change.\n`,
  });
  await env.AUTH_EMAIL.send(
    new EmailMessage("noreply@theperry.group", to, msg.asRaw()),
  );
}
```

**Pivot trigger:** if/when we want to email someone whose address is **not**
already on the verification list (or we can't justify asking new hires to
click a Cloudflare email before they can log in), swap to **Resend** behind
the same `sendResetEmail()` helper. Resend's free tier (3000/month) is
multiples of any volume we'd reach, and the cutover is one file. Document the
flip in `decisions.md` if it happens.

## 7. Defenses

| Threat                                  | Mitigation                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Email enumeration via reset request     | Always return `204` with equal timing (real and dummy SHA-256 paths).                                       |
| Token guessing                          | 256 bits of entropy from `crypto.getRandomValues`, base64url-encoded. Effectively unguessable.              |
| DB read → reset link forgery            | Store `SHA-256(token + AUTH_COOKIE_SECRET)`, not the raw token. Pepper makes a DB-only leak unusable.       |
| Token replay                            | `used_at` flag flipped at apply time; verify is `WHERE used_at IS NULL AND expires_at > now`.               |
| Time-window abuse                       | 30-minute TTL. A nightly cron (folded into the existing minute sweep) deletes rows older than 7 days.       |
| Reset spam (rate)                       | Per-email cooldown: reject `reset-request` if any unused row exists for that email with `created_at` in the |
|                                         | last 60 seconds. Optional per-IP soft cap (5/hour) via Workers KV with TTL.                                 |
| Stolen session after password change    | `password_version` in cookie payload + DB cross-check on every gated request.                               |
| Email link leaked over IM / screenshot  | 30-min TTL + single-use + `password_version` bump after apply means even a leaked-after-use link is inert.  |
| CSRF on apply                           | `SameSite=Lax` cookie + `POST` JSON body with `Content-Type: application/json` is sufficient for our shape; |
|                                         | optional explicit `Origin` check if we want to be paranoid.                                                 |

## 8. UX

- Login page gets a small `Forgot password?` link below the password input.
- It opens a passive view (or a modal — TBD) with an email field and a single
  submit button. Success state is "If that address is registered, check your
  email."
- Reset email body is plain text (sample in §6).
- `/reset` page is a single form: new password, confirm password, submit. On
  success, redirect to `/` (the dashboard, since the cookie is reissued in
  the response).

## 9. Admin escape hatch — CLI-only

`apps/api/scripts/admin-reset.mjs` (and a sibling `admin-add-user.mjs` for
provisioning) are Node scripts that go straight to D1 via wrangler.

```text
$ node apps/api/scripts/admin-reset.mjs caterina@theperry.group
New password: ********
Confirm:      ********
Updating users.password_hash for caterina@theperry.group on D1 'fub-isa' (remote)…
Bumping password_version 3 → 4 (this logs out any existing sessions).
Done.
```

Implementation:
1. Read email from `argv[2]`.
2. Prompt twice for new password (no echo).
3. Hash via the same `pbkdf2$100000$<salt>$<hash>` format the Worker uses
   (copy `hashPassword` from `apps/api/scripts/hash-password.mjs`).
4. Generate a `.sql` file (parameterized, not interpolated, to avoid quoting
   bugs on emails containing apostrophes).
5. Run `npx wrangler d1 execute fub-isa --remote --file=<tmp>` with binding
   parameters.
6. The `password_version + 1` bump doubles as "log out everywhere": every
   `auth` cookie issued before this moment carries the old `ver` and
   `cookieGuard` rejects them.

**Why CLI not HTTP endpoint:**

| Concern                | CLI                                                  | HTTP `POST /api/admin/reset`                            |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| Attack surface         | None. No new Worker route.                           | New endpoint to probe; new auth scheme to debug.        |
| New secret             | None. Wrangler auth + repo access already exist.     | `ADMIN_API_KEY` to mint, store, leak-proof.             |
| Works during outages   | Bypasses the Worker entirely; goes straight to D1.   | Useless if the Worker itself is in a bad state.         |
| Mobile triage          | Needs shell access (laptop, iPad with Termius, etc.) | Phone-friendly (curl).                                  |
| Audit trail            | Wrangler logs the `d1 execute` call.                 | Server-side log + stronger structured trail.            |

For the two-user system we have, the CLI wins. Revisit if the user count
grows past five or if mobile-first password resets become a real requirement.

**When you'd run it:**
- New user provisioning before v2 ever ships (also the v1 setup pattern today).
- User can't reach their email and is locked out.
- Suspected session compromise — bump version, kill all cookies in one shot.
- Cloudflare Email Routing or chosen email provider is having an outage.
- Testing the new-password path without spamming yourself.

## 10. Effort estimate

| Step                                                                                  | Estimate    |
| ------------------------------------------------------------------------------------- | ----------- |
| Migration `0005_users_and_resets.sql` + bootstrap from `AUTH_USERS_JSON`              | 1 h         |
| `Db.findUser` / `Db.upsertUser` / `Db.markPasswordReset` in `apps/api/src/services/d1.ts` | 1.5 h   |
| `reset-request`, `reset/check`, `reset` handlers + dummy-timing path                  | 2 h         |
| Cloudflare Email Routing send binding + per-recipient verification                    | 1 h (mostly waiting on click-to-confirm) |
| `password_version` plumbed into cookie + `cookieGuard` + invalidation                 | 1 h         |
| SPA: `<ResetRequest>`, `<ResetForm>`, `Forgot password?` link, route plumbing         | 2-3 h       |
| Vitest cases (token round-trip, expiry, single-use, version mismatch, dummy timing)   | 1.5 h       |
| `admin-reset.mjs` + `admin-add-user.mjs` CLIs                                         | 1 h         |
| Memory bank entries + `.cursorrules` Auth section update                              | 30 min      |
| **Total**                                                                             | **~11-13 h**|

## 11. Open questions to resolve when v2 starts

1. **Auto-login on reset success vs. force re-login?** Auto-login is friendlier;
   explicit re-login is one extra defense if the reset email lands somewhere
   it shouldn't. _Lean: auto-login._
2. **Password policy:** just `length >= 8`, or a strength meter? `zxcvbn` adds
   ~80 KB to the bundle. _Lean: min-length only for v2; revisit if real users
   pick weak passwords._
3. **Per-IP rate limit storage:** Workers KV (paid above 100k/day, our volume
   is microscopic) or another tiny D1 table? _Lean: per-email D1 cooldown is
   sufficient for our scale; skip per-IP unless we see abuse._
4. **Migration cutover:** keep `AUTH_USERS_JSON` as an indefinite fallback, or
   remove it after one successful end-to-end reset? _Lean: remove after one
   successful reset, document in `decisions.md`._
5. **Send-email binding pivot trigger:** how big does the user list get before
   we swap to Resend? _Lean: pivot when adding a user requires asking a
   third-party email address to click a Cloudflare confirmation link, i.e.
   the first time we add anyone outside `theperry.group`._
6. **Sessions counter scope:** does `password_version` also bump on logout, or
   only on reset? _Lean: only on reset; logout just clears the cookie locally._

## 12. What this plan does NOT change

- The cookie format (`base64url-payload.hex-mac`) is unchanged. Existing
  cookies issued by v1 will continue to validate after the v2 deploy because
  they don't carry a `ver` claim — `cookieGuard` should treat absent `ver` as
  `ver = 1` and bump on first reset.
- The `AUTH_COOKIE_SECRET` stays exactly the same Worker secret. Rotating it
  is an unrelated concern (would invalidate all cookies but not change auth
  shape).
- `accessGuard` stays in code as the long-deferred kill-switch. v2 does not
  remove it.
- Webhook signature verification on `/webhooks/*` is independent and untouched.

## 13. Cross-references

- 2026-04-26 decisions entry: "Worker-side signed-cookie auth chosen over
  Cloudflare Access (Plan B)" — establishes v1.
- 2026-04-26 decisions entry: "v2 password reset deferred; Cloudflare Send
  Email binding chosen over Resend; CLI-only admin escape hatch" — points
  back to this file.
- `apps/api/src/lib/cookieAuth.ts` — v1 implementation that v2 extends.
- `apps/api/scripts/hash-password.mjs` — the exact hash format v2's
  `admin-reset.mjs` must match byte-for-byte.
