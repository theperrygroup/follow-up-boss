/**
 * @file apps/web/src/components/PlainInfoTooltip.tsx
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

export interface PlainInfoTooltipProps {
  /** Accessible name for the trigger (e.g. "About recent tag state changes"). */
  label: string;
  /** Plain-text body shown in the floating panel. */
  body: string;
}

/**
 * Compact “i” trigger with hover/focus tooltip (desktop) and tap-to-toggle (coarse pointer),
 * matching `KpiInfoTooltip` interaction patterns.
 */
export function PlainInfoTooltip({ label, body }: PlainInfoTooltipProps) {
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
              zIndex: 80,
            }}
            className="pointer-events-auto transition-opacity duration-150 opacity-100"
            {...getFloatingProps()}
          >
            <div className="max-w-[min(24rem,calc(100vw-2rem))] rounded-xl bg-[#1f2937] p-2.5 text-[13px] leading-snug text-white shadow-lg ring-1 ring-white/10">
              <p className="text-slate-100">{body}</p>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
