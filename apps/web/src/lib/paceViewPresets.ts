import type { Granularity } from "@fub-isa/shared/types";
import {
  defaultRange,
  type RangeState,
} from "../components/RangeControls.js";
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

export const PACE_VIEW_PRESET_LABELS: Record<PaceViewPresetId, string> = {
  individual: "Staff / section (≈3 weeks)",
  department: "Department head (≈5 weeks)",
  division: "Division head (≈8 weeks)",
  chief_of_staff: "Chief of Staff (1-week focus)",
  chief_of_operations: "Chief of Operations (1-week focus)",
  president: "President (≈13 weeks, trend)",
};

/** Default span in days ending today; granularity for preset application. */
export function pacePresetSpanDays(id: PaceViewPresetId): number {
  switch (id) {
    case "individual":
      return 21;
    case "department":
      return 35;
    case "division":
      return 56;
    case "chief_of_staff":
    case "chief_of_operations":
      return 7;
    case "president":
      return 91;
    default:
      return 21;
  }
}

export function pacePresetGranularity(id: PaceViewPresetId): Granularity {
  if (id === "chief_of_staff" || id === "chief_of_operations") return "day";
  return "day";
}

/** Build range from preset; preserves `isaIds`. */
export function rangeFromPacePreset(
  id: PaceViewPresetId,
  isaIds: number[],
): RangeState {
  const end = endOfTodayLocal();
  const start = new Date(end);
  start.setDate(start.getDate() - (pacePresetSpanDays(id) - 1));
  start.setHours(0, 0, 0, 0);
  return {
    fromIso: start.toISOString(),
    toIso: end.toISOString(),
    granularity: pacePresetGranularity(id),
    isaIds: [...isaIds],
  };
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

/** First paint: restore saved view span or dashboard default. */
export function initialDashboardRangeFromStorage(): RangeState {
  const stored = loadStoredPaceViewPreset();
  if (stored) return rangeFromPacePreset(stored, []);
  return defaultRange();
}

export function initialPaceViewPresetFromStorage(): PaceViewPresetId {
  return loadStoredPaceViewPreset() ?? "individual";
}

export const MAX_CHART_WEEKS = 13;

export function rangeSpanWeeks(fromIso: string, toIso: string): number {
  const ms = Math.abs(new Date(toIso).getTime() - new Date(fromIso).getTime());
  return ms / (7 * 24 * 60 * 60 * 1000);
}
