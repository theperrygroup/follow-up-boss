/**
 * @file apps/api/src/routes/manager.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import { Hono } from "hono";
import type { AppContext, Env } from "../env.js";
import { bucketKey, DEFAULT_APP_TZ, enumerateBuckets } from "../lib/buckets.js";
import {
  communicationWindowBounds,
  findLocalDayStartIso,
} from "../lib/communication-window.js";
import { messageFromUnknown } from "../lib/errors.js";
import { loadSettings } from "../services/settings.js";

export const managerRoute = new Hono<AppContext>();

/** Outbound call predicate (legacy rows use is_incoming only). */
const SQL_OUTBOUND_CALL =
  "(c.call_type = 'outbound' OR (c.call_type IS NULL AND c.is_incoming = 0))";

const SQL_CALL_TS = "COALESCE(c.created_at, c.called_at)";

/** Caller must be an active ISA (same attribution as leaderboard / channels). */
const SQL_CALLS_FROM_ACTIVE_ISA = `calls c
  INNER JOIN isas i ON i.fub_user_id = CAST(json_extract(c.raw_json, '$.userId') AS INTEGER)
    AND i.active = 1`;

function parseSpeedLeadsSmartListId(env: Env): number | null {
  const raw = env.SPEED_LEADS_SMART_LIST_ID?.trim();
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseSpeedLeadsMaxAgeDays(env: Env): number {
  const raw = env.SPEED_LEADS_MAX_AGE_DAYS?.trim();
  if (!raw) return 3;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 ? n : 3;
}

/** FROM leads + optional INNER JOIN for smart-list cohort. */
function speedLeadsFromClause(listId: number | null): string {
  if (listId == null) return "FROM leads";
  return `FROM leads
       INNER JOIN speed_leads_list_members m ON m.fub_person_id = leads.fub_person_id
         AND m.list_id = ?`;
}

function parseDayKey(dayKey: string): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(dayKey);
  if (!m) throw new TypeError(`manager: bad dayKey ${dayKey}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function addWallDays(y: number, mo: number, d: number, deltaDays: number): {
  y: number;
  m: number;
  d: number;
} {
  const x = new Date(Date.UTC(y, mo - 1, d + deltaDays));
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() };
}

function yesterdayWindow(
  nowIso: string,
  appTz: string,
): { fromIso: string; toIsoExclusive: string } {
  const today = communicationWindowBounds(nowIso, "day", appTz);
  const parts = parseDayKey(bucketKey(nowIso, "day", appTz));
  const prev = addWallDays(parts.y, parts.m, parts.d, -1);
  const fromIso = findLocalDayStartIso(prev.y, prev.m, prev.d, appTz);
  return { fromIso, toIsoExclusive: today.fromIso };
}

function todayUnixRange(nowIso: string, appTz: string): {
  startUnix: number;
  endExclusiveUnix: number;
} {
  const { fromIso, toIsoExclusive } = communicationWindowBounds(nowIso, "day", appTz);
  return {
    startUnix: Math.floor(Date.parse(fromIso) / 1000),
    endExclusiveUnix: Math.floor(Date.parse(toIsoExclusive) / 1000),
  };
}

function workHourBuckets(nowIso: string, appTz: string): string[] {
  const { fromIso, toIsoExclusive } = communicationWindowBounds(nowIso, "day", appTz);
  const keys = enumerateBuckets(fromIso, toIsoExclusive, "hour", appTz);
  return keys.filter((k) => {
    const seg = k.split("T")[1];
    const hh = seg ? Number.parseInt(seg.slice(0, 2), 10) : NaN;
    return Number.isFinite(hh) && hh >= 8 && hh <= 18;
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 0–1 rates for JSON (four decimal places). */
function rate4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

managerRoute.get("/overview", async (c) => {
  try {
    const settings = await loadSettings(c.env);
    const minConvDur = Math.max(0, Math.floor(settings.minCallDurationSeconds));
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const yest = yesterdayWindow(nowIso, appTz);
    const { startUnix: todayStartUx, endExclusiveUnix: todayEndUx } = todayUnixRange(
      nowIso,
      appTz,
    );

    const bindToday = [today.fromIso, today.toIsoExclusive];
    const bindYest = [yest.fromIso, yest.toIsoExclusive];

    const dialsRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(...bindToday)
      .first<{ n: number }>();

    const dialsYesterdayRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(...bindYest)
      .first<{ n: number }>();

    const convRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND COALESCE(c.duration, c.duration_seconds, 0) >= ?
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(minConvDur, ...bindToday)
      .first<{ n: number }>();

    const transfersRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM transfer_events te
       INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
       WHERE te.transferred_at >= ? AND te.transferred_at < ?`,
    )
      .bind(...bindToday)
      .first<{ n: number }>();

    const talkRow = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(COALESCE(c.duration, c.duration_seconds, 0)), 0) AS s
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(...bindToday)
      .first<{ s: number }>();

    const speedListId = parseSpeedLeadsSmartListId(c.env);
    const speedMaxAgeDays = parseSpeedLeadsMaxAgeDays(c.env);
    const nowUx = Math.floor(Date.now() / 1000);
    const cohortLowerUx = Math.max(
      todayStartUx,
      nowUx - speedMaxAgeDays * 86_400,
    );

    const speedSql = `SELECT AVG(
         CASE WHEN leads.first_call_time IS NOT NULL
           THEN CAST(leads.first_call_time AS REAL) - leads.fub_created_at
         END
       ) AS avg_delta
       ${speedLeadsFromClause(speedListId)}
       WHERE leads.fub_created_at IS NOT NULL
         AND leads.fub_created_at >= ?
         AND leads.fub_created_at < ?`;

    const speedBinds =
      speedListId != null
        ? [speedListId, cohortLowerUx, todayEndUx]
        : [cohortLowerUx, todayEndUx];

    const speedRow = await c.env.DB.prepare(speedSql)
      .bind(...speedBinds)
      .first<{ avg_delta: number | null }>();

    const dials = dialsRow?.n ?? 0;
    const conversations = convRow?.n ?? 0;
    const transfers = transfersRow?.n ?? 0;
    const dials_yesterday = dialsYesterdayRow?.n ?? 0;

    return c.json({
      dials,
      dials_yesterday,
      conversations,
      transfers,
      speed_to_lead_seconds_avg:
        speedRow?.avg_delta != null && Number.isFinite(speedRow.avg_delta)
          ? speedRow.avg_delta
          : null,
      total_talk_time_seconds: talkRow?.s ?? 0,
      connect_rate_percent:
        dials > 0 ? round1((100 * conversations) / dials) : null,
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
      app_tz: appTz,
      speed_leads_smart_list_id: speedListId,
      speed_leads_max_age_days: speedMaxAgeDays,
      speed_leads_list_filter_active: speedListId != null,
    });
  } catch (err) {
    console.error("manager/overview", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

const SPEED_TO_LEAD_DETAIL_LIMIT = 500;

managerRoute.get("/speed-to-lead-detail", async (c) => {
  try {
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const { startUnix: todayStartUx, endExclusiveUnix: todayEndUx } = todayUnixRange(
      nowIso,
      appTz,
    );

    const speedListId = parseSpeedLeadsSmartListId(c.env);
    const speedMaxAgeDays = parseSpeedLeadsMaxAgeDays(c.env);
    const nowUx = Math.floor(Date.now() / 1000);
    const cohortLowerUx = Math.max(
      todayStartUx,
      nowUx - speedMaxAgeDays * 86_400,
    );

    const detailSql = `SELECT leads.fub_person_id,
              leads.phone,
              leads.email,
              leads.fub_created_at AS created_at_unix,
              leads.first_call_time AS first_call_unix,
              CASE WHEN leads.first_call_time IS NOT NULL
                THEN leads.first_call_time - leads.fub_created_at
              END AS response_seconds
       ${speedLeadsFromClause(speedListId)}
       WHERE leads.fub_created_at IS NOT NULL
         AND leads.fub_created_at >= ?
         AND leads.fub_created_at < ?
       ORDER BY leads.fub_created_at ASC
       LIMIT ?`;

    const detailBinds =
      speedListId != null
        ? [
            speedListId,
            cohortLowerUx,
            todayEndUx,
            SPEED_TO_LEAD_DETAIL_LIMIT + 1,
          ]
        : [cohortLowerUx, todayEndUx, SPEED_TO_LEAD_DETAIL_LIMIT + 1];

    const q = await c.env.DB.prepare(detailSql).bind(...detailBinds)
      .all<{
        fub_person_id: number;
        phone: string | null;
        email: string | null;
        created_at_unix: number;
        first_call_unix: number | null;
        response_seconds: number | null;
      }>();

    const batch = q.results ?? [];
    const truncated = batch.length > SPEED_TO_LEAD_DETAIL_LIMIT;
    const rows = truncated ? batch.slice(0, SPEED_TO_LEAD_DETAIL_LIMIT) : batch;

    return c.json({
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
      app_tz: appTz,
      truncated,
      speed_leads_smart_list_id: speedListId,
      speed_leads_max_age_days: speedMaxAgeDays,
      speed_leads_list_filter_active: speedListId != null,
      rows: rows.map((r) => ({
        fub_person_id: r.fub_person_id,
        phone: r.phone,
        email: r.email,
        created_at_unix: r.created_at_unix,
        first_call_unix: r.first_call_unix ?? null,
        response_seconds:
          r.response_seconds != null && Number.isFinite(r.response_seconds)
            ? r.response_seconds
            : null,
      })),
    });
  } catch (err) {
    console.error("manager/speed-to-lead-detail", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

managerRoute.get("/leaderboard", async (c) => {
  try {
    const settings = await loadSettings(c.env);
    const minConvDur = Math.max(0, Math.floor(settings.minCallDurationSeconds));
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const bind = [today.fromIso, today.toIsoExclusive];

    const callAgg = await c.env.DB.prepare(
      `SELECT CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS isa_id,
              COUNT(*) AS dials,
              SUM(CASE WHEN COALESCE(c.duration, c.duration_seconds, 0) >= ? THEN 1 ELSE 0 END) AS conversations,
              SUM(COALESCE(c.duration, c.duration_seconds, 0)) AS talk_seconds,
              MAX(${SQL_CALL_TS}) AS last_call
       FROM calls c
       INNER JOIN isas i ON i.fub_user_id = CAST(json_extract(c.raw_json, '$.userId') AS INTEGER)
         AND i.active = 1
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
       GROUP BY isa_id
       HAVING isa_id IS NOT NULL`,
    )
      .bind(minConvDur, ...bind)
      .all<{
        isa_id: number;
        dials: number;
        conversations: number;
        talk_seconds: number;
        last_call: string | null;
      }>();

    const teAgg = await c.env.DB.prepare(
      `SELECT te.isa_user_id AS isa_id,
              COUNT(*) AS transfers,
              MAX(te.transferred_at) AS last_te
       FROM transfer_events te
       INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
       WHERE te.isa_user_id IS NOT NULL
         AND te.transferred_at >= ? AND te.transferred_at < ?
       GROUP BY te.isa_user_id`,
    )
      .bind(...bind)
      .all<{ isa_id: number; transfers: number; last_te: string | null }>();

    const msgAgg = await c.env.DB.prepare(
      `SELECT m.isa_user_id AS isa_id,
              MAX(m.occurred_at) AS last_msg
       FROM isa_outbound_messages m
       INNER JOIN isas i ON i.fub_user_id = m.isa_user_id AND i.active = 1
       WHERE m.occurred_at >= ? AND m.occurred_at < ?
       GROUP BY m.isa_user_id`,
    )
      .bind(...bind)
      .all<{ isa_id: number; last_msg: string | null }>();

    const roster = await c.env.DB.prepare(
      `SELECT fub_user_id, name FROM isas WHERE active = 1 ORDER BY name ASC LIMIT 100`,
    ).all<{ fub_user_id: number; name: string | null }>();

    const callMap = new Map((callAgg.results ?? []).map((r) => [r.isa_id, r]));
    const teMap = new Map((teAgg.results ?? []).map((r) => [r.isa_id, r]));
    const msgMap = new Map((msgAgg.results ?? []).map((r) => [r.isa_id, r]));

    type Row = {
      isa_id: number;
      name: string | null;
      dials: number;
      conversations: number;
      transfers: number;
      talk_time_seconds: number;
      connect_rate: number;
      transfer_rate: number;
      last_activity_at: string | null;
    };

    const rows: Row[] = [];
    for (const ro of roster.results ?? []) {
      const id = ro.fub_user_id;
      const ca = callMap.get(id);
      const te = teMap.get(id);
      const mg = msgMap.get(id);
      const dials = ca?.dials ?? 0;
      const conversations = ca?.conversations ?? 0;
      const transfers = te?.transfers ?? 0;
      const talk_time_seconds = ca?.talk_seconds ?? 0;
      const connect_rate =
        dials > 0 ? round1(conversations / dials) : 0;
      const transfer_rate =
        conversations > 0 ? round1(transfers / conversations) : 0;
      const candidates = [ca?.last_call, te?.last_te, mg?.last_msg].filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      );
      const last_activity_at =
        candidates.length === 0
          ? null
          : candidates.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[0] ?? null;

      rows.push({
        isa_id: id,
        name: ro.name,
        dials,
        conversations,
        transfers,
        talk_time_seconds,
        connect_rate,
        transfer_rate,
        last_activity_at,
      });
    }

    rows.sort((a, b) => {
      if (b.transfers !== a.transfers) return b.transfers - a.transfers;
      if (b.connect_rate !== a.connect_rate) return b.connect_rate - a.connect_rate;
      return (a.name ?? "").localeCompare(b.name ?? "");
    });

    return c.json({
      rows: rows.slice(0, 50),
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
    });
  } catch (err) {
    console.error("manager/leaderboard", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

managerRoute.get("/funnel", async (c) => {
  try {
    const settings = await loadSettings(c.env);
    const minConvDur = Math.max(0, Math.floor(settings.minCallDurationSeconds));
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const { startUnix: todayStartUx, endExclusiveUnix: todayEndUx } = todayUnixRange(
      nowIso,
      appTz,
    );
    const bind = [today.fromIso, today.toIsoExclusive];

    const dialed = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT c.fub_person_id) AS n
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const conversations = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       WHERE ${SQL_OUTBOUND_CALL}
         AND COALESCE(c.duration, c.duration_seconds, 0) >= ?
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?`,
    )
      .bind(minConvDur, ...bind)
      .first<{ n: number }>();

    const transfers = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM transfer_events te
       INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
       WHERE te.transferred_at >= ? AND te.transferred_at < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const stageAdv = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT fub_person_id) AS n
       FROM lead_stage_events
       WHERE occurred_at >= ? AND occurred_at < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const apptSet = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM fub_appointments
       WHERE created_at >= ? AND created_at < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const apptShow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM appointment_attendance
       WHERE showed = 1
         AND inferred_at IS NOT NULL
         AND inferred_at >= ? AND inferred_at < ?`,
    )
      .bind(todayStartUx, todayEndUx)
      .first<{ n: number }>();

    const n1 = dialed?.n ?? 0;
    const n2 = conversations?.n ?? 0;
    const n3 = transfers?.n ?? 0;
    const n4 = stageAdv?.n ?? 0;
    const infoSet = apptSet?.n ?? 0;
    const infoShow = apptShow?.n ?? 0;

    function pct(num: number, den: number): number | null {
      if (den <= 0) return null;
      return round1((100 * num) / den);
    }

    return c.json({
      primary: [
        {
          key: "new_leads_dialed",
          count: n1,
          pct_to_next: pct(n2, n1),
        },
        {
          key: "conversations",
          count: n2,
          pct_to_next: pct(n3, n2),
        },
        {
          key: "transfers",
          count: n3,
          pct_to_next: pct(n4, n3),
        },
        {
          key: "stage_advanced",
          count: n4,
          pct_to_next: null,
        },
      ],
      informational: [
        { key: "appointments_set", count: infoSet },
        { key: "appointments_showed", count: infoShow },
      ],
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
    });
  } catch (err) {
    console.error("manager/funnel", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

managerRoute.get("/channels", async (c) => {
  try {
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const bind = [today.fromIso, today.toIsoExclusive];

    const outboundDirection =
      "(m.direction IS NULL OR m.direction = 'outbound' OR m.direction = '')";

    const callsByIsa = await c.env.DB.prepare(
      `SELECT CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS isa_id,
              COUNT(*) AS n
       FROM calls c
       INNER JOIN isas i ON i.fub_user_id = CAST(json_extract(c.raw_json, '$.userId') AS INTEGER)
         AND i.active = 1
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
       GROUP BY isa_id
       HAVING isa_id IS NOT NULL`,
    )
      .bind(...bind)
      .all<{ isa_id: number; n: number }>();

    const smsByIsa = await c.env.DB.prepare(
      `SELECT m.isa_user_id AS isa_id, COUNT(*) AS n
       FROM isa_outbound_messages m
       INNER JOIN isas i ON i.fub_user_id = m.isa_user_id AND i.active = 1
       WHERE m.channel = 'sms'
         AND ${outboundDirection}
         AND m.occurred_at >= ? AND m.occurred_at < ?
       GROUP BY m.isa_user_id`,
    )
      .bind(...bind)
      .all<{ isa_id: number; n: number }>();

    const emailByIsa = await c.env.DB.prepare(
      `SELECT m.isa_user_id AS isa_id, COUNT(*) AS n
       FROM isa_outbound_messages m
       INNER JOIN isas i ON i.fub_user_id = m.isa_user_id AND i.active = 1
       WHERE m.channel = 'email'
         AND ${outboundDirection}
         AND m.occurred_at >= ? AND m.occurred_at < ?
       GROUP BY m.isa_user_id`,
    )
      .bind(...bind)
      .all<{ isa_id: number; n: number }>();

    const inboundSms = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM isa_outbound_messages m
       WHERE m.channel = 'sms'
         AND m.direction = 'inbound'
         AND m.occurred_at >= ? AND m.occurred_at < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const outboundSms = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM isa_outbound_messages m
       WHERE m.channel = 'sms'
         AND (m.direction IS NULL OR m.direction = 'outbound' OR m.direction = '')
         AND m.occurred_at >= ? AND m.occurred_at < ?`,
    )
      .bind(...bind)
      .first<{ n: number }>();

    const roster = await c.env.DB.prepare(
      `SELECT fub_user_id, name FROM isas WHERE active = 1 ORDER BY name ASC LIMIT 100`,
    ).all<{ fub_user_id: number; name: string | null }>();

    const cMap = new Map((callsByIsa.results ?? []).map((r) => [r.isa_id, r.n]));
    const sMap = new Map((smsByIsa.results ?? []).map((r) => [r.isa_id, r.n]));
    const eMap = new Map((emailByIsa.results ?? []).map((r) => [r.isa_id, r.n]));

    const rows: Array<{
      isa_id: number;
      name: string | null;
      calls: number;
      sms: number;
      email: number;
    }> = [];

    for (const ro of roster.results ?? []) {
      const id = ro.fub_user_id;
      const calls = cMap.get(id) ?? 0;
      const sms = sMap.get(id) ?? 0;
      const email = eMap.get(id) ?? 0;
      if (calls === 0 && sms === 0 && email === 0) continue;
      rows.push({ isa_id: id, name: ro.name, calls, sms, email });
    }

    rows.sort((a, b) => b.calls + b.sms + b.email - (a.calls + a.sms + a.email));

    const ob = outboundSms?.n ?? 0;
    const ib = inboundSms?.n ?? 0;
    const payload: Record<string, unknown> = {
      rows: rows.slice(0, 50),
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
    };
    if (ib > 0) {
      payload.team_sms_response_rate = ob > 0 ? round1(ib / ob) : null;
    }

    return c.json(payload);
  } catch (err) {
    console.error("manager/channels", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

managerRoute.get("/hourly", async (c) => {
  try {
    const settings = await loadSettings(c.env);
    const minConvDur = Math.max(0, Math.floor(settings.minCallDurationSeconds));
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const workKeys = workHourBuckets(nowIso, appTz);
    const isaParam = c.req.query("isa_id");
    const isaId =
      isaParam != null && isaParam !== ""
        ? Number.parseInt(isaParam, 10)
        : null;
    const isaOk = isaId != null && Number.isFinite(isaId);

    if (workKeys.length === 0) {
      return c.json({
        hours: [],
        source: "empty",
        window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
      });
    }

    const minB = workKeys[0]!;
    const maxB = workKeys[workKeys.length - 1]!;

    const stored = await c.env.DB.prepare(
      `SELECT hour_bucket, isa_id, dials, conversations, transfers, talk_time_seconds
       FROM hourly_stats
       WHERE hour_bucket >= ? AND hour_bucket <= ?
         AND (${isaOk ? "isa_id = ?" : "1 = 1"})
       ORDER BY hour_bucket ASC, isa_id ASC
       LIMIT 500`,
    )
      .bind(...(isaOk ? [minB, maxB, isaId!] : [minB, maxB]))
      .all<{
        hour_bucket: string;
        isa_id: number;
        dials: number;
        conversations: number;
        transfers: number;
        talk_time_seconds: number;
      }>();

    const hasRows = (stored.results ?? []).length > 0;

    type HourRow = {
      hour_bucket: string;
      dials: number;
      conversations: number;
      transfers: number;
      talk_time_seconds: number;
    };

    let hours: HourRow[];
    let source: string;

    if (hasRows) {
      source = "hourly_stats";
      const byBucket = new Map<string, HourRow>();
      for (const k of workKeys) {
        byBucket.set(k, {
          hour_bucket: k,
          dials: 0,
          conversations: 0,
          transfers: 0,
          talk_time_seconds: 0,
        });
      }
      for (const r of stored.results ?? []) {
        if (isaOk && r.isa_id !== isaId) continue;
        const row = byBucket.get(r.hour_bucket);
        if (!row) continue;
        row.dials += r.dials ?? 0;
        row.conversations += r.conversations ?? 0;
        row.transfers += r.transfers ?? 0;
        row.talk_time_seconds += r.talk_time_seconds ?? 0;
      }
      hours = workKeys.map((k) => byBucket.get(k)!);
    } else {
      source = "calls_fallback";
      const byBucket = new Map<string, HourRow>();
      for (const k of workKeys) {
        byBucket.set(k, {
          hour_bucket: k,
          dials: 0,
          conversations: 0,
          transfers: 0,
          talk_time_seconds: 0,
        });
      }

      let callSql = `
        SELECT COALESCE(c.created_at, c.called_at) AS ts,
               CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) AS uid,
               COALESCE(c.duration, c.duration_seconds, 0) AS dur
        FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
        WHERE ${SQL_OUTBOUND_CALL}
          AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
      `;
      const callBinds: (string | number)[] = [today.fromIso, today.toIsoExclusive];
      if (isaOk) {
        callSql += ` AND CAST(json_extract(c.raw_json, '$.userId') AS INTEGER) = ?`;
        callBinds.push(isaId!);
      }
      callSql += ` LIMIT 10000`;

      const callRows = await c.env.DB.prepare(callSql)
        .bind(...callBinds)
        .all<{ ts: string; uid: number | null; dur: number }>();

      for (const r of callRows.results ?? []) {
        if (!r.ts || r.uid == null) continue;
        const key = bucketKey(r.ts, "hour", appTz);
        const row = byBucket.get(key);
        if (!row) continue;
        row.dials += 1;
        if ((r.dur ?? 0) >= minConvDur) row.conversations += 1;
        row.talk_time_seconds += r.dur ?? 0;
      }

      let teSql = `
        SELECT te.transferred_at AS ts, te.isa_user_id AS uid
        FROM transfer_events te
        INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
        WHERE te.transferred_at >= ? AND te.transferred_at < ?
      `;
      const teBinds: (string | number)[] = [today.fromIso, today.toIsoExclusive];
      if (isaOk) {
        teSql += ` AND isa_user_id = ?`;
        teBinds.push(isaId!);
      }
      teSql += ` LIMIT 5000`;

      const teRows = await c.env.DB.prepare(teSql)
        .bind(...teBinds)
        .all<{ ts: string; uid: number }>();

      for (const r of teRows.results ?? []) {
        const key = bucketKey(r.ts, "hour", appTz);
        const row = byBucket.get(key);
        if (!row) continue;
        row.transfers += 1;
      }

      hours = workKeys.map((k) => byBucket.get(k)!);
    }

    return c.json({
      hours,
      source,
      isa_id: isaOk ? isaId : null,
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
    });
  } catch (err) {
    console.error("manager/hourly", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

managerRoute.get("/sources", async (c) => {
  try {
    const settings = await loadSettings(c.env);
    const minConvDur = Math.max(0, Math.floor(settings.minCallDurationSeconds));
    const appTz = c.env.APP_TZ || DEFAULT_APP_TZ;
    const nowIso = new Date().toISOString();
    const today = communicationWindowBounds(nowIso, "day", appTz);
    const bind = [today.fromIso, today.toIsoExclusive];

    const dialRows = await c.env.DB.prepare(
      `SELECT TRIM(l.source) AS source, COUNT(*) AS n
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       INNER JOIN leads l ON l.fub_person_id = c.fub_person_id
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
         AND l.source IS NOT NULL AND TRIM(l.source) != ''
       GROUP BY TRIM(l.source)
       ORDER BY n DESC
       LIMIT 100`,
    )
      .bind(...bind)
      .all<{ source: string; n: number }>();

    const convRows = await c.env.DB.prepare(
      `SELECT TRIM(l.source) AS source, COUNT(*) AS n
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       INNER JOIN leads l ON l.fub_person_id = c.fub_person_id
       WHERE ${SQL_OUTBOUND_CALL}
         AND COALESCE(c.duration, c.duration_seconds, 0) >= ?
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
         AND l.source IS NOT NULL AND TRIM(l.source) != ''
       GROUP BY TRIM(l.source)
       LIMIT 100`,
    )
      .bind(minConvDur, ...bind)
      .all<{ source: string; n: number }>();

    const xferRows = await c.env.DB.prepare(
      `SELECT TRIM(l.source) AS source, COUNT(*) AS n
       FROM transfer_events te
       INNER JOIN isas i ON i.fub_user_id = te.isa_user_id AND i.active = 1
       INNER JOIN leads l ON l.fub_person_id = te.fub_person_id
       WHERE te.transferred_at >= ? AND te.transferred_at < ?
         AND l.source IS NOT NULL AND TRIM(l.source) != ''
       GROUP BY TRIM(l.source)
       LIMIT 100`,
    )
      .bind(...bind)
      .all<{ source: string; n: number }>();

    const talkRows = await c.env.DB.prepare(
      `SELECT TRIM(l.source) AS source,
              SUM(COALESCE(c.duration, c.duration_seconds, 0)) AS talk_time_seconds
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       INNER JOIN leads l ON l.fub_person_id = c.fub_person_id
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
         AND l.source IS NOT NULL AND TRIM(l.source) != ''
       GROUP BY TRIM(l.source)
       LIMIT 100`,
    )
      .bind(...bind)
      .all<{ source: string; talk_time_seconds: number }>();

    const uniqueRows = await c.env.DB.prepare(
      `SELECT TRIM(l.source) AS source, COUNT(DISTINCT c.fub_person_id) AS n
       FROM ${SQL_CALLS_FROM_ACTIVE_ISA}
       INNER JOIN leads l ON l.fub_person_id = c.fub_person_id
       WHERE ${SQL_OUTBOUND_CALL}
         AND ${SQL_CALL_TS} >= ? AND ${SQL_CALL_TS} < ?
         AND l.source IS NOT NULL AND TRIM(l.source) != ''
       GROUP BY TRIM(l.source)
       LIMIT 100`,
    )
      .bind(...bind)
      .all<{ source: string; n: number }>();

    const dMap = new Map((dialRows.results ?? []).map((r) => [r.source, r.n]));
    const cMap = new Map((convRows.results ?? []).map((r) => [r.source, r.n]));
    const tMap = new Map((xferRows.results ?? []).map((r) => [r.source, r.n]));
    const talkMap = new Map(
      (talkRows.results ?? []).map((r) => [r.source, r.talk_time_seconds ?? 0]),
    );
    const uMap = new Map((uniqueRows.results ?? []).map((r) => [r.source, r.n]));

    const sources = new Set<string>([
      ...dMap.keys(),
      ...cMap.keys(),
      ...tMap.keys(),
      ...talkMap.keys(),
      ...uMap.keys(),
    ]);

    const rows = [...sources].map((source) => {
      const dials = dMap.get(source) ?? 0;
      const conversations = cMap.get(source) ?? 0;
      const transfers = tMap.get(source) ?? 0;
      const denom = Math.max(1, dials);
      return {
        source,
        dials,
        conversations,
        transfers,
        talk_time_seconds: Math.floor(talkMap.get(source) ?? 0),
        unique_leads_dialed: uMap.get(source) ?? 0,
        conversation_rate: rate4(conversations / denom),
        transfer_rate: rate4(transfers / denom),
      };
    });

    rows.sort((a, b) => b.dials - a.dials);

    return c.json({
      rows: rows.slice(0, 100),
      window: { from: today.fromIso, to_exclusive: today.toIsoExclusive },
    });
  } catch (err) {
    console.error("manager/sources", err);
    return c.json({ error: messageFromUnknown(err) }, 500);
  }
});

/** Substrings matched case-insensitively against `lead_stage_events.to_stage`. */
const APPT_SHOWED_STAGE_MARKERS = [
  "met with customer",
  "showing",
  "showed",
  "active",
] as const;

function stageIndicatesShowed(toStage: string | null): boolean {
  if (toStage == null || toStage.length === 0) return false;
  const low = toStage.toLowerCase();
  return APPT_SHOWED_STAGE_MARKERS.some((m) => low.includes(m));
}

/**
 * Best-effort inference of appointment attendance from lead stage history.
 * Only considers appointments older than 24h with no `appointment_attendance` row yet.
 */
managerRoute.post("/infer-appointments", async (c) => {
  let processed = 0;
  let showed = 0;
  let noShow = 0;
  try {
    const cutoffIso = new Date(Date.now() - 86400000).toISOString();

    const pending = await c.env.DB.prepare(
      `SELECT a.fub_appointment_id AS appointment_id,
              a.fub_person_id AS person_id,
              a.starts_at AS appointment_time
       FROM fub_appointments a
       LEFT JOIN appointment_attendance aa ON aa.appointment_id = a.fub_appointment_id
       WHERE aa.appointment_id IS NULL
         AND a.created_at < ?
       ORDER BY a.created_at ASC
       LIMIT 100`,
    )
      .bind(cutoffIso)
      .all<{
        appointment_id: number;
        person_id: number;
        appointment_time: string;
      }>();

    for (const row of pending.results ?? []) {
      try {
        const anchorMs = Date.parse(row.appointment_time);
        if (!Number.isFinite(anchorMs)) {
          continue;
        }
        const lowIso = new Date(anchorMs - 86400000).toISOString();
        const highIso = new Date(anchorMs + 86400000).toISOString();

        const evs = await c.env.DB.prepare(
          `SELECT to_stage FROM lead_stage_events
           WHERE fub_person_id = ?
             AND occurred_at >= ? AND occurred_at <= ?
           LIMIT 500`,
        )
          .bind(row.person_id, lowIso, highIso)
          .all<{ to_stage: string | null }>();

        let showedFlag = false;
        for (const ev of evs.results ?? []) {
          if (stageIndicatesShowed(ev.to_stage)) {
            showedFlag = true;
            break;
          }
        }

        const inferredAt = Math.floor(Date.now() / 1000);
        const ins = await c.env.DB.prepare(
          `INSERT INTO appointment_attendance (appointment_id, person_id, showed, inferred_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(appointment_id) DO NOTHING`,
        )
          .bind(
            row.appointment_id,
            row.person_id,
            showedFlag ? 1 : 0,
            inferredAt,
          )
          .run();

        if ((ins.meta?.changes ?? 0) < 1) {
          continue;
        }

        processed += 1;
        if (showedFlag) showed += 1;
        else noShow += 1;
      } catch (rowErr) {
        console.error(
          `infer-appointments: row appointment_id=${row.appointment_id}`,
          rowErr,
        );
      }
    }

    return c.json({ processed, showed, noShow });
  } catch (err) {
    console.error("infer-appointments batch", err);
    return c.json({ processed, showed, noShow });
  }
});
