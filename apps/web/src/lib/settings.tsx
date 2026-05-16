/**
 * @file apps/web/src/lib/settings.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_DASHBOARD_SETTINGS,
  type DashboardSettings,
} from "@fub-isa/shared/dashboard-config";
import { api } from "./api.js";
import { getErrorMessage } from "./errors.js";

/**
 * Shared dashboard settings context. The first render shows the static
 * defaults from `@fub-isa/shared/dashboard-config` so charts can compute
 * synchronously while `GET /api/settings` is in flight; after the fetch
 * resolves we swap in the persisted values. Updates from `SettingsModal`
 * call `setSettings` which optimistically applies the change locally and
 * fires the PUT in the background -- a 4xx response rolls back to the
 * previous value and surfaces an error.
 */
interface SettingsContextValue {
  settings: DashboardSettings;
  status: "loading" | "ready" | "error";
  error: string | null;
  /**
   * Persist a partial patch to `/api/settings` and update the in-memory
   * snapshot. Returns the resolved server-side settings on success, or
   * throws so the caller (typically a modal save button) can surface the
   * error. Optimistic-merges into local state immediately to keep all
   * dependent charts responsive.
   */
  saveSettings: (patch: Partial<DashboardSettings>) => Promise<DashboardSettings>;
  /** Re-fetch from the server (used when the modal opens). */
  refresh: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    return {
      settings: DEFAULT_DASHBOARD_SETTINGS,
      status: "loading",
      error: null,
      saveSettings: async () => DEFAULT_DASHBOARD_SETTINGS,
      refresh: async () => undefined,
    };
  }
  return ctx;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<DashboardSettings>(
    DEFAULT_DASHBOARD_SETTINGS,
  );
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setStatus("loading");
    try {
      const next = await api.settings.get();
      setSettings(next);
      setStatus("ready");
      setError(null);
    } catch (err) {
      setStatus("error");
      setError(getErrorMessage(err));
    }
  }, []);

  const saveSettings = useCallback(
    async (patch: Partial<DashboardSettings>) => {
      const previous = settings;
      const optimistic: DashboardSettings = {
        ...settings,
        ...patch,
        thresholds: patch.thresholds
          ? { ...settings.thresholds, ...patch.thresholds }
          : settings.thresholds,
        rollingAverageWindows: patch.rollingAverageWindows
          ? { ...settings.rollingAverageWindows, ...patch.rollingAverageWindows }
          : settings.rollingAverageWindows,
        communicationTargets: patch.communicationTargets
          ? { ...settings.communicationTargets, ...patch.communicationTargets }
          : settings.communicationTargets,
        managerTargets: patch.managerTargets
          ? { ...settings.managerTargets, ...patch.managerTargets }
          : settings.managerTargets,
      };
      setSettings(optimistic);
      try {
        const next = await api.settings.update(patch);
        setSettings(next);
        setError(null);
        return next;
      } catch (err) {
        setSettings(previous);
        setError(getErrorMessage(err));
        throw err;
      }
    },
    [settings],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<SettingsContextValue>(
    () => ({ settings, status, error, saveSettings, refresh }),
    [settings, status, error, saveSettings, refresh],
  );

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  );
}
