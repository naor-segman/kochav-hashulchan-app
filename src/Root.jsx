import { Suspense } from "react";
import { useLocation } from "react-router-dom";
import { isGuestRoute } from "./utils/guestRoutes.js";
import Loading from "./components/feedback/Loading.jsx";
import { App, GuestApp } from "./firstScreen.js";

/* Two apps behind one address bar (192 P-11).
 *
 * A guest opening an RSVP, invitation or gift link from WhatsApp downloaded
 * and RAN the host's app first: App.jsx sat in the entry chunk, and it mounts
 * the host's event store and its cloud sync (useEvents) above every route —
 * on a guest's phone, for a page that reads one event by token. The guest
 * pages now have a route table of their own (GuestApp.jsx), and the entry
 * holds only this switch; each side is its own chunk, loaded by the address.
 *
 * Moving between the two (a guest page linking to the home page) swaps them;
 * nothing in the host app links into a guest page in the same tab. */

// The first screen's chunks — App or GuestApp, Shell, the screen — are not
// fetched from here: index.html asks for them by address while the entry is
// still downloading (routeChunks.js, 192 r3). An `import()` from this file
// would put every screen one hop from the entry and make Rollup split their
// shared code into dozens of tiny chunks — measured, it made the RSVP page
// slower.

export default function Root() {
  const { pathname } = useLocation();
  return (
    <Suspense fallback={<Loading />}>
      {isGuestRoute(pathname) ? <GuestApp /> : <App />}
    </Suspense>
  );
}
