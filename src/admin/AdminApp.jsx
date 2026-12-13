import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import AdminGuard             from "./AdminGuard.jsx";
import AdminLayout            from "./layout/AdminLayout.jsx";
import AdminLoginScreen       from "./screens/AdminLoginScreen.jsx";
import AdminDashboardScreen   from "./screens/AdminDashboardScreen.jsx";
import AdminCustomersScreen   from "./screens/AdminCustomersScreen.jsx";
import AdminCustomerScreen    from "./screens/AdminCustomerScreen.jsx";
import AdminEventsScreen      from "./screens/AdminEventsScreen.jsx";
import AdminPendingScreen     from "./screens/AdminPendingScreen.jsx";
import AdminEventDetailScreen from "./screens/AdminEventDetailScreen.jsx";
import AdminTemplatesScreen   from "./screens/AdminTemplatesScreen.jsx";
import AdminSettingsScreen    from "./screens/AdminSettingsScreen.jsx";
import AdminSubscriptionsScreen from "./screens/AdminSubscriptionsScreen.jsx";
import AdminErrorsScreen      from "./screens/AdminErrorsScreen.jsx";
import AdminFeedbackScreen    from "./screens/AdminFeedbackScreen.jsx";

// ── AdminApp ──────────────────────────────────────────────────────────────────
//
// The panel's route tree (WORKPLAN 176, spec §3). Mounted at /admin/* both on
// the admin site (src/admin/main.jsx) and, during the transition, inside the
// customer app.
//
//   /admin/login                     public
//   AdminGuard — ONCE, around everything else (spec §6.3)
//     AdminLayout — top bar, sidebar / drawer, legend, counters
//       dashboard · customers · customers/:userId · events
//       plans · limits · overrides · ai · audit · admins   (track 3; "בשלב הבא" until then)
//     Not yet in the layout — each still draws its own top bar until track 3
//     rewrites it on the new components, so they render outside the frame
//     rather than with two bars:
//       events/:eventId · purchases · errors · feedback · templates · settings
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
          <Route path="plans" element={<AdminPendingScreen title="חבילות ומחירים" modes="code" explainer="המחירים ותוכן החבילות קבועים בקוד — בכוונה." />} />
          <Route path="limits" element={<AdminPendingScreen title="מגבלות שימוש" modes="control" explainer="חמש המגבלות שהשרת אוכף, והשימוש בפועל לידן." />} />
          <Route path="overrides" element={<AdminPendingScreen title="חריגות לאירועים" modes="control" explainer="כל אירוע שקיבל משהו מעבר לברירת המחדל." />} />
          <Route path="ai" element={<AdminPendingScreen title="שימוש ב־AI" modes="view" explainer="כמה זיהויי AI נעשו, באילו אירועים ובאיזה חשבון." />} />
          <Route path="audit" element={<AdminPendingScreen title="יומן פעולות" modes="view" explainer="כל פעולה של מנהל: מי, מתי, מה היה ומה נהיה." />} />
          <Route path="admins" element={<AdminPendingScreen title="מנהלים" modes="control" explainer="מי יכול להיכנס לפאנל." />} />
        </Route>
        <Route path="purchases" element={<AdminSubscriptionsScreen />} />
        <Route path="errors" element={<AdminErrorsScreen />} />
        <Route path="feedback" element={<AdminFeedbackScreen />} />
        <Route path="templates" element={<AdminTemplatesScreen />} />
        <Route path="settings" element={<AdminSettingsScreen />} />
      </Route>

      <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
    </Routes>
  );
}
