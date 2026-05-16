/**
 * @file apps/api/src/services/communication-volume.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import type {
  CommunicationVolumePeriod,
  CommunicationVolumeResponse,
  CommunicationVolumeRow,
} from "@fub-isa/shared/types";
import { DEFAULT_APP_TZ } from "../lib/buckets.js";
import { communicationWindowBounds } from "../lib/communication-window.js";
import { loadSettings } from "./settings.js";

export async function computeCommunicationVolume(
  env: Env,
  opts: {
    toIso: string;
    period: CommunicationVolumePeriod;
    isaIds: number[];
  },
): Promise<CommunicationVolumeResponse> {
  const appTz = env.APP_TZ || DEFAULT_APP_TZ;
  const { fromIso, toIsoExclusive, anchorDayKey } = communicationWindowBounds(
    opts.toIso,
    opts.period,
    appTz,
  );

  const settings = await loadSettings(env);
  const mult = opts.period === "week" ? 7 : 1;
  const targetsScaled = {
    calls: settings.communicationTargets.dailyCalls * mult,
    emails: settings.communicationTargets.dailyEmails * mult,
    sms: settings.communicationTargets.dailySms * mult,
  };

  let rosterSql = `SELECT fub_user_id, name FROM isas WHERE active = 1`;
  const rosterBinds: number[] = [];
  if (opts.isaIds.length > 0) {
    const ph = opts.isaIds.map(() => "?").join(",");
    rosterSql += ` AND fub_user_id IN (${ph})`;
    rosterBinds.push(...opts.isaIds);
  }
  rosterSql += ` ORDER BY name ASC`;

  const roster = await env.DB.prepare(rosterSql)
    .bind(...rosterBinds)
    .all<{ fub_user_id: number; name: string | null }>();

  const callsSql = `
    SELECT CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS uid, COUNT(*) AS n
    FROM calls c
    INNER JOIN isas i ON i.fub_user_id = CAST(json_extract(c.raw_json, '$.userId') AS INTEGER)
      AND i.active = 1
    WHERE c.is_incoming = 0
      AND c.called_at >= ? AND c.called_at < ?
    GROUP BY uid
  `;
  const callsRes = await env.DB.prepare(callsSql)
    .bind(fromIso, toIsoExclusive)
    .all<{ uid: number; n: number }>();

  const msgSql = `
    SELECT m.isa_user_id AS uid,
           SUM(CASE WHEN m.channel = 'email' THEN 1 ELSE 0 END) AS emails,
           SUM(CASE WHEN m.channel = 'sms' THEN 1 ELSE 0 END) AS sms
    FROM isa_outbound_messages m
    INNER JOIN isas i ON i.fub_user_id = m.isa_user_id AND i.active = 1
    WHERE m.occurred_at >= ? AND m.occurred_at < ?
    GROUP BY m.isa_user_id
  `;
  const msgRes = await env.DB.prepare(msgSql)
    .bind(fromIso, toIsoExclusive)
    .all<{ uid: number; emails: number | null; sms: number | null }>();

  const callMap = new Map<number, number>();
  for (const r of callsRes.results ?? []) {
    callMap.set(r.uid, r.n);
  }

  const msgMap = new Map<number, { emails: number; sms: number }>();
  for (const r of msgRes.results ?? []) {
    msgMap.set(r.uid, {
      emails: r.emails ?? 0,
      sms: r.sms ?? 0,
    });
  }

  const rows: CommunicationVolumeRow[] = (roster.results ?? []).map((ro) => {
    const uid = ro.fub_user_id;
    const m = msgMap.get(uid);
    return {
      isa_user_id: uid,
      isa_name: ro.name,
      calls_made: callMap.get(uid) ?? 0,
      emails_sent: m?.emails ?? 0,
      sms_sent: m?.sms ?? 0,
    };
  });

  let maxCalls = 1;
  let maxEmails = 1;
  let maxSms = 1;
  for (const r of rows) {
    maxCalls = Math.max(maxCalls, r.calls_made);
    maxEmails = Math.max(maxEmails, r.emails_sent);
    maxSms = Math.max(maxSms, r.sms_sent);
  }

  const gauge_max = {
    calls: targetsScaled.calls > 0 ? targetsScaled.calls : maxCalls,
    emails: targetsScaled.emails > 0 ? targetsScaled.emails : maxEmails,
    sms: targetsScaled.sms > 0 ? targetsScaled.sms : maxSms,
  };

  return {
    window: { from: fromIso, toExclusive: toIsoExclusive, anchorDayKey },
    period: opts.period,
    rows,
    targets: targetsScaled,
    gauge_max,
  };
}
