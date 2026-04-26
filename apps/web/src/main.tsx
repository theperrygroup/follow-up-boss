import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { Dashboard } from "./pages/Dashboard.js";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Dashboard />
  </React.StrictMode>,
);
