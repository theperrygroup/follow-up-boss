/**
 * @file apps/web/src/components/janus/JanusSetupCard.tsx
 * @purpose Webhook URL copy targets and Janus extension onboarding copy.
 * @connections apps/web/src/lib/janusSetup.ts
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { useMemo, useState } from "react";
import { janusWebhookUrls } from "../../lib/janusSetup.js";

function CopyButton({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          {label}
        </p>
        <p className="truncate font-mono text-xs text-slate-300" title={value}>
          {value}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void copy()}
        className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function JanusSetupCard() {
  const urls = useMemo(
    () => janusWebhookUrls(typeof window !== "undefined" ? window.location.origin : ""),
    [],
  );

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-base font-semibold text-slate-100">Extension setup (all ISAs)</h2>
      <p className="mt-1 text-sm text-slate-400">
        Every ISA uses the same Dashboard Webhook URL. Each person gets their own Dashboard
        Sync Key from the roster below.
      </p>
      <div className="mt-4 space-y-3">
        <CopyButton label="Dashboard Webhook URL (recommended)" value={urls.primary} />
        <CopyButton label="Workers.dev fallback" value={urls.workersDev} />
        <CopyButton label="Pages preview fallback" value={urls.pagesPreview} />
      </div>
      <ul className="mt-4 list-inside list-disc space-y-1 text-xs text-slate-400">
        <li>
          In Janus extension Settings (v1.12.1), paste the webhook URL into &quot;Dashboard
          Webhook URL&quot;.
        </li>
        <li>
          Paste the per-ISA sync key into &quot;Dashboard Sync Key&quot; (issued when you
          create or rotate below).
        </li>
        <li>
          Production requires a Janus extension build with host permissions for the
          dashboard host; local dev uses <code className="text-slate-300">127.0.0.1:8787</code>.
        </li>
      </ul>
    </section>
  );
}
