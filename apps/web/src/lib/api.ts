import type {
  HourlyHeatmapResponse,
  IsaRow,
  KpiSummary,
  LeaderboardResponse,
  PaceResponse,
  QualityFunnelResponse,
  ReconcileResult,
  TransferQaStatus,
  TransferEventDetail,
  TransferReconciliation,
  ValidationReport,
} from "@fub-isa/shared/types";
import type { IsaTag } from "@fub-isa/shared/tags";
import type { DashboardSettings } from "@fub-isa/shared/dashboard-config";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

// `include` so the auth cookie is sent both same-origin (Worker route on
// isa-web.theperry.group) and cross-origin (e.g. *.pages.dev hitting
// fub-isa-api.workers.dev directly). For same-origin it is a no-op.
const FETCH_OPTS: RequestInit = { credentials: "include" };

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, FETCH_OPTS);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...FETCH_OPTS,
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}

function parseAttachmentFilename(contentDisposition: string | null): string | null {
  if (!contentDisposition) return null;
  const encodedMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (encodedMatch?.[1]) {
    try {
      return decodeURIComponent(encodedMatch[1]);
    } catch {
      // ignore invalid encoding and fall back to plain filename parsing
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] ?? null;
}

export const api = {
  summary(
    from: string,
    to: string,
    opts?: { isaIds?: number[] },
  ): Promise<KpiSummary> {
    const sp = new URLSearchParams({ from, to });
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/summary?${sp.toString()}`);
  },
  leaderboard(
    from: string,
    to: string,
    opts?: { isaIds?: number[]; granularity?: "hour" | "day" },
  ): Promise<LeaderboardResponse> {
    const sp = new URLSearchParams({ from, to });
    if (opts?.granularity) sp.set("granularity", opts.granularity);
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/leaderboard?${sp.toString()}`);
  },
  transferEvents(opts: {
    from: string;
    to: string;
    status?: string;
    isaIds?: number[];
  }): Promise<{ rows: TransferEventDetail[] }> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.status) sp.set("status", opts.status);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/transfer-events?${sp.toString()}`);
  },
  async downloadTransferEventsCsv(opts: {
    from: string;
    to: string;
    status?: string;
    isaIds?: number[];
  }): Promise<void> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.status) sp.set("status", opts.status);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    const res = await fetch(
      `${API_BASE}/api/stats/transfer-events/export.csv?${sp.toString()}`,
      FETCH_OPTS,
    );
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

    const blob = await res.blob();
    const filename =
      parseAttachmentFilename(res.headers.get("Content-Disposition")) ??
      "transfer-detail-export.csv";
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  },
  updateTransferQaStatus(
    id: number,
    qaStatus: TransferQaStatus,
  ): Promise<{ id: number; qa_status: TransferQaStatus; qa_status_at: string }> {
    return request("PATCH", `/api/stats/transfer-events/${id}/qa-status`, { qaStatus });
  },
  isas(): Promise<{ rows: IsaRow[] }> {
    return get("/api/isas");
  },
  isasAll(): Promise<{ rows: IsaRow[] }> {
    return get("/api/isas?include=all");
  },
  syncIsas(): Promise<{ ok: boolean; imported: number }> {
    return request("POST", "/api/isas/sync");
  },
  updateIsa(
    id: number,
    patch: { active?: boolean; name?: string; email?: string },
  ): Promise<{ ok: boolean }> {
    return request("PUT", `/api/isas/${id}`, patch);
  },
  auth: {
    me(): Promise<{ email: string }> {
      return get("/api/auth/me");
    },
    login(email: string, password: string): Promise<{ email: string }> {
      return request("POST", "/api/auth/login", { email, password });
    },
    logout(): Promise<void> {
      return request("POST", "/api/auth/logout").then(() => undefined);
    },
  },
  recentEvents(limit = 50): Promise<{
    rows: Array<{
      id: number;
      tag: IsaTag;
      fub_person_id: number;
      isa_user_id: number | null;
      occurred_at: string;
      isa_name: string | null;
      lead_phone: string | null;
      lead_email: string | null;
      lead_source: string | null;
      lead_url: string | null;
    }>;
  }> {
    return get(`/api/events/recent?limit=${limit}`);
  },
  reconcileTags(): Promise<{ ok: boolean; result: ReconcileResult }> {
    return request("POST", "/api/admin/reconcile-tags");
  },
  validation(from: string, to: string): Promise<ValidationReport> {
    return get(
      `/api/admin/validation?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
  },
  reconciliation(from: string, to: string): Promise<TransferReconciliation> {
    return get(
      `/api/stats/reconciliation?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
  },
  pace(opts: {
    from: string;
    to: string;
    granularity: "hour" | "day";
    isaIds?: number[];
  }): Promise<PaceResponse> {
    const sp = new URLSearchParams({
      from: opts.from,
      to: opts.to,
      granularity: opts.granularity,
    });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/pace?${sp.toString()}`);
  },
  hourlyHeatmap(opts: {
    from: string;
    to: string;
    metric?: "successful" | "touches";
    isaIds?: number[];
  }): Promise<HourlyHeatmapResponse> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.metric) sp.set("metric", opts.metric);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/hourly-heatmap?${sp.toString()}`);
  },
  qualityFunnel(from: string, to: string): Promise<QualityFunnelResponse> {
    return get(
      `/api/stats/quality-funnel?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
  },
  settings: {
    get(): Promise<DashboardSettings> {
      return get("/api/settings");
    },
    update(patch: Partial<DashboardSettings>): Promise<DashboardSettings> {
      return request("PUT", "/api/settings", patch);
    },
  },
};
