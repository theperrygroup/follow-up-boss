# Manage Janus — operator user guide

This guide explains how dashboard operators use the **Manage Janus** page in the Hephaestus ISA dashboard to issue credentials for the **Janus Chrome extension** (v1.12.1) and confirm that session metrics are syncing.

**Audience:** Managers and admins who already have access to the ISA dashboard. ISAs do **not** use this page — you create keys here and send each ISA their personal sync key through your normal secure channel.

**Codename:** Hephaestus (repo) · **Dashboard:** ISA Live Transfer Dashboard on Cloudflare Pages.

---

## What you are configuring

Janus needs two values in **Settings** inside the extension:

| Setting in Janus (v1.12.1) | What it is | Same for everyone? |
|----------------------------|------------|--------------------|
| **Dashboard Webhook URL** | Where the extension POSTs session snapshots | **Yes** — one URL for the whole team |
| **Dashboard Sync Key** | Bearer token that identifies one ISA | **No** — unique per person |

The dashboard stores only a **hash** of each sync key. The full key is shown **once** when you create or rotate an agent. If you lose it, you must **rotate** to issue a new key — you cannot look it up later.

---

## Before you start

1. **Log in** to the ISA dashboard with your normal account (same login as the main dashboard, Live activity, etc.).
2. **Backend must be deployed** with Janus ingest enabled:
   - D1 migration `0020_janus_ingest.sql` applied on production.
   - Worker deployed with `/api/janus/*` and `/api/agents/*` routes.
3. **Janus extension** on the ISA’s machine should be v1.12.1 (or compatible with the same Settings field names).
4. **Production extension note:** The Janus extension must allow HTTPS requests to your dashboard host in `host_permissions`. If ISAs only have `http://127.0.0.1:8787/*`, they can sync to local dev only until the extension team ships an updated manifest for production hosts.

---

## Open the Manage Janus page

1. Go to the ISA dashboard in a browser:
   - **Production:** [https://isa-web.theperry.group](https://isa-web.theperry.group)
2. Sign in if prompted.
3. In the top navigation bar, click **Manage Janus**, or go directly to:
   - [https://isa-web.theperry.group/manage-janus](https://isa-web.theperry.group/manage-janus)

If you are not logged in, you will be redirected to the login screen. There is no separate “Janus admin” account — any user who can use the dashboard can manage Janus agents today.

---

## Page overview

The page has four main areas, top to bottom:

1. **Extension setup (all ISAs)** — Copy the shared **Dashboard Webhook URL** and read onboarding bullets.
2. **Create agent** — Register a new ISA and receive their **Dashboard Sync Key** once.
3. **Syncing today** — Quick health check: who has posted at least one snapshot today (UTC).
4. **Janus agents** — Table of all agents with search, filters, and actions (rotate, revoke, details).

Use **Refresh** (top right) after an ISA starts using Janus to update **Last seen**, **Dials today**, and **Syncing today**.

---

## Step 1 — Copy the Dashboard Webhook URL (once per team)

In **Extension setup (all ISAs)**:

1. Click **Copy** next to **Dashboard Webhook URL (recommended)**.
   - On production this is:  
     `https://isa-web.theperry.group/api/janus/sync`
   - Same-origin works because the Pages site proxies `/api/*` to the Cloudflare Worker.
2. Share that URL with every ISA (wiki, onboarding doc, or paste into a team template).

**Fallback URLs** (same endpoint, different host) if you troubleshoot routing:

| Label | URL |
|-------|-----|
| Workers.dev | `https://fub-isa-api.tpg-cloudflare.workers.dev/api/janus/sync` |
| Pages preview | `https://fub-isa-web.pages.dev/api/janus/sync` |

Every ISA pastes the **same** webhook URL into Janus → **Dashboard Webhook URL**.

---

## Step 2 — Create an agent and issue a sync key (per ISA)

Do this once for each ISA who will use Janus.

1. In **Create agent**, enter:
   - **Name** (required) — Display name, e.g. `Jane Doe`. Use the name your team will recognize in the table.
   - **Subdomain** (optional) — FUB org slug hint, e.g. `theperry2`. This is metadata only; it does not control authentication.
2. Click **Create & issue key**.
3. A **Dashboard Sync Key** dialog appears. This is the only time the full key is shown.
   - Click **Copy** and store the key in your password manager or send it to the ISA over a secure channel (not public Slack).
   - Read the warning: the key **will not be shown again**.
   - Click **I have saved this key** when you are done.

4. Send the ISA:
   - The **Dashboard Webhook URL** (from Step 1).
   - Their **Dashboard Sync Key** (from the dialog).

5. Instruct the ISA to open Janus **Settings** and paste:
   - Webhook URL → **Dashboard Webhook URL**
   - Key → **Dashboard Sync Key**

### What the ISA should see in the roster table

After they sync successfully:

- **Last seen** updates to a recent time (e.g. “5m ago”).
- **Dials today** may show a number once they have activity today.
- **Key prefix** shows the first 12 characters of their key (for support: “does your key start with `janus_…`?”). You never see the full key again in the table.

---

## Step 3 — Confirm sync is working

### On Manage Janus

1. Click **Refresh**.
2. Check **Syncing today** — the ISA’s name should appear as a chip with dial count if they have posted a snapshot **today (UTC)**.
3. In **Janus agents**, find their row:
   - **Status** = `active`
   - **Last seen** = recent
   - **Latest sync** = recent

### If nothing appears

Work through this checklist:

| Check | Action |
|-------|--------|
| Wrong or missing sync key | Create was missed — rotate key and send new plaintext to ISA |
| Wrong webhook URL | Confirm same URL as Step 1; no trailing spaces |
| Extension host permissions | Production host must be allowed in the extension build |
| Revoked agent | Row shows `revoked` — create a new agent or contact engineering |
| First sync not yet today (UTC) | **Syncing today** only lists today’s snapshots; **Last seen** can still update |

---

## Managing existing agents

### Search and filters

In **Janus agents**:

- **Active** — Current ISAs who can sync.
- **Revoked** — Disabled; extension receives `401 Unauthorized`.
- **All** — Full list.
- **Search** — Match name, agent id, key prefix, or subdomain.

### View details

1. Click **Details** on a row.
2. An expanded panel shows the latest snapshot metrics (dials, transfers, connect rate, etc.) and optional **sync history** (last 30 snapshots by timestamp).

Use this for support (“did we receive anything at 2:15 PM?”), not for editing keys.

### Rotate sync key

Use when:

- The ISA lost the key.
- You suspect the key was exposed.
- The ISA reinstalled the extension or needs a fresh credential.

1. Click **Rotate key** on the **active** row.
2. Confirm in the dialog — the **old key stops working immediately**.
3. Copy the new key from the one-time dialog.
4. Send the new key to the ISA and have them update **Dashboard Sync Key** in Janus Settings.
5. Have the ISA click **Verify connection** in Janus Settings (round-trip test) or wait for the next automatic sync (~1 minute).
6. Click **Refresh** on Manage Janus and confirm **Last seen** updates.

**Janus v1.14+ workflow note:** After rotation, the old key returns **401**. Janus shows a persistent “Sync key invalid” badge and, after **three consecutive 401s** (~3 minutes at the default cadence), a sticky toast asking for a new key. Deliver the new plaintext key within that window to avoid unnecessary operator nagging.

You cannot rotate a **revoked** agent; create a new agent instead if they return to the team.

### Revoke an agent

Use when an ISA leaves the team or should no longer send metrics.

1. Click **Revoke** on the **active** row.
2. Confirm — the agent status becomes `revoked` and all keys are invalidated.
3. Their extension will get **401** on sync until a new agent record is created.

There is no “un-revoke” button in the UI today. If someone returns, **Create agent** again with a new name or the same display name (new agent id and new key).

---

## What ISAs must not do

- **Do not** ask ISAs to open `/manage-janus` — they cannot self-generate keys.
- **Do not** share one person’s sync key with another ISA — each key maps to one agent row and one ingest identity.
- **Do not** paste sync keys into tickets or email if your policy treats them as secrets.

---

## Security and handling

- Sync keys look like: `janus_<long-random-string>`.
- The dashboard shows only **Key prefix** (first 12 characters) after creation, e.g. `janus_AbCdEfGh`, for matching during support calls.
- After **rotate**, treat the old key as dead; the ISA must update Janus immediately.
- Dashboard login uses the normal ISA dashboard cookie — protect operator accounts as you would for any admin access.

---

## Quick reference — production URLs

| Purpose | URL |
|---------|-----|
| Manage Janus page | `https://isa-web.theperry.group/manage-janus` |
| Dashboard Webhook URL (recommended) | `https://isa-web.theperry.group/api/janus/sync` |
| API (Workers.dev fallback) | `https://fub-isa-api.tpg-cloudflare.workers.dev/api/janus/sync` |

---

## Onboarding checklist (copy for new ISAs)

Use this checklist when onboarding one ISA:

- [ ] Operator: Create agent on **Manage Janus** and save sync key securely.
- [ ] Operator: Send ISA the **Dashboard Webhook URL** (team standard).
- [ ] Operator: Send ISA their **Dashboard Sync Key** (one-time, private).
- [ ] ISA: Paste both values into Janus extension Settings (v1.12.1).
- [ ] ISA: Start a session so the extension posts a snapshot (~1 minute cadence).
- [ ] Operator: **Refresh** Manage Janus — confirm **Last seen** and **Syncing today**.

---

## Related documentation

- [Webhook and Janus integration guide](webhook-and-janus-integration-guide.md) — Full FUB webhook + Janus API reference for engineers and extension authors.
- [Janus Chrome extension (technical spec)](readme-janus-extension.md) — Extension behavior and payload contract.
- [DEPLOY.md](../DEPLOY.md) — Deploying the Worker and D1 migrations (engineering).
- [ISA tags in FUB (user guide)](readme-isa-tags.md) — FUB tag semantics (separate from Janus sync).

For engineering details on auth and retention, see [`memory-bank/decisions.md`](../memory-bank/decisions.md) (2026-05-20 Janus extension ingest entry).
