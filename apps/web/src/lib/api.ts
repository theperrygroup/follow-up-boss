/**
 * @file apps/web/src/lib/api.ts
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import type {
  CommunicationVolumePeriod,
  CommunicationVolumeResponse,
  FunnelCohortResponse,
  FunnelEntryKind,
  FunnelWarningsResponse,
  HandoffAgentWorkbackResponse,
  HeatmapMetric,
  HourlyHeatmapResponse,
  IsaActivationHint,
  IsaRow,
  KpiSummary,
  LeaderboardResponse,
  PaceChartMetric,
  PaceResponse,
  ReconcileResult,
  TransferEventsBackfillResult,
  TransferHandoffFunnelDiagnostics,
  TransferHandoffFunnelResponse,
  TransferQaStatus,
  TransferEventDetail,
  TransferReconciliation,
  ValidationReport,
  QaSummaryResponse,
  IsaPipelineSnapshotResponse,
} from "@fub-isa/shared/types";
import type { IsaTag } from "@fub-isa/shared/tags";
import type { CallAuditRating } from "@fub-isa/shared/call-audit-score";
import type { SuspiciousPressureTier } from "@fub-isa/shared/call-audit-recency";
import type { DashboardSettings } from "@fub-isa/shared/dashboard-config";
import type {
  JanusAgentLive,
  JanusAgentPublic,
  JanusSessionStatus,
  JanusSyncPayload,
} from "@fub-isa/shared/janus";

export type IsaSuspiciousRollup = {
  auditSubjectIsaUserId: number;
  totalAudited5d: number;
  flagged5d: number;
  rate5d: number | null;
  totalAudited7d: number;
  flagged7d: number;
  rate7d: number | null;
  totalAudited10d: number;
  flagged10d: number;
  rate10d: number | null;
  rollingPenaltyPoints7d: number;
  escalationStatus: "under_review" | "high_risk_manipulation" | null;
  suspiciousPressure30d?: number | null;
  suspiciousPressureTier30d?: SuspiciousPressureTier | null;
};

export type SuspiciousActivitySummary = {
  window: { from: string; to: string };
  totalFlaggedCalls7d: number;
  isasUnderReview: number;
  isasHighRiskManipulation: number;
  recencyWeightedSuspiciousPressure30d?: number | null;
  recencyWeightedSuspiciousPressureTier30d?: SuspiciousPressureTier | null;
};

/** Row from `GET /api/stats/isa-coaching-summaries` (matches `IsaCoachingRow` in the SPA). */
export type IsaCoachingSummaryApiRow = {
  isaUserId: number;
  isaLabel: string;
  completedAuditCount: number;
  suspiciousFlaggedInView: number;
  currentQaScore: number;
  rawAvgFinalScore: number;
  lowSampleSize: boolean;
  avgNormQualification: number;
  avgNormTransitionQuality: number;
  avgNormAccentIntelligibility: number;
  avgNormSpeakingSpeed: number;
  avgNormSentiment: number;
};

export type RecentEventsCallFilter = "conversation" | "outbound_30_90" | "all";

export type RecentEventsParams = {
  limit?: number;
  beforeOccurredAt?: string;
  beforeId?: number;
  callFilter?: RecentEventsCallFilter;
  /** Multi-select ISA filter — maps to `?isaUserIds=` on the Worker. */
  isaUserIds?: number[];
  /** Both required by the API when either is used (historical window on `tag_events.occurred_at`). */
  fromOccurredAt?: string;
  toOccurredAt?: string;
};

export type RecentEventsRow = {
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
  last_outbound_fub_call_id: number | null;
  last_outbound_called_at: string | null;
  last_outbound_duration_seconds: number | null;
  last_outbound_recording_url: string | null;
  last_outbound_transcript: string | null;
};

export type RecentEventsResponse = {
  rows: RecentEventsRow[];
  hasMore: boolean;
};

export type CallAuditApiResponse = {
  fubCallId: number;
  auditorEmail: string;
  feedContext: "live" | "historical";
  openedFromTagEventId: number | null;
  callCalledAt: string | null;
  scoreQualification: number | null;
  commentQualification: string | null;
  scoreTransitionQuality: number | null;
  commentTransitionQuality: string | null;
  /** Legacy; may be null when using Transition Quality only. */
  scoreHandoff: number | null;
  commentHandoff: string | null;
  scoreTransfer: number | null;
  commentTransfer: string | null;
  scoreAccentIntelligibility: number | null;
  commentAccentIntelligibility: string | null;
  scoreSpeakingSpeed: number | null;
  commentSpeakingSpeed: string | null;
  scoreSentiment: number | null;
  commentSentiment: string | null;
  overallComment: string | null;
  computedFinalScore: number;
  computedFinalRating: CallAuditRating;
  auditStatus: "draft" | "complete";
  auditSubjectIsaUserId: number | null;
  suspiciousActivity: boolean;
  suspiciousReason: string | null;
  suspiciousComment: string | null;
  suspiciousFlaggedAt: string | null;
  suspiciousFlaggedBy: string | null;
  suspiciousPenaltyApplied: number;
  rollingSuspiciousRate7d: number | null;
  rollingSuspiciousPenaltyApplied: number;
  suspiciousEscalationStatus: "under_review" | "high_risk_manipulation" | null;
  createdAt: string;
  updatedAt: string;
};

export type CallAuditPutPatch = Partial<{
  feedContext: "live" | "historical";
  openedFromTagEventId: number | null;
  callCalledAt: string | null;
  auditSubjectIsaUserId: number | null;
  scoreQualification: number | null;
  commentQualification: string | null;
  scoreTransitionQuality: number | null;
  commentTransitionQuality: string | null;
  scoreHandoff: number | null;
  commentHandoff: string | null;
  scoreTransfer: number | null;
  commentTransfer: string | null;
  scoreAccentIntelligibility: number | null;
  commentAccentIntelligibility: string | null;
  scoreSpeakingSpeed: number | null;
  commentSpeakingSpeed: string | null;
  scoreSentiment: number | null;
  commentSentiment: string | null;
  overallComment: string | null;
  suspiciousActivity: boolean;
  suspiciousReason: string | null;
  suspiciousComment: string | null;
}>;

export type CallAuditsBatchResponse = {
  audits: Record<string, CallAuditApiResponse | null>;
  isaSuspiciousRollups: Record<string, IsaSuspiciousRollup>;
};

export type JanusCreateAgentResponse = {
  ok: true;
  agent: JanusAgentPublic;
  plaintextToken: string;
  instructions: string;
};

export type JanusRotateAgentResponse = {
  ok: true;
  agent: JanusAgentPublic;
  plaintextToken: string;
  instructions: string;
};

export type JanusAgentDetailSnapshot = {
  syncTimestamp: number;
  receivedAt: string;
  status: JanusSessionStatus;
  elapsedMs: number;
  totalTouched: number;
  dials: number;
  transfers: number;
  recycled: number;
  agentBusy: number;
  transferFailed: number;
  connectRate: number;
  transferRate: number;
  dialsPerHour: number;
  leads: JanusSyncPayload["leads"];
  log: JanusSyncPayload["log"];
  subdomain: string;
};

export type JanusAgentDetailResponse = {
  ok: true;
  agent: {
    id: string;
    name: string;
    subdomain: string | null;
    status: "active" | "revoked";
    createdAt: string;
    lastSeenAt: string | null;
  };
  latest: JanusAgentDetailSnapshot | null;
  history: Array<{
    syncTimestamp: number;
    receivedAt: string;
    payload: unknown;
  }>;
};

export type JanusLiveResponse = {
  ok: true;
  asOf: string;
  agents: JanusAgentLive[];
};

function buildRecentEventsQuery(params: RecentEventsParams): string {
  const limit = params.limit ?? 50;
  const qs = new URLSearchParams();
  qs.set("limit", String(limit));
  if (params.beforeOccurredAt != null && params.beforeOccurredAt.length > 0) {
    qs.set("beforeOccurredAt", params.beforeOccurredAt);
  }
  if (params.beforeId != null && Number.isFinite(params.beforeId)) {
    qs.set("beforeId", String(params.beforeId));
  }
  if (params.callFilter === "conversation") {
    qs.set("callFilter", "conversation");
  } else if (params.callFilter === "outbound_30_90") {
    qs.set("callFilter", "outbound_30_90");
  }
  if (params.fromOccurredAt != null && params.fromOccurredAt.length > 0) {
    qs.set("fromOccurredAt", params.fromOccurredAt);
  }
  if (params.toOccurredAt != null && params.toOccurredAt.length > 0) {
    qs.set("toOccurredAt", params.toOccurredAt);
  }
  if (params.isaUserIds != null && params.isaUserIds.length > 0) {
    qs.set("isaUserIds", params.isaUserIds.join(","));
  }
  return qs.toString();
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

// `include` so the auth cookie is sent both same-origin (Worker route on
// isa-web.theperry.group) and cross-origin (e.g. *.pages.dev hitting
// fub-isa-api.workers.dev directly). For same-origin it is a no-op.
const FETCH_OPTS: RequestInit = { credentials: "include" };

function httpStatusLine(res: Response): string {
  return `${res.status} ${res.statusText}`.replace(/\s+$/, "");
}

/**
 * Session expired or cookie rejected on a gated `/api/*` call — send the user
 * back to `/` so {@link AuthGate} renders login instead of leaving widgets in a
 * perpetual error state. Skips `/api/auth/me` (anonymous probe) and
 * `/api/auth/login` (invalid-credentials responses).
 */
async function maybeRedirectUnauthorized(
  apiPath: string,
  res: Response,
): Promise<void> {
  if (res.status !== 401 || typeof window === "undefined") return;
  const base = apiPath.split("?")[0] ?? apiPath;
  if (base === "/api/auth/login" || base === "/api/auth/me") return;
  window.location.assign("/");
}

/** Prefer JSON `error` / `message` from the Worker when the response is not ok. */
async function httpErrorMessage(res: Response): Promise<string> {
  const base = httpStatusLine(res);
  const ct = res.headers.get("Content-Type") ?? "";
  if (ct.includes("application/json")) {
    try {
      const j = (await res.json()) as { error?: unknown; message?: unknown };
      if (j.error != null) {
        return `${base}: ${String(j.error)}`;
      }
      if (j.message != null) {
        return `${base}: ${String(j.message)}`;
      }
    } catch {
      return base;
    }
  }
  return base;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, FETCH_OPTS);
  if (!res.ok) {
    await maybeRedirectUnauthorized(path, res);
    throw new Error(await httpErrorMessage(res));
  }
  return (await res.json()) as T;
}

async function requestVoid(path: string, method: string): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, { ...FETCH_OPTS, method });
  if (!res.ok) {
    await maybeRedirectUnauthorized(path, res);
    throw new Error(await httpErrorMessage(res));
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...FETCH_OPTS,
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    await maybeRedirectUnauthorized(path, res);
    throw new Error(await httpErrorMessage(res));
  }
  if (res.status === 204) {
    return {} as T;
  }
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
  communicationVolume(opts: {
    to: string;
    period: CommunicationVolumePeriod;
    isaIds?: number[];
  }): Promise<CommunicationVolumeResponse> {
    const sp = new URLSearchParams({ to: opts.to, period: opts.period });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/communication-volume?${sp.toString()}`);
  },
  isaPipelineSnapshot(opts?: { isaIds?: number[] }): Promise<IsaPipelineSnapshotResponse> {
    const sp = new URLSearchParams();
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    const q = sp.toString();
    return get(
      q ? `/api/stats/isa-pipeline-snapshot?${q}` : `/api/stats/isa-pipeline-snapshot`,
    );
  },
  qaSummary(
    from: string,
    to: string,
    opts?: { isaIds?: number[] },
  ): Promise<QaSummaryResponse> {
    const sp = new URLSearchParams({ from, to });
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/qa-summary?${sp.toString()}`);
  },
  transferEvents(opts: {
    from: string;
    to: string;
    status?: string;
    qaStatus?: string;
    isaIds?: number[];
  }): Promise<{ rows: TransferEventDetail[] }> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.status) sp.set("status", opts.status);
    if (opts.qaStatus) sp.set("qaStatus", opts.qaStatus);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/transfer-events?${sp.toString()}`);
  },
  async downloadTransferEventsCsv(opts: {
    from: string;
    to: string;
    status?: string;
    qaStatus?: string;
    isaIds?: number[];
  }): Promise<void> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.status) sp.set("status", opts.status);
    if (opts.qaStatus) sp.set("qaStatus", opts.qaStatus);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    const csvPath = `/api/stats/transfer-events/export.csv?${sp.toString()}`;
    const res = await fetch(`${API_BASE}${csvPath}`, FETCH_OPTS);
    if (!res.ok) {
      await maybeRedirectUnauthorized(csvPath, res);
      throw new Error(await httpErrorMessage(res));
    }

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
    patch: { active?: boolean; name?: string; email?: string; departed_at?: string | null },
  ): Promise<{ ok: boolean }> {
    return request("PUT", `/api/isas/${id}`, patch);
  },
  isaActivationHints(): Promise<{ rows: IsaActivationHint[] }> {
    return get("/api/isas/activation-hints");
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
  recentEvents(
    params: number | RecentEventsParams = 50,
  ): Promise<RecentEventsResponse> {
    const p: RecentEventsParams = typeof params === "number" ? { limit: params } : params;
    return get(`/api/events/recent?${buildRecentEventsQuery(p)}`);
  },
  callAuditsBatch(callIds: number[]): Promise<CallAuditsBatchResponse> {
    return request<CallAuditsBatchResponse>("POST", "/api/call-audits/batch", { callIds }).then((r) => ({
      audits: r.audits,
      isaSuspiciousRollups: r.isaSuspiciousRollups ?? {},
    }));
  },
  putCallAudit(fubCallId: number, patch: CallAuditPutPatch): Promise<CallAuditApiResponse> {
    return request("PUT", `/api/call-audits/${fubCallId}`, patch);
  },
  deleteCallAudit(fubCallId: number): Promise<void> {
    return requestVoid(`/api/call-audits/${fubCallId}`, "DELETE");
  },
  suspiciousActivitySummary(): Promise<SuspiciousActivitySummary> {
    return get("/api/stats/suspicious-activity-summary");
  },
  isaCoachingSummaries(opts: { lookbackDays: number }): Promise<{ rows: IsaCoachingSummaryApiRow[] }> {
    const sp = new URLSearchParams({ lookbackDays: String(opts.lookbackDays) });
    return get(`/api/stats/isa-coaching-summaries?${sp.toString()}`);
  },
  reconcileTags(): Promise<{ ok: boolean; result: ReconcileResult }> {
    return request("POST", "/api/admin/reconcile-tags");
  },
  /**
   * Dry-run (`apply: false`): returns candidate count matching reconciliation `taggedWithoutTransferEvent`.
   * `apply: true`: inserts stale `transfer_events` rows (rate-limited like reconcile).
   */
  backfillTransferEventsFromLog(opts: {
    from: string;
    to: string;
    isaIds?: number[];
    apply: boolean;
  }): Promise<{ ok: boolean; result: TransferEventsBackfillResult }> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return request(
      "POST",
      `/api/admin/backfill-transfer-events-from-log?${sp.toString()}`,
      { apply: opts.apply },
    );
  },
  validation(
    from: string,
    to: string,
    opts?: { isaIds?: number[] },
  ): Promise<ValidationReport> {
    const sp = new URLSearchParams({ from, to });
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/admin/validation?${sp.toString()}`);
  },
  reconciliation(
    from: string,
    to: string,
    opts?: { isaIds?: number[] },
  ): Promise<TransferReconciliation> {
    const sp = new URLSearchParams({ from, to });
    if (opts?.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/reconciliation?${sp.toString()}`);
  },
  pace(opts: {
    from: string;
    to: string;
    granularity: "hour" | "day";
    isaIds?: number[];
    metric?: PaceChartMetric;
  }): Promise<PaceResponse> {
    const sp = new URLSearchParams({
      from: opts.from,
      to: opts.to,
      granularity: opts.granularity,
    });
    if (opts.metric && opts.metric !== "successful") {
      sp.set("metric", opts.metric);
    }
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/pace?${sp.toString()}`);
  },
  hourlyHeatmap(opts: {
    from: string;
    to: string;
    metric?: HeatmapMetric;
    isaIds?: number[];
  }): Promise<HourlyHeatmapResponse> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.metric) sp.set("metric", opts.metric);
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/stats/hourly-heatmap?${sp.toString()}`);
  },
  transferHandoffFunnel(opts: {
    from: string;
    to: string;
    isaIds?: number[];
    entryKind?: FunnelEntryKind;
  }): Promise<TransferHandoffFunnelResponse> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    if (opts.entryKind) sp.set("entryKind", opts.entryKind);
    return get(`/api/stats/transfer-handoff-funnel?${sp.toString()}`);
  },
  transferHandoffFunnelCohort(opts: {
    from: string;
    to: string;
    stageKey: string;
    isaIds?: number[];
    entryKind?: FunnelEntryKind;
  }): Promise<FunnelCohortResponse> {
    const sp = new URLSearchParams({
      from: opts.from,
      to: opts.to,
      stageKey: opts.stageKey,
    });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    if (opts.entryKind) sp.set("entryKind", opts.entryKind);
    return get(`/api/stats/transfer-handoff-funnel/cohort?${sp.toString()}`);
  },
  handoffAgentWorkback(opts: {
    from: string;
    to: string;
    isaIds?: number[];
    entryKind?: FunnelEntryKind;
  }): Promise<HandoffAgentWorkbackResponse> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    if (opts.entryKind) sp.set("entryKind", opts.entryKind);
    return get(`/api/stats/handoff-agent-workback?${sp.toString()}`);
  },
  transferHandoffFunnelDiagnostics(opts: {
    from: string;
    to: string;
    isaIds?: number[];
  }): Promise<TransferHandoffFunnelDiagnostics> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/admin/transfer-handoff-funnel-diagnostics?${sp.toString()}`);
  },
  funnelWarnings(opts: {
    from: string;
    to: string;
    isaIds?: number[];
  }): Promise<FunnelWarningsResponse> {
    const sp = new URLSearchParams({ from: opts.from, to: opts.to });
    if (opts.isaIds && opts.isaIds.length > 0) {
      sp.set("isaIds", opts.isaIds.join(","));
    }
    return get(`/api/admin/funnel-warnings?${sp.toString()}`);
  },
  settings: {
    get(): Promise<DashboardSettings> {
      return get("/api/settings");
    },
    update(patch: Partial<DashboardSettings>): Promise<DashboardSettings> {
      return request("PUT", "/api/settings", patch);
    },
  },
  manager: {
    overview(): Promise<{
      dials: number;
      dials_yesterday: number;
      conversations: number;
      transfers: number;
      speed_to_lead_seconds_avg: number | null;
      total_talk_time_seconds: number;
      connect_rate_percent: number | null;
      window: { from: string; to_exclusive: string };
      app_tz: string;
      speed_leads_smart_list_id: number | null;
      speed_leads_max_age_days: number;
      speed_leads_list_filter_active: boolean;
    }> {
      return get("/api/manager/overview");
    },
    speedToLeadDetail(): Promise<{
      window: { from: string; to_exclusive: string };
      app_tz: string;
      truncated: boolean;
      speed_leads_smart_list_id: number | null;
      speed_leads_max_age_days: number;
      speed_leads_list_filter_active: boolean;
      rows: Array<{
        fub_person_id: number;
        phone: string | null;
        email: string | null;
        created_at_unix: number;
        first_call_unix: number | null;
        response_seconds: number | null;
      }>;
    }> {
      return get("/api/manager/speed-to-lead-detail");
    },
    leaderboard(): Promise<{
      rows: Array<{
        isa_id: number;
        name: string | null;
        dials: number;
        conversations: number;
        transfers: number;
        talk_time_seconds: number;
        connect_rate: number;
        transfer_rate: number;
        last_activity_at: string | null;
      }>;
      window: { from: string; to_exclusive: string };
    }> {
      return get("/api/manager/leaderboard");
    },
    funnel(): Promise<{
      primary: Array<{
        key: string;
        count: number;
        pct_to_next: number | null;
      }>;
      informational: Array<{ key: string; count: number }>;
      window: { from: string; to_exclusive: string };
    }> {
      return get("/api/manager/funnel");
    },
    channels(): Promise<{
      rows: Array<{
        isa_id: number;
        name: string | null;
        calls: number;
        sms: number;
        email: number;
      }>;
      team_sms_response_rate?: number | null;
      window: { from: string; to_exclusive: string };
    }> {
      return get("/api/manager/channels");
    },
    hourly(isaId?: number): Promise<{
      hours: Array<{
        hour_bucket: string;
        dials: number;
        conversations: number;
        transfers: number;
        talk_time_seconds: number;
      }>;
      source: string;
      isa_id: number | null;
      window: { from: string; to_exclusive: string };
    }> {
      const q =
        isaId != null && Number.isFinite(isaId)
          ? `?isa_id=${encodeURIComponent(String(isaId))}`
          : "";
      return get(`/api/manager/hourly${q}`);
    },
    sources(): Promise<{
      rows: Array<{
        source: string;
        dials: number;
        conversations: number;
        transfers: number;
        talk_time_seconds: number;
        unique_leads_dialed: number;
        conversation_rate: number;
        transfer_rate: number;
      }>;
      window: { from: string; to_exclusive: string };
    }> {
      return get("/api/manager/sources");
    },
    inferAppointments(): Promise<{ processed: number; showed: number; noShow: number }> {
      return request("POST", "/api/manager/infer-appointments");
    },
  },
  janus: {
    listAgents(): Promise<{ ok: true; agents: JanusAgentPublic[] }> {
      return get("/api/janus/agents");
    },
    createAgent(body: {
      name: string;
      subdomain?: string;
    }): Promise<JanusCreateAgentResponse> {
      return request("POST", "/api/janus/agents", body);
    },
    rotateAgent(id: string): Promise<JanusRotateAgentResponse> {
      return request("POST", `/api/janus/agents/${encodeURIComponent(id)}/rotate`);
    },
    revokeAgent(id: string): Promise<{ ok: true; agent: JanusAgentPublic }> {
      return request("POST", `/api/janus/agents/${encodeURIComponent(id)}/revoke`);
    },
    agentDetail(id: string): Promise<JanusAgentDetailResponse> {
      return get(`/api/agents/${encodeURIComponent(id)}`);
    },
    live(): Promise<JanusLiveResponse> {
      return get("/api/agents/live");
    },
  },
};
