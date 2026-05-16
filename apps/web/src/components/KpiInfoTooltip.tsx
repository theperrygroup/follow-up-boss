/**
 * @file apps/web/src/components/KpiInfoTooltip.tsx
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
import type { KpiTooltipDefinition } from "@fub-isa/shared";
import { KPI_TOOLTIP_GROUPS } from "@fub-isa/shared";

interface Props {
  definition: KpiTooltipDefinition;
}

export function KpiInfoTooltip({ definition }: Props) {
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

  const group = KPI_TOOLTIP_GROUPS[definition.groupId];

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        aria-label={`About ${definition.displayLabel}`}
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
            <div className="max-w-[320px] rounded-xl bg-[#1f2937] p-2.5 text-[13px] leading-snug text-white shadow-lg ring-1 ring-white/10">
              <div className="flex gap-2 border-b border-white/10 pb-2">
                <span
                  aria-hidden
                  className="mt-0.5 w-1 shrink-0 rounded-full"
                  style={{ backgroundColor: group.headerColor, minHeight: "2.5rem" }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                    {group.label}
                  </p>
                  <p className="mt-0.5 font-semibold text-white">{definition.displayLabel}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-400">{definition.rawTag}</p>
                </div>
              </div>
              <div className="mt-2 space-y-2 text-slate-100">
                <p>
                  <span className="font-medium text-white">Meaning: </span>
                  {definition.managementMeaning}
                </p>
                <p>
                  <span className="font-medium text-white">Management insight: </span>
                  {definition.managementInsight}
                </p>
                <p>
                  <span className="font-medium text-white">Audit / reporting: </span>
                  {definition.auditNote}
                </p>
                {definition.patternReferences && definition.patternReferences.length > 0 && (
                  <p className="text-[12px] text-slate-400">
                    {definition.patternReferences.join(" ")}
                  </p>
                )}
              </div>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
