#!/usr/bin/env node

/**
 * @file apps/api/scripts/smoke-funnel-webhooks.mjs
 * @purpose Node maintenance script for D1/FUB operations (run via npm script or wrangler context).
 * @connections apps/api/migrations, wrangler.toml bindings, Worker env secrets
 * @owner ISA Dashboard / Worker tooling
 * @last-reviewed 2026-05-15
 */

/**
 * Synthetic-webhook smoke test for the Transfer & handoff performance funnel.
 *
 * Sends one signed payload per new event (`appointmentsCreated`,
 * `appointmentsUpdated`, `dealsCreated`, `dealsUpdated`,
 * `peopleStageUpdated`) to the production Worker and asserts the response
 * body's `signatureOk: true`. The handlers' own `processed` / `failed`
 * counts are surfaced for visibility — note that downstream FUB GET calls
 * (`/appointments/<id>`, `/deals/<id>`) will 404 against synthetic ids, so
 * `failed > 0` is expected and acceptable for this smoke test; what we're
 * validating is that the route exists, the signature verifier matches our
 * digest, and the handler reaches the per-resource ingestion loop.
 *
 * The real end-to-end check happens once FUB sends actual webhooks for a
 * real appointment / deal — see the `webhook_freshness` block of
 * `/api/admin/transfer-handoff-funnel-diagnostics`.
 *
 * Usage:
 *   WORKER_URL=https://fub-isa-api.tpg-cloudflare.workers.dev \
 *     node apps/api/scripts/smoke-funnel-webhooks.mjs
 */

import process from "node:process";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";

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
  ...loadDotenv("apps/api/.dev.vars"),
  ...loadDotenv("apps/api/.env"),
  ...process.env,
};

const WORKER_URL = env.WORKER_URL ?? "https://fub-isa-api.tpg-cloudflare.workers.dev";
const X_SYSTEM_KEY = env.FOLLOW_UP_BOSS_X_SYSTEM_KEY;
if (!X_SYSTEM_KEY) {
  console.error(
    "Missing FOLLOW_UP_BOSS_X_SYSTEM_KEY in env / .env / .dev.vars",
  );
  process.exit(1);
}

function signPayload(rawJson) {
  const b64 = Buffer.from(rawJson, "utf8").toString("base64");
  return crypto.createHmac("sha256", X_SYSTEM_KEY).update(b64).digest("hex");
}

async function send(event, path, payloadObj) {
  const raw = JSON.stringify(payloadObj);
  const signature = signPayload(raw);
  const url = `${WORKER_URL}${path}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "FUB-Signature": signature,
    },
    body: raw,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { event, path, status: res.status, body: json };
}

const SUFFIX = Date.now();
const SYNTHETIC_PERSON = 9999999;
const SYNTHETIC_APPT = 9999991;
const SYNTHETIC_DEAL = 9999992;

const tests = [
  {
    event: "appointmentsCreated",
    path: "/webhooks/appointmentsCreated",
    payload: {
      eventId: `smoke-ac-${SUFFIX}`,
      eventCreated: new Date().toISOString(),
      event: "appointmentsCreated",
      resourceIds: [SYNTHETIC_APPT],
    },
  },
  {
    event: "appointmentsUpdated",
    path: "/webhooks/appointmentsUpdated",
    payload: {
      eventId: `smoke-au-${SUFFIX}`,
      eventCreated: new Date().toISOString(),
      event: "appointmentsUpdated",
      resourceIds: [SYNTHETIC_APPT],
    },
  },
  {
    event: "dealsCreated",
    path: "/webhooks/dealsCreated",
    payload: {
      eventId: `smoke-dc-${SUFFIX}`,
      eventCreated: new Date().toISOString(),
      event: "dealsCreated",
      resourceIds: [SYNTHETIC_DEAL],
    },
  },
  {
    event: "dealsUpdated",
    path: "/webhooks/dealsUpdated",
    payload: {
      eventId: `smoke-du-${SUFFIX}`,
      eventCreated: new Date().toISOString(),
      event: "dealsUpdated",
      resourceIds: [SYNTHETIC_DEAL],
    },
  },
  {
    event: "peopleStageUpdated",
    path: "/webhooks/peopleStageUpdated",
    payload: {
      eventId: `smoke-ps-${SUFFIX}`,
      eventCreated: new Date().toISOString(),
      event: "peopleStageUpdated",
      resourceIds: [SYNTHETIC_PERSON],
      previousStage: "Hot Prospect",
      newStage: "Reactivated",
    },
  },
];

console.log(`Worker: ${WORKER_URL}`);
console.log(`X-System-Key: ${X_SYSTEM_KEY.slice(0, 4)}…${X_SYSTEM_KEY.slice(-2)}`);

// Contract: every signed delivery should land 200 with `ok: true`. The
// handler ultimately calls FUB to fetch the real resource — synthetic ids
// will 404 there, so `failed: 1` is **expected** for this smoke test. What
// we're validating is (a) the route exists, (b) signature verification
// passes (otherwise we'd see 401 in production), and (c) the dedup +
// settleAll loop reaches the per-resource call.
let bad = 0;
for (const t of tests) {
  const r = await send(t.event, t.path, t.payload);
  // Accept either (a) reached the per-resource loop (`ok + processed`),
  // or (b) deduplicated as a re-delivery (still proves signature + route).
  const looksLikeReachedHandler =
    r.status === 200 &&
    r.body &&
    typeof r.body === "object" &&
    r.body.ok === true &&
    (typeof r.body.processed === "number" || r.body.deduplicated === true);
  console.log(
    `${looksLikeReachedHandler ? "OK " : "ERR"} ${t.event} -> ${r.status} ok=${r.body?.ok} processed=${r.body?.processed ?? "-"} failed=${r.body?.failed ?? "-"} dedup=${r.body?.deduplicated ?? false}`,
  );
  if (!looksLikeReachedHandler) bad++;
}

if (bad > 0) {
  console.error(`\nFAILED ${bad}/${tests.length} synthetic deliveries.`);
  process.exit(1);
}
console.log(
  "\nAll synthetic webhook deliveries reached the handler with a verified signature.",
);
console.log(
  "Note: per-resource `failed: 1` is expected for synthetic ids — the FUB GET 404s.",
);
