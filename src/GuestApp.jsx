import { lazy, Suspense, useState } from "react";
import { lazyReady } from "./utils/lazyReady.js";
import { chunksFor } from "./routeChunks.js";
import { Routes, Route, useLocation } from "react-router-dom";
import { PageMeta } from "./hooks/usePageMeta.js";
import { usePageAnalytics } from "./hooks/usePageAnalytics.js";
import { useAppUpdate, useGuestPageUpdate, holdsHostApp } from "./hooks/useAppUpdate.js";
import Loading from "./components/feedback/Loading.jsx";

/* The pages a GUEST opens — `/<prefix>/<token>` (utils/guestRoutes.js), each
 * reached from a link the host sent (192 P-11). Root.jsx renders this table
 * instead of App.jsx for those addresses, so a guest's phone never downloads
 * or runs the host's event store and cloud sync. None of these screens reads
 * the host's account or events: each loads its one event by token.
 *
 * `/events/:eventId/entrance` is the host's own door screen and stays in
 * App.jsx; the greeter's are `/entrance/:token` and `/hostess/:token`. */
const RSVPScreen         = lazyReady(() => import("./screens/RSVPScreen.jsx"));
const EventSiteScreen    = lazyReady(() => import("./screens/EventSiteScreen.jsx"));
const CollabScreen       = lazyReady(() => import("./screens/CollabScreen.jsx"));
const InviteScreen       = lazyReady(() => import("./screens/InviteScreen.jsx"));
const GiftScreen         = lazyReady(() => import("./screens/GiftScreen.jsx"));
const GiftWallScreen     = lazyReady(() => import("./screens/GiftWallScreen.jsx"));
const AlbumScreen        = lazyReady(() => import("./screens/AlbumScreen.jsx"));
const AnnouncementScreen = lazyReady(() => import("./screens/AnnouncementScreen.jsx"));
// The greeter's door screen, wrapped in the auth provider it needs (see GuestEntrance.jsx).
const GuestEntrance      = lazyReady(() => import("./GuestEntrance.jsx"));
// Lazy here (192 r3): a mistyped guest link is rare, and as a static import it
// was a chunk every guest page fetched — 6 KB and a stylesheet before the RSVP.
const NotFoundScreen     = lazy(() => import("./screens/NotFoundScreen.jsx"));

// Keeping the page current across a deploy (see useAppUpdate.js). The device
// that runs the host app keeps its service worker up to date from here too;
// a guest's phone installs nothing (192 PWA-07).
function HostDeviceUpdates() { useAppUpdate(); return null; }
function GuestDeviceUpdates() { useGuestPageUpdate(); return null; }

/* The screen each guest address opens, by its name in routeChunks.js. */
const SCREENS = {
  RSVP: RSVPScreen, EventSite: EventSiteScreen, Invite: InviteScreen, Gift: GiftScreen,
  GiftWall: GiftWallScreen, Album: AlbumScreen, Announcement: AnnouncementScreen,
  Collab: CollabScreen, GuestEntrance,
};

/** Load the first screen of `pathname` before the first render, so it
 *  renders without a fallback (utils/lazyReady.js, 192 r3). main.jsx waits
 *  for it — briefly: its chunks are already on the way from index.html.
 *  A static on the component, not an export: this file exports components
 *  only (react-refresh). */
function screenReady(pathname) {
  return Promise.all(chunksFor(pathname).filter(n => SCREENS[n]).map(n => SCREENS[n].ready()));
}

export default function GuestApp() {
  const [hostDevice] = useState(() => holdsHostApp());
  const pathname = useLocation().pathname;
  usePageAnalytics(pathname, undefined);
  return (
    <>
      {hostDevice ? <HostDeviceUpdates /> : <GuestDeviceUpdates />}
      <PageMeta />
      <Routes>
        {/* /gift/:token/wall is listed first for readability, NOT because it must
            be. React Router 7 ranks by specificity, not declaration order. */}
        <Route path="/gift/:token/wall" element={<Suspense fallback={<Loading />}><GiftWallScreen /></Suspense>} />
        <Route path="/gift/:token"      element={<Suspense fallback={<Loading />}><GiftScreen /></Suspense>} />
        <Route path="/rsvp/:token"      element={<Suspense fallback={<Loading />}><RSVPScreen /></Suspense>} />
        <Route path="/invite/:token"    element={<Suspense fallback={<Loading />}><EventSiteScreen /></Suspense>} />
        <Route path="/card/:token"      element={<Suspense fallback={<Loading />}><InviteScreen /></Suspense>} />
        <Route path="/album/:token"     element={<Suspense fallback={<Loading />}><AlbumScreen /></Suspense>} />
        <Route path="/save-the-date/:token" element={<Suspense fallback={<Loading />}><AnnouncementScreen kind="saveTheDate" /></Suspense>} />
        <Route path="/invitation/:token"    element={<Suspense fallback={<Loading />}><AnnouncementScreen kind="invitation" /></Suspense>} />
        <Route path="/collab/:token"    element={<Suspense fallback={<Loading />}><CollabScreen /></Suspense>} />
        {/* The greeter's door screen. `/hostess` stays routed as an alias — it is
            printed on QR codes that are already out in the world. */}
        <Route path="/entrance/:token"  element={<Suspense fallback={<Loading />}><GuestEntrance /></Suspense>} />
        <Route path="/hostess/:token"   element={<Suspense fallback={<Loading />}><GuestEntrance /></Suspense>} />
        <Route path="*" element={<Suspense fallback={<Loading />}><NotFoundScreen hasApp={hostDevice} /></Suspense>} />
      </Routes>
    </>
  );
}
GuestApp.screenReady = screenReady;
