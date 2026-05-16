/**
 * @file apps/api/test/handlers-outcomes.test.ts
 * @purpose Vitest coverage for Hephaestus ISA Worker behavior (handlers-outcomes.test.ts).
 * @connections Implementation under apps/api/src mirrored by this test file
 * @owner ISA Dashboard / Worker tests
 * @last-reviewed 2026-05-15
 */

import { describe, expect, it, vi } from "vitest";
import {
  appointmentSnapshotUsable,
  dealSnapshotUsable,
  ingestAppointment,
  ingestDeal,
} from "../src/webhooks/handlers-outcomes.js";
import { Db } from "../src/services/d1.js";
import type { Env } from "../src/env.js";
import type { FubClient } from "../src/services/fub.js";

interface CapturedAppt {
  fubAppointmentId: number;
  fubPersonId: number;
  outcomeId: number | null;
  outcomeClassResolvedFromMap?: string | null;
}

interface CapturedDeal {
  fubDealId: number;
  fubPersonId: number;
  pipelineStageId: number | null;
  pipelineStageClassResolved?: string | null;
  commissionValue: number | null;
}

function makeDb(opts: {
  apptOutcomeMap?: Map<number, string>;
  pipelineStageMap?: Map<number, string>;
}): {
  db: Db;
  appointments: CapturedAppt[];
  deals: CapturedDeal[];
} {
  const appointments: CapturedAppt[] = [];
  const deals: CapturedDeal[] = [];
  const apptOutcomeMap = opts.apptOutcomeMap ?? new Map();
  const pipelineStageMap = opts.pipelineStageMap ?? new Map();

  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...binds: unknown[]) {
            return {
              first(): Promise<unknown> {
                if (/FROM appointment_outcome_map/i.test(sql)) {
                  const id = binds[0] as number;
                  const cls = apptOutcomeMap.get(id) ?? null;
                  return Promise.resolve({ outcome_class: cls });
                }
                if (/FROM pipeline_stage_map/i.test(sql)) {
                  const id = binds[0] as number;
                  const cls = pipelineStageMap.get(id) ?? null;
                  return Promise.resolve({ stage_class: cls });
                }
                return Promise.resolve(null);
              },
              run(): Promise<unknown> {
                if (/INSERT INTO fub_appointments/i.test(sql)) {
                  appointments.push({
                    fubAppointmentId: binds[0] as number,
                    fubPersonId: binds[1] as number,
                    outcomeId: binds[3] as number | null,
                    outcomeClassResolvedFromMap: binds[4] as string | null,
                  });
                }
                if (/INSERT INTO fub_deals/i.test(sql)) {
                  deals.push({
                    fubDealId: binds[0] as number,
                    fubPersonId: binds[1] as number,
                    pipelineStageId: binds[3] as number | null,
                    pipelineStageClassResolved: binds[4] as string | null,
                    commissionValue: binds[6] as number | null,
                  });
                }
                return Promise.resolve({ meta: { changes: 1, last_row_id: 0 } });
              },
              all(): Promise<unknown> {
                return Promise.resolve({ results: [] });
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  return { db: new Db(env), appointments, deals };
}

describe("appointmentSnapshotUsable", () => {
  it("requires id, person link, and start or created", () => {
    expect(
      appointmentSnapshotUsable({
        id: 1,
        personId: 2,
        start: "2026-04-22T15:00:00Z",
      }),
    ).toBe(true);
    expect(
      appointmentSnapshotUsable({
        id: 1,
        personId: 2,
        created: "2026-04-22T15:00:00Z",
      }),
    ).toBe(true);
    expect(
      appointmentSnapshotUsable({
        id: 1,
        personId: 2,
      }),
    ).toBe(false);
    expect(
      appointmentSnapshotUsable({
        id: 1,
        personIds: [],
        start: "2026-04-22T15:00:00Z",
      }),
    ).toBe(false);
  });
});

describe("dealSnapshotUsable", () => {
  it("requires id, person link, and created or updated", () => {
    expect(
      dealSnapshotUsable({
        id: 9,
        personId: 8,
        created: "2026-04-23T10:00:00Z",
      }),
    ).toBe(true);
    expect(
      dealSnapshotUsable({
        id: 9,
        personId: 8,
        updated: "2026-04-23T11:00:00Z",
      }),
    ).toBe(true);
    expect(dealSnapshotUsable({ id: 9, personId: 8 })).toBe(false);
  });
});

describe("ingestAppointment", () => {
  it("uses preload without calling getAppointment when snapshot is usable", async () => {
    const preload = {
      id: 21,
      personId: 555,
      typeId: 1,
      outcomeId: null,
      start: "2026-04-22T15:00:00Z",
      end: null,
      created: "2026-04-21T12:00:00Z",
      updated: "2026-04-21T12:00:00Z",
    };
    const fakeFub = {
      getAppointment: vi.fn(),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({});
    const r = await ingestAppointment({} as Env, db, fakeFub, 21, preload);
    expect(r.usedPreload).toBe(true);
    expect(fakeFub.getAppointment).not.toHaveBeenCalled();
    expect(appointments).toHaveLength(1);
    expect(appointments[0]!.fubAppointmentId).toBe(21);
  });

  it("falls back to getAppointment when preload id mismatches", async () => {
    const preload = {
      id: 99,
      personId: 1,
      start: "2026-04-22T15:00:00Z",
      created: "2026-04-22T15:00:00Z",
      updated: "2026-04-22T15:00:00Z",
    };
    const fakeFub = {
      getAppointment: vi.fn().mockResolvedValue({
        id: 21,
        personId: 555,
        start: "2026-04-22T15:00:00Z",
        created: "2026-04-21T12:00:00Z",
        updated: "2026-04-21T12:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({});
    await ingestAppointment({} as Env, db, fakeFub, 21, preload);
    expect(fakeFub.getAppointment).toHaveBeenCalledWith(21);
    expect(appointments[0]!.fubAppointmentId).toBe(21);
  });

  it("upserts a row with personId resolved from singular field", async () => {
    const fakeFub = {
      getAppointment: vi.fn().mockResolvedValue({
        id: 11,
        personId: 555,
        typeId: 1,
        outcomeId: 7,
        start: "2026-04-22T15:00:00Z",
        end: "2026-04-22T16:00:00Z",
        created: "2026-04-21T12:00:00Z",
        updated: "2026-04-21T12:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({
      apptOutcomeMap: new Map([[7, "held"]]),
    });
    await ingestAppointment({} as Env, db, fakeFub, 11);
    expect(appointments).toHaveLength(1);
    expect(appointments[0]!.fubAppointmentId).toBe(11);
    expect(appointments[0]!.fubPersonId).toBe(555);
    expect(appointments[0]!.outcomeId).toBe(7);
    expect(appointments[0]!.outcomeClassResolvedFromMap).toBe("held");
  });

  it("falls back to personIds[0] when personId is missing", async () => {
    const fakeFub = {
      getAppointment: vi.fn().mockResolvedValue({
        id: 12,
        personIds: [123, 456],
        typeId: null,
        outcomeId: null,
        start: "2026-04-22T15:00:00Z",
        created: "2026-04-22T15:00:00Z",
        updated: "2026-04-22T15:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({});
    await ingestAppointment({} as Env, db, fakeFub, 12);
    expect(appointments[0]!.fubPersonId).toBe(123);
  });

  it("skips upsert when personId cannot be resolved", async () => {
    const fakeFub = {
      getAppointment: vi.fn().mockResolvedValue({
        id: 13,
        personIds: [],
        outcomeId: null,
        start: "2026-04-22T15:00:00Z",
        created: "2026-04-22T15:00:00Z",
        updated: "2026-04-22T15:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({});
    await ingestAppointment({} as Env, db, fakeFub, 13);
    expect(appointments).toHaveLength(0);
  });

  it("stores outcome_class as NULL when outcome is unmapped", async () => {
    const fakeFub = {
      getAppointment: vi.fn().mockResolvedValue({
        id: 14,
        personId: 555,
        outcomeId: 99,
        start: "2026-04-22T15:00:00Z",
        created: "2026-04-22T15:00:00Z",
        updated: "2026-04-22T15:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, appointments } = makeDb({
      apptOutcomeMap: new Map([[99, "unmapped"]]),
    });
    await ingestAppointment({} as Env, db, fakeFub, 14);
    expect(appointments[0]!.outcomeClassResolvedFromMap).toBe(null);
  });
});

describe("ingestDeal", () => {
  it("uses preload without calling getDeal when snapshot is usable", async () => {
    const preload = {
      id: 200,
      personId: 555,
      pipelineId: 2,
      pipelineStageId: 4123,
      status: "active",
      commissionValue: 100,
      closedAt: null,
      created: "2026-04-23T10:00:00Z",
      updated: "2026-04-23T10:00:00Z",
    };
    const fakeFub = {
      getDeal: vi.fn(),
    } as unknown as FubClient;
    const { db, deals } = makeDb({
      pipelineStageMap: new Map([[4123, "in_contract"]]),
    });
    const r = await ingestDeal({} as Env, db, fakeFub, 200, preload);
    expect(r.usedPreload).toBe(true);
    expect(fakeFub.getDeal).not.toHaveBeenCalled();
    expect(deals).toHaveLength(1);
    expect(deals[0]!.fubDealId).toBe(200);
  });

  it("upserts a deal with pipelineStageId mapped via pipeline_stage_map", async () => {
    const fakeFub = {
      getDeal: vi.fn().mockResolvedValue({
        id: 100,
        personId: 555,
        pipelineId: 2,
        pipelineStageId: 4123,
        status: "active",
        commissionValue: 5000,
        closedAt: null,
        created: "2026-04-23T10:00:00Z",
        updated: "2026-04-23T10:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, deals } = makeDb({
      pipelineStageMap: new Map([[4123, "in_contract"]]),
    });
    await ingestDeal({} as Env, db, fakeFub, 100);
    expect(deals).toHaveLength(1);
    expect(deals[0]!.fubDealId).toBe(100);
    expect(deals[0]!.pipelineStageId).toBe(4123);
    expect(deals[0]!.pipelineStageClassResolved).toBe("in_contract");
    expect(deals[0]!.commissionValue).toBe(5000);
  });

  it("falls back to stageId when pipelineStageId is missing", async () => {
    const fakeFub = {
      getDeal: vi.fn().mockResolvedValue({
        id: 101,
        personId: 555,
        stageId: 9000,
        status: "active",
        commissionValue: null,
        closedAt: null,
        created: "2026-04-23T10:00:00Z",
        updated: "2026-04-23T10:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, deals } = makeDb({
      pipelineStageMap: new Map([[9000, "closed_won"]]),
    });
    await ingestDeal({} as Env, db, fakeFub, 101);
    expect(deals[0]!.pipelineStageId).toBe(9000);
    expect(deals[0]!.pipelineStageClassResolved).toBe("closed_won");
  });

  it("stores commission_value as null when not provided", async () => {
    const fakeFub = {
      getDeal: vi.fn().mockResolvedValue({
        id: 102,
        personId: 555,
        pipelineStageId: 1,
        created: "2026-04-23T10:00:00Z",
        updated: "2026-04-23T10:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, deals } = makeDb({});
    await ingestDeal({} as Env, db, fakeFub, 102);
    expect(deals[0]!.commissionValue).toBe(null);
  });

  it("skips upsert when personId cannot be resolved", async () => {
    const fakeFub = {
      getDeal: vi.fn().mockResolvedValue({
        id: 103,
        created: "2026-04-23T10:00:00Z",
        updated: "2026-04-23T10:00:00Z",
      }),
    } as unknown as FubClient;
    const { db, deals } = makeDb({});
    await ingestDeal({} as Env, db, fakeFub, 103);
    expect(deals).toHaveLength(0);
  });
});
