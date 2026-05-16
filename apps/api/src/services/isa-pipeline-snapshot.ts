/**
 * @file apps/api/src/services/isa-pipeline-snapshot.ts
 * @purpose Hephaestus ISA Worker module — see implementation and imports for HTTP/D1/FUB behavior.
 * @connections apps/api/src/index.ts, apps/web (consumers of JSON contracts), D1 migrations as applicable
 * @owner ISA Dashboard / Cloudflare Worker
 * @last-reviewed 2026-05-15
 */

import type { Env } from "../env.js";
import type {
  IsaPipelineSnapshotAssigneeRow,
  IsaPipelineSnapshotResponse,
  IsaPipelineSnapshotTotals,
  IsaPipelineTagCounts,
} from "@fub-isa/shared/types";
import { ISA_TAGS, normalizeIsaTag, type IsaTag } from "@fub-isa/shared/tags";

type AssigneeKey = number | "__unassigned__";

/**
 * D1 caps bound parameters at **100 per query** (not SQLite’s higher compile-time max).
 * @see https://developers.cloudflare.com/d1/platform/limits/
 */
const ISAS_LOOKUP_CHUNK = 100;

function emptyTagCounts(): IsaPipelineTagCounts {
  const o = {} as IsaPipelineTagCounts;
  for (const t of ISA_TAGS) o[t] = 0;
  return o;
}

export type ComputeIsaPipelineSnapshotOpts = {
  /** FUB user ids (dashboard chips). When non-empty, only those assignee buckets are returned and totals are recomputed from them. */
  isaIds?: number[];
};

/**
 * Snapshot of leads in D1 that currently carry ≥1 ISA tag on `tag_state_json`,
 * grouped by `last_seen_assigned_user_id`. Not live FUB — parity depends on
 * webhooks + reconcile.
 */
export async function computeIsaPipelineSnapshot(
  env: Env,
  opts?: ComputeIsaPipelineSnapshotOpts,
): Promise<IsaPipelineSnapshotResponse> {
  const sql = `
    SELECT fub_person_id, last_seen_assigned_user_id, tag_state_json
    FROM leads
    WHERE tag_state_json IS NOT NULL
      AND tag_state_json != ''
      AND tag_state_json != '[]'
  `;
  const res = await env.DB.prepare(sql).all<{
    fub_person_id: number;
    last_seen_assigned_user_id: number | null;
    tag_state_json: string;
  }>();

  const buckets = new Map<
    AssigneeKey,
    { perTag: Map<IsaTag, Set<number>>; distinct: Set<number> }
  >();

  function ensureBucket(key: AssigneeKey) {
    let b = buckets.get(key);
    if (!b) {
      const perTag = new Map<IsaTag, Set<number>>();
      for (const t of ISA_TAGS) perTag.set(t, new Set());
      b = { perTag, distinct: new Set() };
      buckets.set(key, b);
    }
    return b;
  }

  for (const row of res.results ?? []) {
    let tagsRaw: unknown;
    try {
      tagsRaw = JSON.parse(row.tag_state_json);
    } catch {
      continue;
    }
    if (!Array.isArray(tagsRaw)) continue;

    const canonicalOnLead = new Set<IsaTag>();
    for (const raw of tagsRaw) {
      const c = normalizeIsaTag(String(raw));
      if (c) canonicalOnLead.add(c);
    }
    if (canonicalOnLead.size === 0) continue;

    const pid = row.fub_person_id;
    const key: AssigneeKey =
      row.last_seen_assigned_user_id != null &&
      Number.isFinite(row.last_seen_assigned_user_id)
        ? row.last_seen_assigned_user_id
        : "__unassigned__";

    const b = ensureBucket(key);
    b.distinct.add(pid);
    for (const t of canonicalOnLead) {
      b.perTag.get(t)?.add(pid);
    }
  }

  const numericIds = [...buckets.keys()].filter(
    (k): k is number => k !== "__unassigned__",
  );
  const namesById = new Map<number, string | null>();
  if (numericIds.length > 0) {
    for (let i = 0; i < numericIds.length; i += ISAS_LOOKUP_CHUNK) {
      const chunk = numericIds.slice(i, i + ISAS_LOOKUP_CHUNK);
      const ph = chunk.map(() => "?").join(",");
      const nr = await env.DB.prepare(
        `SELECT fub_user_id, name FROM isas WHERE fub_user_id IN (${ph})`,
      )
        .bind(...chunk)
        .all<{ fub_user_id: number; name: string | null }>();
      for (const r of nr.results ?? []) {
        namesById.set(r.fub_user_id, r.name);
      }
    }
  }

  const rows: IsaPipelineSnapshotAssigneeRow[] = [];
  for (const [key, b] of buckets) {
    const counts_by_tag = emptyTagCounts();
    for (const t of ISA_TAGS) {
      counts_by_tag[t] = b.perTag.get(t)?.size ?? 0;
    }
    if (key === "__unassigned__") {
      rows.push({
        assigned_user_id: null,
        assignee_name: "Unassigned",
        counts_by_tag,
        total_distinct_isa_leads: b.distinct.size,
      });
    } else {
      rows.push({
        assigned_user_id: key,
        assignee_name: namesById.has(key) ? namesById.get(key) ?? null : null,
        counts_by_tag,
        total_distinct_isa_leads: b.distinct.size,
      });
    }
  }

  rows.sort((a, b) => {
    const d = b.total_distinct_isa_leads - a.total_distinct_isa_leads;
    if (d !== 0) return d;
    const ia = a.assigned_user_id ?? -1;
    const ib = b.assigned_user_id ?? -1;
    return ia - ib;
  });

  const rawIds = opts?.isaIds?.filter((id) => Number.isFinite(id)) ?? [];
  const filterSet = rawIds.length > 0 ? new Set(rawIds) : null;
  const filteredRows = filterSet
    ? rows.filter(
        (r) => r.assigned_user_id != null && filterSet.has(r.assigned_user_id),
      )
    : rows;

  const totals: IsaPipelineSnapshotTotals = {
    counts_by_tag: emptyTagCounts(),
    total_distinct_isa_leads: 0,
  };
  for (const r of filteredRows) {
    totals.total_distinct_isa_leads += r.total_distinct_isa_leads;
    for (const t of ISA_TAGS) {
      totals.counts_by_tag[t] += r.counts_by_tag[t];
    }
  }

  return {
    source: "d1_leads",
    generated_at: new Date().toISOString(),
    tag_order: [...ISA_TAGS],
    totals,
    rows: filteredRows,
  };
}
