/**
 * @file apps/web/src/App.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { Route, Routes } from "react-router-dom";
import { AppShellNav } from "./components/AppShellNav.js";
import { Dashboard } from "./pages/Dashboard.js";
import { HandoffWorkbackPage } from "./pages/HandoffWorkbackPage.js";
import { IsaLiveHudPage } from "./pages/IsaLiveHudPage.js";
import { ManagerDashboard } from "./pages/ManagerDashboard.js";
import { ManageJanusPage } from "./pages/ManageJanusPage.js";

export function App() {
  return (
    <>
      <AppShellNav />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/handoff-workback" element={<HandoffWorkbackPage />} />
        <Route path="/live-activity" element={<IsaLiveHudPage />} />
        <Route path="/manager" element={<ManagerDashboard />} />
        <Route path="/manage-janus" element={<ManageJanusPage />} />
      </Routes>
    </>
  );
}
