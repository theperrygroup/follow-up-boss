import { useEffect, useState } from "react";
import { TAG_COLORS, TAG_LABELS } from "@fub-isa/shared/tags";
import type { IsaTag } from "@fub-isa/shared/tags";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";
import { fubLeadUrl } from "../lib/fub.js";
import { FubLeadLink } from "./FubLeadLink.js";

interface Row {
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
}

export type LiveFeedVariant = "panel" | "hud";

export interface LiveFeedProps {
  /** Embedded dashboard column vs full-page HUD layout */
  variant?: LiveFeedVariant;
  /** Max rows from `recentEvents` (default 30 panel, 64 hud) */
  limit?: number;
}

const POLL_MS = 8000;

export function LiveFeed({ variant = "panel", limit: limitProp }: LiveFeedProps) {
  const limit = limitProp ?? (variant === "hud" ? 64 : 30);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const r = await api.recentEvents(limit);
        if (!cancelled) {
          setRows(r.rows as Row[]);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = window.setTimeout(tick, POLL_MS);
        }
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [limit]);

  const title =
    variant === "hud" ? (
      <h3 className="text-base font-semibold uppercase tracking-wider text-slate-200">
        Live activity
      </h3>
    ) : (
      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
        Recent tag state changes
      </h3>
    );

  const listMaxClass =
    variant === "hud" ? "max-h-[min(85vh,56rem)]" : "max-h-96";

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          {title}
          <p className="mt-1 max-w-xl text-xs leading-snug text-slate-500">
            Leads that currently carry an ISA tag, ordered by the last time that tag
            appeared in our state table. Removed tags disappear here; if a tag is
            re-applied later, it shows with the newer time—not necessarily a brand-new
            lead.
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          polling every 8s
        </span>
      </div>
      {error && (
        <p className="mt-2 rounded bg-red-900/40 px-2 py-1 text-xs text-red-300">{error}</p>
      )}
      <ul className={`mt-3 space-y-2 overflow-y-auto pr-1 ${listMaxClass}`}>
        {loading && (
          <li className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            Loading…
          </li>
        )}
        {!loading &&
          rows.map((r) => {
            const primaryHref = r.lead_url ?? fubLeadUrl(r.fub_person_id);
            return (
              <li
                key={r.id}
                className="rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: `${TAG_COLORS[r.tag]}20`,
                      color: TAG_COLORS[r.tag],
                    }}
                  >
                    {TAG_LABELS[r.tag]}
                  </span>
                  <span className="text-xs text-slate-500">
                    {new Date(r.occurred_at).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-slate-200">
                  <span className="font-medium">{r.isa_name ?? `User #${r.isa_user_id ?? "?"}`}</span>{" "}
                  touched lead{" "}
                  <a
                    className="text-sky-400 underline-offset-2 hover:underline"
                    href={primaryHref}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {r.lead_phone ?? r.lead_email ?? `#${r.fub_person_id}`}
                  </a>
                  <FubLeadLink fubPersonId={r.fub_person_id} />
                  {r.lead_source ? ` · ${r.lead_source}` : ""}
                </p>
              </li>
            );
          })}
        {!loading && rows.length === 0 && (
          <li className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            No events yet.
          </li>
        )}
      </ul>
    </div>
  );
}
