/**
 * @file apps/web/src/components/AppShellNav.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { NavLink } from "react-router-dom";

function navClass(isActive: boolean): string {
  return [
    "rounded-md px-3 py-2 text-sm font-medium transition-colors",
    isActive
      ? "bg-slate-800 text-emerald-300"
      : "text-slate-300 hover:bg-slate-800/80 hover:text-slate-100",
  ].join(" ");
}

export function AppShellNav() {
  return (
    <nav
      className="border-b border-slate-800 bg-slate-900"
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap gap-1 px-4 py-2 lg:px-8">
        <NavLink to="/" end className={({ isActive }) => navClass(isActive)}>
          ISA Dashboard
        </NavLink>
        <NavLink
          to="/handoff-workback"
          className={({ isActive }) => navClass(isActive)}
        >
          Agent work-back
        </NavLink>
        <NavLink
          to="/live-activity"
          className={({ isActive }) => navClass(isActive)}
        >
          Live activity
        </NavLink>
        <NavLink to="/manager" className={({ isActive }) => navClass(isActive)}>
          Manager View
        </NavLink>
        <NavLink
          to="/manage-janus"
          className={({ isActive }) => navClass(isActive)}
        >
          Manage Janus
        </NavLink>
      </div>
    </nav>
  );
}
