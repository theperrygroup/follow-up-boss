import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { AuthGate } from "./components/AuthGate.js";
import { Dashboard } from "./pages/Dashboard.js";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthGate>
      <Dashboard />
    </AuthGate>
  </React.StrictMode>,
);
