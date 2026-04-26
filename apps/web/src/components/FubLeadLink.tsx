import { fubLeadUrl } from "../lib/fub.js";

export function FubLeadLink({ fubPersonId }: { fubPersonId: number }) {
  return (
    <a
      href={fubLeadUrl(fubPersonId)}
      target="_blank"
      rel="noreferrer"
      title="Open in Follow Up Boss"
      aria-label="Open lead in Follow Up Boss"
      className="ml-1 inline-flex h-4 w-4 align-[-2px] text-slate-400 hover:text-sky-400"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M15 3h6v6" />
        <path d="M10 14 21 3" />
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      </svg>
    </a>
  );
}
