/**
 * @file apps/web/src/components/janus/JanusTokenRevealDialog.tsx
 * @purpose One-time display of a Janus Bearer plaintext token after create/rotate.
 * @connections apps/web/src/pages/ManageJanusPage.tsx
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-20
 */

import { useEffect, useState } from "react";

interface Props {
  open: boolean;
  agentName: string;
  plaintextToken: string;
  instructions: string;
  onAcknowledge: () => void;
}

export function JanusTokenRevealDialog({
  open,
  agentName,
  plaintextToken,
  instructions,
  onAcknowledge,
}: Props) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  if (!open) return null;

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(plaintextToken);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="janus-token-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-amber-700/60 bg-slate-950 p-5 shadow-2xl">
        <h2 id="janus-token-title" className="text-lg font-semibold text-amber-100">
          Dashboard Sync Key — {agentName}
        </h2>
        <p className="mt-2 text-sm text-amber-200/90">
          Copy this key now. It will not be shown again. Store it securely and paste it into
          the Janus extension Settings → &quot;Dashboard Sync Key&quot;.
        </p>
        <p className="mt-2 text-xs text-slate-400">{instructions}</p>
        <div className="mt-4 flex gap-2">
          <input
            type="text"
            readOnly
            value={plaintextToken}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
            onFocus={(e) => e.target.select()}
          />
          <button
            type="button"
            onClick={() => void copyToken()}
            className="shrink-0 rounded-lg border border-sky-700 bg-sky-900/50 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-900/80"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <button
          type="button"
          onClick={onAcknowledge}
          className="mt-5 w-full rounded-lg bg-amber-800/80 px-4 py-2.5 text-sm font-medium text-amber-50 hover:bg-amber-800"
        >
          I have saved this key
        </button>
      </div>
    </div>
  );
}
