/**
 * @file apps/web/src/components/FubLeadLink.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { fubLeadUrl } from "../lib/fub.js";

export function FubLeadLink({ fubPersonId }: { fubPersonId: number }) {
  const href = fubLeadUrl(fubPersonId);
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      className="ml-2 inline-flex items-center gap-1 text-xs text-sky-400 underline-offset-2 hover:underline"
    >
      <span>Open in FUB</span>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 opacity-80"
      >
        <path d="M15 3h6v6" />
        <path d="M10 14 21 3" />
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      </svg>
    </a>
  );
}
