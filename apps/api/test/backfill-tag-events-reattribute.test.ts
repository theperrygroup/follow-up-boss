/**
 * @file apps/api/test/backfill-tag-events-reattribute.test.ts
 * @purpose Vitest coverage for the SQL builder in apps/api/scripts/backfill-tag-events-reattribute.mjs.
 * @connections apps/api/scripts/backfill-tag-events-reattribute.mjs, apps/api/migrations/0001_init.sql (tag_events), apps/api/migrations/0008_tag_event_log.sql
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-19
 */

/**
 * Unit tests for the pure SQL builder in the re-attribution backfill.
 * Wrangler I/O is not exercised here; we cover the statement shape and
 * the JSON `raw_json` payload so the audit trail is preserved.
 */

import { describe, expect, it } from "vitest";
import {
  buildReattributionStatements,
  sqlNum,
  sqlString,
} from "../scripts/backfill-tag-events-reattribute.mjs";

describe("sqlString / sqlNum", () => {
  it("escapes single quotes in strings", () => {
    expect(sqlString("O'Brien")).toBe("'O''Brien'");
  });

  it("emits NULL for null / undefined / non-finite", () => {
    expect(sqlString(null)).toBe("NULL");
    expect(sqlString(undefined)).toBe("NULL");
    expect(sqlNum(null)).toBe("NULL");
    expect(sqlNum(undefined)).toBe("NULL");
    expect(sqlNum(Number.NaN)).toBe("NULL");
  });

  it("emits numeric literal for finite numbers", () => {
    expect(sqlNum(0)).toBe("0");
    expect(sqlNum(428)).toBe("428");
    expect(sqlNum(-7)).toBe("-7");
  });
});

describe("buildReattributionStatements", () => {
  it("returns no statements when there are no candidates", () => {
    const stmts = buildReattributionStatements([], "2026-05-19T00:00:00Z");
    expect(stmts).toEqual([]);
  });

  it("emits one UPDATE per candidate with the new ISA + occurred_at + audit raw_json", () => {
    const stmts = buildReattributionStatements(
      [
        {
          tag: "ISA-VIEWED",
          fub_person_id: 288657,
          old_isa_user_id: 1,
          old_occurred_at: "2026-04-30T18:05:29Z",
          new_isa_user_id: 428,
          new_occurred_at: "2026-05-20T01:13:06Z",
        },
      ],
      "2026-05-19T22:00:00Z",
    );

    expect(stmts).toHaveLength(1);
    const stmt = stmts[0]!;
    expect(stmt).toContain("UPDATE tag_events SET");
    expect(stmt).toContain("isa_user_id = 428");
    expect(stmt).toContain("occurred_at = '2026-05-20T01:13:06Z'");
    expect(stmt).toContain("WHERE tag = 'ISA-VIEWED' AND fub_person_id = 288657");

    // raw_json must capture the previous and new attribution for audit.
    const rawMatch = stmt.match(/raw_json\s*=\s*'((?:''|[^'])*)'/);
    expect(rawMatch).not.toBeNull();
    const raw = JSON.parse(rawMatch![1]!.replace(/''/g, "'"));
    expect(raw).toMatchObject({
      backfill: true,
      backfill_source: "tag_event_log_reattribute",
      backfill_run_at: "2026-05-19T22:00:00Z",
      previous_isa_user_id: 1,
      previous_occurred_at: "2026-04-30T18:05:29Z",
      new_isa_user_id: 428,
      new_occurred_at: "2026-05-20T01:13:06Z",
    });
  });

  it("handles a NULL previous isa_user_id without crashing", () => {
    const stmts = buildReattributionStatements(
      [
        {
          tag: "ISA-WORKING",
          fub_person_id: 999,
          old_isa_user_id: null,
          old_occurred_at: "2026-01-01T00:00:00Z",
          new_isa_user_id: 42,
          new_occurred_at: "2026-05-01T00:00:00Z",
        },
      ],
      "2026-05-19T22:00:00Z",
    );

    expect(stmts).toHaveLength(1);
    expect(stmts[0]).toContain("isa_user_id = 42");
    expect(stmts[0]).toContain("WHERE tag = 'ISA-WORKING' AND fub_person_id = 999");
  });

  it("escapes tag values containing single quotes (defensive)", () => {
    const stmts = buildReattributionStatements(
      [
        {
          tag: "ISA's-Custom-Tag",
          fub_person_id: 1,
          old_isa_user_id: 1,
          old_occurred_at: "2026-01-01T00:00:00Z",
          new_isa_user_id: 2,
          new_occurred_at: "2026-05-01T00:00:00Z",
        },
      ],
      "2026-05-19T22:00:00Z",
    );

    expect(stmts[0]).toContain("WHERE tag = 'ISA''s-Custom-Tag'");
  });
});
