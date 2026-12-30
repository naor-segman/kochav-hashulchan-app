import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import AdminGuard             from "./AdminGuard.jsx";
import AdminLayout            from "./layout/AdminLayout.jsx";
import AdminLoginScreen       from "./screens/AdminLoginScreen.jsx";
import AdminResetPasswordScreen from "./screens/AdminResetPasswordScreen.jsx";
import AdminDashboardScreen   from "./screens/AdminDashboardScreen.jsx";
import AdminCustomersScreen   from "./screens/AdminCustomersScreen.jsx";
import AdminCustomerScreen    from "./screens/AdminCustomerScreen.jsx";
import AdminEventsScreen      from "./screens/AdminEventsScreen.jsx";
import AdminEventDetailScreen from "./screens/AdminEventDetailScreen.jsx";
import AdminTemplatesScreen   from "./screens/AdminTemplatesScreen.jsx";
import AdminSettingsScreen    from "./screens/AdminSettingsScreen.jsx";
import AdminPurchasesScreen   from "./screens/AdminPurchasesScreen.jsx";
import AdminPlansScreen       from "./screens/AdminPlansScreen.jsx";
import AdminLimitsScreen      from "./screens/AdminLimitsScreen.jsx";
import AdminOverridesScreen   from "./screens/AdminOverridesScreen.jsx";
import AdminErrorsScreen      from "./screens/AdminErrorsScreen.jsx";
import AdminFeedbackScreen    from "./screens/AdminFeedbackScreen.jsx";
import AdminLeadsScreen       from "./screens/AdminLeadsScreen.jsx";
import AdminAiScreen          from "./screens/AdminAiScreen.jsx";
import AdminAuditScreen       from "./screens/AdminAuditScreen.jsx";
import AdminAdminsScreen      from "./screens/AdminAdminsScreen.jsx";
import AdminNoticeScreen      from "./screens/AdminNoticeScreen.jsx";
import AdminHealthScreen      from "./screens/AdminHealthScreen.jsx";
import AdminGuideScreen       from "./screens/AdminGuideScreen.jsx";

// ── AdminApp ──────────────────────────────────────────────────────────────────
//
// The panel's route tree (WORKPLAN 176, spec §3). Mounted at /admin/* both on
// the admin site (src/admin/main.jsx) and, during the transition, inside the
// customer app.
//
//   /admin/login                     public
//   /admin/reset-password            public — the "שכחתם את הסיסמה?" link sets
//                                    a new password here (a recovery session,
//                                    never just any signed-in browser)
//   AdminGuard — ONCE, around everything else (spec §6.3)
//     AdminLayout — top bar, sidebar / drawer, legend, counters
//       dashboard · customers · customers/:userId · events · events/:eventId
//       purchases · plans · limits · overrides · notice
//       health · errors · feedback · ai · audit · admins · templates · settings
//       guide (מדריך — static)
//
//   Old addresses keep working (bookmarks, links in old emails):
//     users → customers · subscriptions → purchases · activity → audit
//     (the activity screen read a table that never existed — adminNav.test.js)
// ─────────────────────────────────────────────────────────────────────────────

/** A redirect that keeps the query string (?f=…, ?owner=…). */
function Moved({ to }) {
  const { search } = useLocation();
  return <Navigate to={to + search} replace />;
}

export default function AdminApp() {
  return (
    <Routes>
      <Route path="login" element={<AdminLoginScreen />} />
      <Route path="reset-password" element={<AdminResetPasswordScreen />} />

      <Route path="users" element={<Moved to="/admin/customers" />} />
      <Route path="subscriptions" element={<Moved to="/admin/purchases" />} />
      <Route path="activity" element={<Moved to="/admin/audit" />} />

      <Route element={<AdminGuard />}>
        <Route element={<AdminLayout />}>
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboardScreen />} />
          <Route path="customers" element={<AdminCustomersScreen />} />
          <Route path="customers/:userId" element={<AdminCustomerScreen />} />
          <Route path="events" element={<AdminEventsScreen />} />
          <Route path="events/:eventId" element={<AdminEventDetailScreen />} />
          <Route path="leads" element={<AdminLeadsScreen />} />
          <Route path="purchases" element={<AdminPurchasesScreen />} />
          <Route path="plans" element={<AdminPlansScreen />} />
          <Route path="limits" element={<AdminLimitsScreen />} />
          <Route path="overrides" element={<AdminOverridesScreen />} />
          <Route path="notice" element={<AdminNoticeScreen />} />
          <Route path="health" element={<AdminHealthScreen />} />
          <Route path="errors" element={<AdminErrorsScreen />} />
          <Route path="feedback" element={<AdminFeedbackScreen />} />
          <Route path="ai" element={<AdminAiScreen />} />
          <Route path="audit" element={<AdminAuditScreen />} />
          <Route path="admins" element={<AdminAdminsScreen />} />
          <Route path="templates" element={<AdminTemplatesScreen />} />
          <Route path="settings" element={<AdminSettingsScreen />} />
          <Route path="guide" element={<AdminGuideScreen />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
    </Routes>
  );
}
