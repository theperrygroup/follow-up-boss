/**
 * @file apps/web/src/main.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./styles/index.css";
import { App } from "./App.js";
import { AuthGate } from "./components/AuthGate.js";
import { SettingsProvider } from "./lib/settings.js";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthGate>
        <SettingsProvider>
          <App />
        </SettingsProvider>
      </AuthGate>
    </BrowserRouter>
  </React.StrictMode>,
);
