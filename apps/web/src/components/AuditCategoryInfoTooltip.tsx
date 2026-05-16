/**
 * @file apps/web/src/components/AuditCategoryInfoTooltip.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
} from "@floating-ui/react";
import { useEffect, useId, useState } from "react";

export interface AuditCategoryInfoTooltipProps {
  /** Short accessible name, e.g. "Qualification Accuracy scoring help". */
  label: string;
  /** Tooltip title line (e.g. “What this measures”). */
  title: string;
  /** Definition + listen-for guidance (plain text). */
  body: string;
}

/**
 * Category “i” with title + body (~300px), hover on desktop and tap on coarse pointers.
 */
export function AuditCategoryInfoTooltip({ label, title, body }: AuditCategoryInfoTooltipProps) {
  const contentId = useId();
  const [open, setOpen] = useState(false);
  const [touchLike, setTouchLike] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const sync = () => setTouchLike(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "top",
    middleware: [offset(8), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  const hover = useHover(context, {
    enabled: !touchLike,
    move: false,
    delay: { open: 200, close: 100 },
  });
  const focus = useFocus(context, { enabled: !touchLike });
  const click = useClick(context, { enabled: touchLike });
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "tooltip" });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    hover,
    focus,
    click,
    dismiss,
    role,
  ]);

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        aria-label={label}
        aria-describedby={open ? contentId : undefined}
        aria-expanded={touchLike ? open : undefined}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-700/60 text-slate-500 transition-colors hover:border-slate-600 hover:text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
        {...getReferenceProps()}
      >
        <svg
          aria-hidden
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      </button>
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            id={contentId}
            style={{
              ...floatingStyles,
              zIndex: 90,
            }}
            className="pointer-events-auto transition-opacity duration-150 opacity-100"
            {...getFloatingProps()}
          >
            <div className="w-[min(20rem,calc(100vw-2rem))] max-w-[320px] rounded-xl border border-slate-700/80 bg-slate-900 p-3 text-[13px] leading-snug text-slate-100 shadow-xl ring-1 ring-white/10">
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-300/90">{title}</p>
              <p className="mt-2 whitespace-pre-wrap text-slate-200">{body}</p>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
