import { createContext, useContext } from "react";

/* What AdminGuard learned, for everything under it (spec §6.3):
     { userId, email, role, migrated, signOut, aal, mfaEnrolled, refresh }
   `migrated` is false when admin_whoami is not on the server yet and the
   guard fell back to the profiles.role read — the layout then shows the
   amber "השרת עוד לא עודכן" banner. */
export const AdminSessionContext = createContext({ userId: null, email: null, role: null, migrated: true, signOut: async () => {},
  aal: null, mfaEnrolled: null, refresh: async () => null });
export function useAdminSession() { return useContext(AdminSessionContext); }

/* admin_overview(), polled ONCE by the layout (spec D9) and read by the
   overview screen and the sidebar's counters — not two polls of one query. */
export const OverviewContext = createContext(null);
export function useOverview() { return useContext(OverviewContext); }
