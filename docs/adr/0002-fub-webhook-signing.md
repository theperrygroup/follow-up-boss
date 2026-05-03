# ADR 0002: FUB webhook verification (`X-System-Key` + `FUB-Signature`)

**Status:** Accepted  

**Context**

Follow Up Boss signs webhook payloads with **HMAC-SHA256** using the account **X-System-Key** over **base64(rawBody)**. The signature is delivered in the **`FUB-Signature`** header. An earlier incorrect assumption used a separate `FOLLOW_UP_BOSS_WEBHOOK_SECRET`.

**Decision**

Implement verification exactly per FUB documentation in the Worker (`apps/api/src/webhooks/verify.ts` and related). **Do not** reintroduce a separate `FOLLOW_UP_BOSS_WEBHOOK_SECRET` for signing. Runtime verification uses the same system key material configured for the Worker.

**Consequences**

- Operators must ensure the key material matches the FUB account used to register webhooks.
- Rotating the system key requires coordinated Worker secret update and FUB-side expectations.
- Legacy secret name, if present in old environments, should be removed after migration.

**Related narrative:** [`memory-bank/decisions.md`](../../memory-bank/decisions.md) — search for webhook signing, `FUB-Signature`, and deprecation of `FOLLOW_UP_BOSS_WEBHOOK_SECRET`.
