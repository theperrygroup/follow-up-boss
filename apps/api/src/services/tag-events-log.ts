/**
 * Single source of truth for "first-occurrence" semantics over the
 * append-only `tag_event_log` table introduced in migration 0008.
 *
 * The dashboard's date-range KPIs (working/recycled/viewed/successful/...)
 * are not state lookups -- they are answers to "how many leads were
 * tagged X for the FIRST time in this window?". The legacy `tag_events`
 * state table can't answer that because it stores at most one row per
 * (tag, fub_person_id) pair: a remove-then-readd cycle (FUB action plan
 * automation, smart list churn) deletes and re-inserts the row with a
 * fresh `occurred_at`, so the table's `occurred_at` is the most recent
 * observation, not the first.
 *
 * The new log holds every observation; the helpers below restate KPI
 * queries on top of a CTE that computes `MIN(occurred_at) GROUP BY
 * (tag, fub_person_id)` and filters on the resulting `first_at`. This
 * means re-applies after a removal can never inflate the count for a
 * later range: the lead's first observation is what wins.
 *
 * SQLite guarantees that bare columns echoed alongside `MIN()` /
 * `MAX()` come from the row that supplied the aggregate value
 * (https://www.sqlite.org/lang_select.html#bareagg). That is what
 * lets us return the `isa_user_id` that owned the tag at the time of
 * first observation as a plain column, which matches the leaderboard's
 * "credit the first-applier" intent.
 */

import type { Env } from "../env.js";
import { ISA_TAGS, type IsaTag } from "@fub-isa/shared/tags";

export interface FirstOccurrenceRow {
  tag: IsaTag;
  fub_person_id: number;
  isa_user_id: number | null;
  isa_name: string | null;
  first_at: string;
}

export interface FirstOccurrenceQueryOptions {
  /** Optional: restrict to first-occurrence rows whose `isa_user_id` matches one of these ids. */
  isaIds?: number[];
  /** Optional: INNER JOIN active ISAs (matches the existing leaderboard / pace shape). */
  joinActiveIsas?: boolean;
  /** Optional: require `isa_user_id IS NOT NULL` (matches leaderboard / pace which excludes orphan tags). */
  requireIsa?: boolean;
}

export interface FirstOccurrenceFilter {
  fromIso: string;
  toIso: string;
  tag?: IsaTag;
  tags?: readonly IsaTag[];
}

/**
 * Builds the shared CTE preamble + binds. Always passes the full ISA
 * tag list so the index `idx_tel_tag_time` can be used to scan only
 * the relevant rows. Consumers that need a single tag still get the
 * benefit because the CTE GROUP BY is narrow.
 */
export function buildCteFragment(
  filter: FirstOccurrenceFilter,
): { sql: string; binds: string[] } {
  const tags =
    filter.tag !== undefined
      ? [filter.tag]
      : filter.tags && filter.tags.length > 0
        ? [...filter.tags]
        : [...ISA_TAGS];
  const placeholders = tags.map(() => "?").join(",");
  return {
    sql: `WITH first_occurrence AS (
        SELECT tag,
               fub_person_id,
               isa_user_id,
               MIN(occurred_at) AS first_at
        FROM tag_event_log
        WHERE tag IN (${placeholders})
        GROUP BY tag, fub_person_id
      )`,
    binds: tags,
  };
}

interface FromClauseFragment {
  fromSql: string;
  whereSql: string;
  binds: (string | number)[];
}

export function buildFromClause(
  filter: FirstOccurrenceFilter,
  options: FirstOccurrenceQueryOptions = {},
): FromClauseFragment {
  const binds: (string | number)[] = [filter.fromIso, filter.toIso];
  let fromSql = "FROM first_occurrence fo";
  let whereSql = "WHERE fo.first_at >= ? AND fo.first_at < ?";
  if (options.joinActiveIsas) {
    fromSql +=
      " INNER JOIN isas i ON i.fub_user_id = fo.isa_user_id AND i.active = 1";
  }
  if (options.requireIsa || options.joinActiveIsas) {
    whereSql += " AND fo.isa_user_id IS NOT NULL";
  }
  if (options.isaIds && options.isaIds.length > 0) {
    const ph = options.isaIds.map(() => "?").join(",");
    whereSql += ` AND fo.isa_user_id IN (${ph})`;
    binds.push(...options.isaIds);
  }
  return { fromSql, whereSql, binds };
}

/**
 * Returns one row per (tag, fub_person_id) pair whose first observation
 * lies in [fromIso, toIso). Each row is a "first event" -- consumers
 * may bucket / group / aggregate it however they like.
 *
 * When `joinActiveIsas` is true the result also carries `isa_name`
 * (otherwise `null`) and is filtered to ISAs flagged active, which
 * matches the existing pace / heatmap / leaderboard contract.
 */
export async function selectFirstOccurrenceRows(
  env: Env,
  filter: FirstOccurrenceFilter,
  options: FirstOccurrenceQueryOptions = {},
): Promise<FirstOccurrenceRow[]> {
  const cte = buildCteFragment(filter);
  const fromClause = buildFromClause(filter, options);
  const isaNameSelect = options.joinActiveIsas
    ? "i.name AS isa_name"
    : "NULL AS isa_name";
  const sql = `
    ${cte.sql}
    SELECT fo.tag           AS tag,
           fo.fub_person_id AS fub_person_id,
           fo.isa_user_id   AS isa_user_id,
           ${isaNameSelect},
           fo.first_at      AS first_at
    ${fromClause.fromSql}
    ${fromClause.whereSql}
  `;
  const params: (string | number)[] = [...cte.binds, ...fromClause.binds];
  const r = await env.DB.prepare(sql)
    .bind(...params)
    .all<FirstOccurrenceRow>();
  return (r.results ?? []) as FirstOccurrenceRow[];
}

export interface SummaryCounts {
  successful: number;
  attempted_unavailable: number;
  unsuccessful: number;
  working: number;
  recycled: number;
  viewed: number;
  handoff: number;
  unique_leads_touched: number;
  active_isas: number;
}

/**
 * `/api/stats/summary` payload, computed under first-occurrence
 * semantics. `unique_leads_touched` and `active_isas` are
 * `COUNT(DISTINCT ...)` over the same in-range first-occurrence row set
 * so the headline tile and the underlying breakdown can never disagree.
 *
 * When `isaIds` is non-empty the summary restricts to first-occurrence
 * rows whose `isa_user_id` matches one of the supplied ids, mirroring
 * the leaderboard / pace / heatmap filter contract so the KPI strip
 * agrees with the per-ISA views below it. An empty array means
 * "all ISAs" (the legacy global behavior, including orphan-tagged
 * leads whose ISA was never resolved).
 */
export async function computeSummaryCounts(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<SummaryCounts> {
  const cte = buildCteFragment({ fromIso, toIso });
  // Restrict to currently-active ISAs so the KPI strip matches the
  // contract used by pace/leaderboard/heatmap/funnel. Without this
  // join, historical tags applied by ex-ISAs (or non-ISA staff who
  // happened to apply an ISA tag) inflate the global totals while
  // every per-ISA view downstream silently drops them.
  const fromClause = buildFromClause(
    { fromIso, toIso },
    { isaIds, joinActiveIsas: true },
  );
  const sql = `
    ${cte.sql}
    SELECT
      SUM(CASE WHEN fo.tag = 'ISA_TRANSFER_SUCCESSFUL' THEN 1 ELSE 0 END) AS successful,
      SUM(CASE WHEN fo.tag = 'ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE' THEN 1 ELSE 0 END) AS attempted_unavailable,
      SUM(CASE WHEN fo.tag = 'ISA_TRANSFER_UNSUCCESSFUL' THEN 1 ELSE 0 END) AS unsuccessful,
      SUM(CASE WHEN fo.tag = 'ISA-WORKING' THEN 1 ELSE 0 END) AS working,
      SUM(CASE WHEN fo.tag = 'ISA-RECYCLE' THEN 1 ELSE 0 END) AS recycled,
      SUM(CASE WHEN fo.tag = 'ISA-VIEWED' THEN 1 ELSE 0 END) AS viewed,
      SUM(CASE WHEN fo.tag = 'ISA-HANDOFF' THEN 1 ELSE 0 END) AS handoff,
      COUNT(DISTINCT fo.fub_person_id) AS unique_leads_touched,
      COUNT(DISTINCT fo.isa_user_id)   AS active_isas
    ${fromClause.fromSql}
    ${fromClause.whereSql}
  `;
  const params: (string | number)[] = [...cte.binds, ...fromClause.binds];
  const row = await env.DB.prepare(sql)
    .bind(...params)
    .first<{
      successful: number | null;
      attempted_unavailable: number | null;
      unsuccessful: number | null;
      working: number | null;
      recycled: number | null;
      viewed: number | null;
      handoff: number | null;
      unique_leads_touched: number | null;
      active_isas: number | null;
    }>();
  return {
    successful: row?.successful ?? 0,
    attempted_unavailable: row?.attempted_unavailable ?? 0,
    unsuccessful: row?.unsuccessful ?? 0,
    working: row?.working ?? 0,
    recycled: row?.recycled ?? 0,
    viewed: row?.viewed ?? 0,
    handoff: row?.handoff ?? 0,
    unique_leads_touched: row?.unique_leads_touched ?? 0,
    active_isas: row?.active_isas ?? 0,
  };
}

export interface IsaLeaderboardCountsRow {
  isa_user_id: number;
  isa_name: string | null;
  successful: number;
  attempted_unavailable: number;
  unsuccessful: number;
  working: number;
  recycled: number;
  viewed: number;
  handoff: number;
  total_touches: number;
}

/**
 * Returns one row per active ISA who has at least one first-occurrence
 * landing in the range. Matches the legacy SUM(CASE WHEN tag = ...)
 * shape so the leaderboard endpoint can drop in without rewriting its
 * downstream pace / sparkline merge.
 *
 * Ordering follows the pre-existing contract (most successful first,
 * total touches as tiebreak) so the leaderboard's default sort and
 * any cached UI state survive the swap.
 */
export async function computeIsaLeaderboardCounts(
  env: Env,
  fromIso: string,
  toIso: string,
  isaIds: number[] = [],
): Promise<IsaLeaderboardCountsRow[]> {
  const cte = buildCteFragment({ fromIso, toIso });
  const fromClause = buildFromClause(
    { fromIso, toIso },
    { isaIds, joinActiveIsas: true },
  );
  const sql = `
    ${cte.sql}
    SELECT fo.isa_user_id AS isa_user_id,
           i.name         AS isa_name,
           SUM(CASE WHEN fo.tag = 'ISA_TRANSFER_SUCCESSFUL' THEN 1 ELSE 0 END) AS successful,
           SUM(CASE WHEN fo.tag = 'ISA_ATTEMPTED_TRANSFER_REALTOR_UNAVAILABLE' THEN 1 ELSE 0 END) AS attempted_unavailable,
           SUM(CASE WHEN fo.tag = 'ISA_TRANSFER_UNSUCCESSFUL' THEN 1 ELSE 0 END) AS unsuccessful,
           SUM(CASE WHEN fo.tag = 'ISA-WORKING' THEN 1 ELSE 0 END) AS working,
           SUM(CASE WHEN fo.tag = 'ISA-RECYCLE' THEN 1 ELSE 0 END) AS recycled,
           SUM(CASE WHEN fo.tag = 'ISA-VIEWED' THEN 1 ELSE 0 END) AS viewed,
           SUM(CASE WHEN fo.tag = 'ISA-HANDOFF' THEN 1 ELSE 0 END) AS handoff,
           COUNT(*)       AS total_touches
    ${fromClause.fromSql}
    ${fromClause.whereSql}
    GROUP BY fo.isa_user_id, i.name
    ORDER BY successful DESC, total_touches DESC
  `;
  const params: (string | number)[] = [...cte.binds, ...fromClause.binds];
  const r = await env.DB.prepare(sql)
    .bind(...params)
    .all<IsaLeaderboardCountsRow>();
  return (r.results ?? []) as IsaLeaderboardCountsRow[];
}

/**
 * Scalar count of first occurrences for `tag` in the range. Used by
 * the validation reconciliation panel. Equivalent to:
 *
 *   SELECT COUNT(*) FROM first_occurrence
 *    WHERE tag = ? AND first_at IN [from, to)
 */
export async function countFirstOccurrences(
  env: Env,
  tag: IsaTag,
  fromIso: string,
  toIso: string,
): Promise<number> {
  const cte = buildCteFragment({ fromIso, toIso, tag });
  const fromClause = buildFromClause({ fromIso, toIso });
  const sql = `
    ${cte.sql}
    SELECT COUNT(*) AS n
    ${fromClause.fromSql}
    ${fromClause.whereSql}
  `;
  const params: (string | number)[] = [...cte.binds, ...fromClause.binds];
  const row = await env.DB.prepare(sql)
    .bind(...params)
    .first<{ n: number | null }>();
  return row?.n ?? 0;
}

/**
 * Returns the bind list that backs the standard CTE preamble for
 * callers that need to compose a custom JOIN against the
 * `first_occurrence` view (e.g. the `reconcile-transfers` LEFT JOINs
 * that compare the log against `transfer_events`).
 *
 * Usage:
 *   const { sql, binds } = firstOccurrenceCte();
 *   const composed = `${sql} SELECT ... FROM ... LEFT JOIN first_occurrence fo ON ... WHERE ...`;
 *   await env.DB.prepare(composed).bind(...binds, ...rest).all();
 */
export function firstOccurrenceCte(): { sql: string; binds: string[] } {
  return buildCteFragment({ fromIso: "", toIso: "" });
}
