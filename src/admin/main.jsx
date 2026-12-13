/* The admin site's entry (WORKPLAN 176, spec §6.1) — built by
   `npm run build:admin` from admin-site/index.html into admin-site/dist.

   Only the panel: no customer screen, no analytics, no consent banner, no
   service worker. Routes keep their /admin prefix (spec D5), so the same
   AdminApp serves this site and, during the transition, plan…/admin; the
   site's `/` is a 302 to /admin/dashboard in admin-site/netlify.toml, and
   anything outside /admin lands there too. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import "../styles/global.css";
import AdminApp from "./AdminApp.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>
);
