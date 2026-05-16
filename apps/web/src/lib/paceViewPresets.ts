/**
 * @file apps/web/src/lib/paceViewPresets.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type { Granularity } from "@fub-isa/shared/types";
import { defaultRange, type RangeState } from "../components/RangeControls.js";
import { endOfTodayLocal } from "./dates.js";

const STORAGE_KEY = "hephaestus_pace_view_preset";

/** Presentation-only presets (no RBAC). */
export type PaceViewPresetId =
  | "individual"
  | "department"
  | "division"
  | "chief_of_staff"
  | "chief_of_operations"
  | "president";

/** Pace chart date window only; ISA chips live on global `RangeState`. */
export type PaceWindow = Pick<RangeState, "fromIso" | "toIso" | "granularity">;

export const PACE_VIEW_PRESET_LABELS: Record<PaceViewPresetId, string> = {
  individual: "Individual / section (4 weeks, daily)",
  department: "Department (8 weeks, daily)",
  division: "Division (13 weeks, daily)",
  chief_of_staff: "Chief of Staff (26 weeks, daily)",
  chief_of_operations: "Chief of Operations (26 weeks, daily)",
  president: "President (52 weeks, trend emphasis)",
};

/** Inclusive span in calendar days ending today (matches prior setDate math). */
export function pacePresetSpanDays(id: PaceViewPresetId): number {
  switch (id) {
    case "individual":
      return 4 * 7;
    case "department":
      return 8 * 7;
    case "division":
      return 13 * 7;
    case "chief_of_staff":
    case "chief_of_operations":
      return 26 * 7;
    case "president":
      return 52 * 7;
    default:
      return 4 * 7;
  }
}

/** Max span for trim CTA / clamp — at or above preset default so normal preset windows never warn. */
export function maxWeeksForPreset(id: PaceViewPresetId): number {
  switch (id) {
    case "individual":
      return 4;
    case "department":
      return 8;
    case "division":
      return 13;
    case "chief_of_staff":
    case "chief_of_operations":
      return 26;
    case "president":
      return 52;
    default:
      return 4;
  }
}

/**
 * Daily granularity for all presets (hourly over multi-week windows is heavy on D1/API).
 * Validation copy notes this tradeoff.
 */
export function pacePresetGranularity(_id: PaceViewPresetId): Granularity {
  return "day";
}

export function paceWindowFromPreset(id: PaceViewPresetId): PaceWindow {
  const end = endOfTodayLocal();
  const start = new Date(end);
  start.setDate(start.getDate() - (pacePresetSpanDays(id) - 1));
  start.setHours(0, 0, 0, 0);
  return {
    fromIso: start.toISOString(),
    toIso: end.toISOString(),
    granularity: pacePresetGranularity(id),
  };
}

/** Build full range from preset (KPI/testing); preserves `isaIds`. */
export function rangeFromPacePreset(id: PaceViewPresetId, isaIds: number[]): RangeState {
  const w = paceWindowFromPreset(id);
  return { ...w, isaIds: [...isaIds] };
}

export function loadStoredPaceViewPreset(): PaceViewPresetId | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (
      v === "individual" ||
      v === "department" ||
      v === "division" ||
      v === "chief_of_staff" ||
      v === "chief_of_operations" ||
      v === "president"
    ) {
      return v;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function storePaceViewPreset(id: PaceViewPresetId): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

export function initialPaceViewPresetFromStorage(): PaceViewPresetId {
  return loadStoredPaceViewPreset() ?? "individual";
}

/** Initial pace-only window from stored preset or individual default. */
export function initialPaceWindowFromStorage(): PaceWindow {
  const id = initialPaceViewPresetFromStorage();
  return paceWindowFromPreset(id);
}

export function rangeSpanWeeks(fromIso: string, toIso: string): number {
  const ms = Math.abs(new Date(toIso).getTime() - new Date(fromIso).getTime());
  return ms / (7 * 24 * 60 * 60 * 1000);
}
