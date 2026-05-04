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
