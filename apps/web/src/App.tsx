import { Route, Routes } from "react-router-dom";
import { AppShellNav } from "./components/AppShellNav.js";
import { Dashboard } from "./pages/Dashboard.js";
import { HandoffWorkbackPage } from "./pages/HandoffWorkbackPage.js";
import { ManagerDashboard } from "./pages/ManagerDashboard.js";

export function App() {
  return (
    <>
      <AppShellNav />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/handoff-workback" element={<HandoffWorkbackPage />} />
      </Routes>
    </>
  );
}
