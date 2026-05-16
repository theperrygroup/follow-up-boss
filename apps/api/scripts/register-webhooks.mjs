#!/usr/bin/env node

/**
 * @file apps/api/scripts/register-webhooks.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

import process from "node:process";
import { readFileSync } from "node:fs";

const WORKER_URL = process.env.WORKER_URL;
if (!WORKER_URL) {
  console.error("WORKER_URL env var is required (e.g. https://fub-isa-api.<sub>.workers.dev).");
  process.exit(1);
}

function loadDotenv(path) {
  try {
    const text = readFileSync(path, "utf8");
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
    }
    return out;
  } catch {
    return {};
  }
}

const env = {
  ...loadDotenv(`${process.cwd()}/.dev.vars`),
  ...loadDotenv(`${process.cwd()}/.env`),
  ...process.env,
};

// FUB restricts /webhooks (list / create / delete) to account-owner API
// keys. Prefer the owner key if it's available locally so this script
// works against `apps/api/.env` without manual key swapping; fall back to
// the runtime sub-user key when an owner key isn't provided.
const apiKey = env.FOLLOW_UP_BOSS_OWNER_API_KEY ?? env.FOLLOW_UP_BOSS_API_KEY;
const apiKeyKind = env.FOLLOW_UP_BOSS_OWNER_API_KEY ? "owner" : "standard";
const xSystem = env.FOLLOW_UP_BOSS_X_SYSTEM ?? "ThePerryGroupBarry";
const xSystemKey = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;

if (!apiKey || !xSystemKey) {
  console.error(
    "Missing FUB API key (set FOLLOW_UP_BOSS_OWNER_API_KEY for owner-only webhook admin, or FOLLOW_UP_BOSS_API_KEY) and/or FOLLOW_UP_BOSS_X_SYSTEM_KEY in environment / .env / .dev.vars.",
  );
  process.exit(1);
}

const TARGET_EVENTS = [
  { event: "peopleTagsCreated", path: "/webhooks/peopleTagsCreated" },
  { event: "peopleUpdated", path: "/webhooks/peopleUpdated" },
  { event: "callsCreated", path: "/webhooks/callsCreated" },
  { event: "emailsCreated", path: "/webhooks/emailsCreated" },
  { event: "textMessagesCreated", path: "/webhooks/textMessagesCreated" },
  // Transfer & handoff performance funnel (migration 0011 + handlers-outcomes.ts):
  { event: "appointmentsCreated", path: "/webhooks/appointmentsCreated" },
  { event: "appointmentsUpdated", path: "/webhooks/appointmentsUpdated" },
  { event: "dealsCreated", path: "/webhooks/dealsCreated" },
  { event: "dealsUpdated", path: "/webhooks/dealsUpdated" },
  { event: "peopleStageUpdated", path: "/webhooks/peopleStageUpdated" },
];

function authHeader() {
  return `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
}

function headers() {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: authHeader(),
    "X-System": xSystem,
    "X-System-Key": xSystemKey,
  };
}

async function listWebhooks() {
  const res = await fetch("https://api.followupboss.com/v1/webhooks", { headers: headers() });
  if (!res.ok) throw new Error(`GET /webhooks -> ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return json.webhooks ?? [];
}

async function deleteWebhook(id) {
  const res = await fetch(`https://api.followupboss.com/v1/webhooks/${id}`, {
    method: "DELETE",
    headers: headers(),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`DELETE /webhooks/${id} -> ${res.status}: ${await res.text()}`);
  }
}

async function createWebhook(event, url) {
  const res = await fetch("https://api.followupboss.com/v1/webhooks", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ event, url }),
  });
  if (!res.ok) throw new Error(`POST /webhooks -> ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main() {
  console.log(`Target Worker: ${WORKER_URL}`);
  console.log(`FUB API key kind: ${apiKeyKind}`);
  const existing = await listWebhooks();
  console.log(`Existing webhooks: ${existing.length}`);

  for (const target of TARGET_EVENTS) {
    const desiredUrl = `${WORKER_URL}${target.path}`;
    const matches = existing.filter(
      (w) => w.event === target.event && w.url.startsWith(WORKER_URL.replace(/\/+$/, "")),
    );

    let kept = false;
    for (const m of matches) {
      if (m.url === desiredUrl && !kept) {
        console.log(`OK  ${target.event} -> ${m.url}`);
        kept = true;
        continue;
      }
      console.log(`DEL ${target.event} (stale) ${m.url}`);
      await deleteWebhook(m.id);
    }

    if (!kept) {
      const created = await createWebhook(target.event, desiredUrl);
      console.log(`NEW ${target.event} -> ${created.url} (id=${created.id})`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
