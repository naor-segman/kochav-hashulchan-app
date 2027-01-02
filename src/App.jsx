import { useCallback, useEffect, useMemo, Suspense } from "react";
// Every lazy() below is React.lazy plus .ready() (192 r3): main.jsx loads the
// first screen before the first render, so it commits without a fallback that
// React would hold up for 300 ms. See utils/lazyReady.js and screenReady at the
// end of this file.
import { lazyReady as lazy } from "./utils/lazyReady.js";
import { chunksFor } from "./routeChunks.js";
import { useAppUpdate } from "./hooks/useAppUpdate.js";
import { startDestination } from "./utils/startNext.js";
import { PageMeta } from "./hooks/usePageMeta.js";
import {
  Routes, Route, Navigate,
  useNavigate, useParams, useLocation,
} from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { uid } from "./utils/uid.js";
import { duplicateEvent } from "./utils/eventHelpers.js";
import { AuthProvider, useAuth, storedSessionUser } from "./hooks/useAuth.js";
import RootGate from "./components/layout/RootGate.jsx";
import { useEvents }        from "./hooks/useEvents.js";
import { track, EVENTS } from "./lib/analytics.js";
import { usePageAnalytics } from "./hooks/usePageAnalytics.js";
import { useToast }         from "./hooks/useToast.js";
import { usePlan }          from "./hooks/usePlan.js";
import { isEventDeleteLocked } from "./utils/entitlement.js";
import { useActiveEvent }   from "./hooks/useActiveEvent.js";
import { useCollabSync }    from "./hooks/useCollabSync.js";
import { useSyncErrorToast } from "./hooks/useSyncErrorToast.js";
import { useMigration, MIGRATION_STATUS } from "./hooks/useMigration.js";
import { SYNC_STATUS } from "./utils/cloudSync.js";
import { eventSaveState } from "./utils/saveState.js";
import { isSharedWithMe } from "./utils/eventManagers.js";
import { canCreateEvent } from "./utils/featureGates.js";
import Toast              from "./components/feedback/Toast.jsx";
import NotFoundScreen     from "./screens/NotFoundScreen.jsx";
import Loading           from "./components/feedback/Loading.jsx";
import HostPreviewGate   from "./components/layout/HostPreviewGate.jsx";
/* The host's own screens, lazy (audit 3.10, H6). They were eager, so a GUEST
   opening /rsvp/:token or /invite/:token from a WhatsApp link — on a phone, on
   whatever network the hall has — downloaded the dashboard, the event map, the
   account screen, the three auth forms and the 32 KB of tour copy (through
   Shell) before their own page: the entry chunk was ~773 KB / 228 KB gzip with
   a stub Supabase env. Every route that renders one of these wraps it in
   Suspense; a host who is signed in pays one more parallel request on their
   first screen. */
const Shell              = lazy(() => import("./components/layout/Shell.jsx"));
const MigrationBanner    = lazy(() => import("./components/migration/MigrationBanner.jsx"));
const DashboardScreen    = lazy(() => import("./screens/DashboardScreen.jsx"));
const EventHubScreen     = lazy(() => import("./screens/EventHubScreen.jsx"));
const StartScreen        = lazy(() => import("./screens/StartScreen.jsx"));
const EventSetupScreen   = lazy(() => import("./screens/EventSetupScreen.jsx"));
const LoginScreen        = lazy(() => import("./screens/LoginScreen.jsx"));
const SignupScreen       = lazy(() => import("./screens/SignupScreen.jsx"));
const ResetPasswordScreen = lazy(() => import("./screens/ResetPasswordScreen.jsx"));
const AccountScreen      = lazy(() => import("./screens/AccountScreen.jsx"));
const AuthCallbackScreen = lazy(() => import("./screens/AuthCallbackScreen.jsx"));
import { useStorageWarnings } from "./hooks/useStorageWarnings.js";
import { ALBUM_ENABLED } from "./data/features.js";
import EmbeddedPhotoSweep from "./components/feedback/EmbeddedPhotoSweep.jsx";
// Lazy-load the entire admin subtree — Supabase and admin screens never
// appear in the customer-facing initial bundle.
// Heavy authenticated screens. SeatingScreen alone drags in @dnd-kit, and a
// first-time visitor on the marketing page has no use for any of them — keeping
// them eager meant downloading the whole app before signup.
const TableBuilderScreen = lazy(() => import("./screens/TableBuilderScreen.jsx"));
const GuestManagerScreen = lazy(() => import("./screens/GuestManagerScreen.jsx"));
const ConstraintsScreen  = lazy(() => import("./screens/ConstraintsScreen.jsx"));
const SeatingScreen      = lazy(() => import("./screens/SeatingScreen.jsx"));
// The one day-of screen. /checkin and /hostess were separate lazy modules that
// did nothing but render this one in a given mode — two extra chunks for a
// prop. They are aliases in the route table now; the URLs are unchanged,
// because they are printed on QR codes already out in the world.
const EntranceScreen     = lazy(() => import("./screens/EntranceScreen.jsx"));
const LandingScreen      = lazy(() => import("./screens/LandingScreen.jsx"));

const AdminApp       = lazy(() => import("./admin/AdminApp.jsx"));
const SiteNoticeGate = lazy(() => import("./components/layout/SiteNoticeGate.jsx"));   // the owner's notice (176), after the first paint
const PricingScreen  = lazy(() => import("./screens/PricingScreen.jsx"));
const CheckoutScreen = lazy(() => import("./screens/CheckoutScreen.jsx"));
const SampleInvitationScreen = lazy(() => import("./screens/SampleInvitationScreen.jsx"));
/* Marketing service pages (checklist 87). One chunk each and lazy like the rest
   of the marketing site: a visitor who lands on /services/seating from a search
   result should download that page, not the other five. */
const SeatingServiceScreen   = lazy(() => import("./screens/services/SeatingServiceScreen.jsx"));
const EventSiteServiceScreen = lazy(() => import("./screens/services/EventSiteServiceScreen.jsx"));
const PlanningServiceScreen  = lazy(() => import("./screens/services/PlanningServiceScreen.jsx"));
const RsvpServiceScreen      = lazy(() => import("./screens/services/RsvpServiceScreen.jsx"));
const EventDayServiceScreen  = lazy(() => import("./screens/services/EventDayServiceScreen.jsx"));
const GiftsServiceScreen     = lazy(() => import("./screens/services/GiftsServiceScreen.jsx"));
// The host's previews of two guest pages, from local data (the guest routes
// themselves are in GuestApp.jsx).
const EventSiteScreen = lazy(() => import("./screens/EventSiteScreen.jsx"));
// App screens — lazy to keep initial bundle lean
const CostScreen          = lazy(() => import("./screens/CostScreen.jsx"));
const TasksScreen         = lazy(() => import("./screens/TasksScreen.jsx"));
const AnnouncementsEditorScreen = lazy(() => import("./screens/AnnouncementsEditorScreen.jsx"));
const VendorsScreen             = lazy(() => import("./screens/VendorsScreen.jsx"));
const MessagesScreen            = lazy(() => import("./screens/MessagesScreen.jsx"));
const NameTagsScreen            = lazy(() => import("./screens/NameTagsScreen.jsx"));
// NOT AlbumScreen — that is the GUEST page at /album/:token (GuestApp.jsx).
// This is the host's side of the same album (checklist 57).
const AlbumManagerScreen        = lazy(() => import("./screens/AlbumManagerScreen.jsx"));
const AnnouncementScreen        = lazy(() => import("./screens/AnnouncementScreen.jsx"));
const RSVPResponsesScreen = lazy(() => import("./screens/RSVPResponsesScreen.jsx"));
const CollabReviewScreen  = lazy(() => import("./screens/CollabReviewScreen.jsx"));
const EventSiteEditorScreen = lazy(() => import("./screens/EventSiteEditorScreen.jsx"));
const ShareLinksScreen      = lazy(() => import("./screens/ShareLinksScreen.jsx"));
const EventHistoryScreen    = lazy(() => import("./screens/EventHistoryScreen.jsx"));
const JoinEventScreen       = lazy(() => import("./screens/JoinEventScreen.jsx"));
// Legal / policy pages — lazy, rarely visited
const HelpScreen          = lazy(() => import("./screens/HelpScreen.jsx"));
const FeedbackScreen      = lazy(() => import("./screens/FeedbackScreen.jsx"));
const PrivacyScreen       = lazy(() => import("./screens/PrivacyScreen.jsx"));
const TermsScreen         = lazy(() => import("./screens/TermsScreen.jsx"));
const RefundScreen        = lazy(() => import("./screens/RefundScreen.jsx"));
const AccessibilityScreen = lazy(() => import("./screens/AccessibilityScreen.jsx"));

// ── Event layout + nested routes ─────────────────────────────────────────────
// Rendered for every /events/:eventId/* path.
// Reads eventId from the URL, validates it, provides patchEvent/go/showToast
// to child screens using the same prop API they already use.

function EventRoutes({ events, patchEventById, showToast, toast, syncStatus, refusedIds, ready, adoptRestored, onLeaveEvent }) {
  const { eventId } = useParams();
  const navigate    = useNavigate();
  const location    = useLocation();
  const activeEvent = useActiveEvent(events, eventId);

  // All hooks must be called before any conditional return (Rules of Hooks).
  const patchEvent = useCallback(
    (patch) => patchEventById(eventId, patch),
    [eventId, patchEventById],
  );

  // "hub" (or an empty screen) is the event's own front page at /events/:id.
  // Everything else keeps the shape it already had, so no screen had to change
  // the way it calls go().
  const go = useCallback((screen, newEventId) => {
    window.scrollTo(0, 0);
    const id = newEventId || eventId;
    const to = screen === "dashboard" ? "/app"
      : !screen || screen === "hub" ? `/events/${id}`
      : `/events/${id}/${screen}`;
    // Tapping the tab you are already on used to push a second entry for the
    // same page, so the next Back did nothing (audit 192 SS-07). It still
    // brings you to the top of the screen; it just is not a step in history.
    if (to === window.location.pathname) return;
    navigate(to);
  }, [navigate, eventId]);

  // Keep the shared collaborative table and this event's guest list in sync,
  // both ways, while the event is open. No-op unless collab is enabled + synced.
  // Not while the account's session is lost (resync check): its writes went
  // out without a session. It re-reads the table once the host is back.
  const { cloudPaused, user } = useAuth();
  useCollabSync(cloudPaused ? null : activeEvent, patchEvent, showToast);

  // Unknown event ID → wait for cloud sync before bouncing to dashboard.
  // Without this guard, a bookmarked URL on a fresh device would immediately
  // redirect before cloud events have loaded.
  if (!activeEvent) {
    // A bookmarked event URL on a fresh device waits here for the cloud pull.
    // That was a blank white page for as long as the fetch took — on venue wifi,
    // seconds — with nothing to say the app was working.
    //
    // `ready` is the half that was missing, and without it this guard fired on
    // EVERY full page load of an event screen for a LOGGED-IN host. syncStatus
    // starts LOCAL_ONLY, `supabase.auth.getSession()` is async, and until it
    // resolves `events` still holds the guest bucket — so `activeEvent` was
    // undefined and the host landed on the dashboard. Measured: /seating,
    // /share and 14 more bounced to /app; /entrance and /checkin did not, and
    // the only difference between them was that those two were already being
    // handed the auth-loading flag. Refresh, a bookmark, a PWA cold start and
    // a link mailed to yourself all hit it.
    if (!ready || syncStatus === SYNC_STATUS.SYNCING) return <Loading label="טוענים את האירוע…" />;
    // Said on arrival, not swallowed: the host could not tell a deleted event
    // from one in another account or one not synced yet (audit 192 SS-11).
    return <Navigate to="/app" replace state={{ missingEvent: location.pathname }} />;
  }

  // Derive the active screen from the path RELATIVE to this event, not from the
  // last segment: `/events/:id` (the hub) has no trailing segment of its own,
  // and taking the last one made the screen name the event id.
  const rest   = location.pathname.replace(`/events/${eventId}`, "").replace(/^\/+/, "");
  const screen = rest === "" ? "hub" : rest.split("/")[0];

  const sp = { activeEvent, patchEvent, go, showToast };
  const saveRefused = !!refusedIds?.includes(activeEvent.id);
  // For the two screens that say "saved" themselves — the header chip's state (107).
  const saveState = eventSaveState({ signedIn: !!user, cloudPaused, syncStatus, refused: saveRefused, event: activeEvent });

  return (
    <Suspense fallback={<Loading label="טוענים את האירוע…" />}>
    <Shell screen={screen} activeEvent={activeEvent} go={go} syncStatus={syncStatus} saveRefused={saveRefused} showToast={showToast}>
      {/* Photos still inside the event as base64 go to Storage once it has a
          cloud row (192 SI-07) — after signing up, or after a failed upload. */}
      <EmbeddedPhotoSweep ev={activeEvent} patchEvent={patchEvent} />
      {/* Screen-level boundary. The root one in main.jsx swallows the WHOLE app
          — nav, event, everything — when a single lazy chunk fails to load,
          which is exactly what happens to an open tab after a deploy. Keyed on
          the path so navigating away is itself the recovery. */}
      <ErrorBoundary key={location.pathname}>
      <Routes>
        <Route path="setup"       element={<Suspense fallback={<Loading />}><EventSetupScreen {...sp} saveState={saveState} userId={user?.id ?? null} onLeaveEvent={onLeaveEvent} /></Suspense>} />
        <Route path="tables"      element={<Suspense fallback={<Loading />}><TableBuilderScreen {...sp} /></Suspense>} />
        <Route path="guests"      element={<Suspense fallback={<Loading />}><GuestManagerScreen {...sp} /></Suspense>} />
        <Route path="constraints" element={<Suspense fallback={<Loading />}><ConstraintsScreen {...sp} /></Suspense>} />
        <Route path="seating"     element={<Suspense fallback={<Loading />}><SeatingScreen {...sp} /></Suspense>} />
        <Route path="site"        element={<Suspense fallback={<Loading />}><EventSiteEditorScreen {...sp} saveState={saveState} /></Suspense>} />
        <Route path="share"       element={<Suspense fallback={<Loading />}><ShareLinksScreen {...sp} /></Suspense>} />
        {/* 195.7a — earlier versions of the event, and putting one back. */}
        <Route path="history"     element={<Suspense fallback={<Loading />}><EventHistoryScreen activeEvent={activeEvent} showToast={showToast} onRestored={adoptRestored} /></Suspense>} />
        <Route path="rsvps"       element={<Suspense fallback={<Loading />}><RSVPResponsesScreen {...sp} syncStatus={syncStatus} /></Suspense>} />
        <Route path="collab"      element={<Suspense fallback={<Loading />}><CollabReviewScreen {...sp} /></Suspense>} />
        <Route path="costs"       element={<Suspense fallback={<Loading />}><CostScreen key={activeEvent.id} saveState={saveState} activeEvent={activeEvent} patchEvent={patchEvent} go={go} showToast={showToast} /></Suspense>} />
        <Route path="tasks"       element={<Suspense fallback={<Loading />}><TasksScreen activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} /></Suspense>} />
        <Route path="announce"    element={<Suspense fallback={<Loading />}><AnnouncementsEditorScreen saveState={saveState} activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} /></Suspense>} />
        <Route path="vendors"     element={<Suspense fallback={<Loading />}><VendorsScreen view="booked" activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} go={go} /></Suspense>} />
        {/* 167: the same suppliers, before they are closed. */}
        <Route path="quotes"      element={<Suspense fallback={<Loading />}><VendorsScreen view="quotes" activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} go={go} /></Suspense>} />
        <Route path="messages"    element={<Suspense fallback={<Loading />}><MessagesScreen activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} /></Suspense>} />
        <Route path="nametags"    element={<Suspense fallback={<Loading />}><NameTagsScreen activeEvent={activeEvent} patchEvent={patchEvent} showToast={showToast} /></Suspense>} />
        {/* Hidden, not deleted (172): an old bookmark lands on the event, not on a screen that is not offered. */}
        <Route path="album"       element={ALBUM_ENABLED
          ? <Suspense fallback={<Loading />}><AlbumManagerScreen activeEvent={activeEvent} showToast={showToast} go={go} /></Suspense>
          : <Navigate to=".." relative="path" replace />} />
        {/* The event's front page. This used to redirect to `setup`, which is
            why opening an event dropped a first-time host straight into a form
            with no idea what the other thirteen screens were for. */}
        <Route index              element={<Suspense fallback={<Loading />}><EventHubScreen {...sp} /></Suspense>} />
        {/* Without this, /events/:id/typo matched `/events/:eventId/*` at the
            top level and then matched nothing here — the Shell rendered with a
            blank body and no error. The top-level catch-all cannot reach it. */}
        <Route path="*"           element={<NotFoundScreen landmark={false} />} />
      </Routes>
      </ErrorBoundary>
      <Toast msg={toast?.msg} variant={toast?.variant} />
    </Shell>
    </Suspense>
  );
}

// Host-only preview of the event site, rendered from local (owned) event data.
function EventSitePreview({ events, ready, syncStatus }) {
  const { eventId } = useParams();
  return (
    <HostPreviewGate events={events} eventId={eventId} ready={ready} syncStatus={syncStatus}>
      {ev => <Suspense fallback={<Loading />}><EventSiteScreen localEvent={ev} /></Suspense>}
    </HostPreviewGate>
  );
}

// Host-only draft preview of a Save-the-Date / invitation. Renders from local
// data so the host sees the page before publishing — and before the event has
// ever been synced to the cloud, where the public route would find nothing.
function AnnouncementPreview({ events, ready, syncStatus }) {
  const { eventId, kind } = useParams();
  const safeKind = kind === "saveTheDate" ? "saveTheDate" : "invitation";
  return (
    <HostPreviewGate events={events} eventId={eventId} ready={ready} syncStatus={syncStatus}>
      {ev => <Suspense fallback={<Loading />}><AnnouncementScreen kind={safeKind} localEvent={ev} /></Suspense>}
    </HostPreviewGate>
  );
}

// ── Root app ──────────────────────────────────────────────────────────────────

// The provider has to sit ABOVE every useAuth() consumer, and App itself is one
// of them — hence the split. main.jsx is untouched.
export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

function AppRoutes() {
  const { user, loading: authLoading, cloudPaused }                     = useAuth();
  const { events, addEvent, removeEvent, patchEventById, syncStatus, syncNote, syncErrorSaid, refusedIds, syncNotice, eventsReady, cloudCapped,
          loadFailed, retryLoad, adoptRestored,
          guestDrafts, adoptGuestDrafts, declineGuestDrafts }                = useEvents(user, { paused: cloudPaused });
  // A signed-in device whose session is still being restored, or whose list
  // is still on its way from the cloud with nothing local yet. The signed-out
  // start form drawn in that window took the host's new event into the
  // logged-out bucket (audit SY-06), and on a fresh device invited a duplicate.
  const restoringAccount = (authLoading && !!storedSessionUser())
    || (!!user && events.length === 0 && (!eventsReady || syncStatus === SYNC_STATUS.SYNCING));
  const { toast, showToast }                                            = useToast();
  // No event in scope here — AppRoutes sits above /events/:eventId — so this is
  // the account-level form, used for nothing but the event allowance below.
  // Every real gate asks usePlan(ev).
  const { unpaidEvents, purchases }                                     = usePlan();
  const navigate                                                        = useNavigate();
  // Logged-out drafts on this browser are offered, not taken (33d).
  const migration = useMigration(events, patchEventById, user,
    { guestDrafts, adoptGuestDrafts, declineGuestDrafts, ready: eventsReady, paused: cloudPaused });

  // Keep this tab on the deployed build. See useAppUpdate — the browser's own
  // update check is far too lazy for a link handed to hundreds of guests, and
  // the reload waits for a moment when it will not interrupt anyone.
  useAppUpdate();

  // Pageviews (token-scrubbed path) and identify — two separate effects, so a
  // session restoring after first paint is not a second pageview (37c).
  const pathname = useLocation().pathname;
  usePageAnalytics(pathname, user?.id);

  // The offer to bring a logged-out draft into the account lives on /app
  // only (audit SY-10): a host who signs in and goes straight to an event was
  // never told it exists. Once per session, wherever they are.
  useEffect(() => {
    if (!guestDrafts.length || pathname === "/app") return;
    let told = false;
    try { told = sessionStorage.getItem("unica_drafts_told") === "1"; sessionStorage.setItem("unica_drafts_told", "1"); } catch { /* blocked */ }
    if (!told) showToast("במכשיר הזה יש אירוע שנוצר בלי חשבון. בעמוד \"האירועים שלי\" אפשר לצרף אותו לחשבון.");
  }, [guestDrafts.length, pathname, showToast]);


  // A toast when a cloud write fails — a server ceiling said once, not on
  // every retry (useSyncErrorToast).
  useSyncErrorToast(syncStatus, syncNote, syncErrorSaid, showToast);

  // What the merge did that the host would not otherwise see — an event or a
  // guest deleted on another device (audit SY-09, G1-08).
  useEffect(() => {
    if (syncNotice?.text) showToast(syncNotice.text, syncNotice.variant || "err");
  }, [syncNotice, showToast]);

  // Full browser storage: nothing saved, or everything but the floor-plan
  // sketches (33b). See useStorageWarnings.
  useStorageWarnings(showToast);

  // Creation now carries the two facts the start screen collected, so the event
  // arrives already named and dated instead of arriving empty and demanding a
  // form. `seed` fields are whitelisted below rather than spread, so a future
  // field on the start screen cannot silently write an unknown key into an
  // event record that has to survive the cloud round-trip.
  // 195.7c — this account's own events. One shared with it is its owner's
  // event: it is not this account's to pay for, so it does not count against
  // the allowance.
  const ownEvents = useMemo(() => events.filter(e => !isSharedWithMe(e, user?.id)), [events, user?.id]);

  const startEvent = useCallback((seed = {}) => {
    /* The UNPAID count, not events.length. A host who paid ₪690 for their
       wedding used to still be at one-of-one and could not start anything else —
       buying the package cost them room. See canCreateEvent. */
    const gate = canCreateEvent(unpaidEvents(ownEvents));
    if (!gate.allowed) {
      // The reason now says what to do, so it is not appended to any more.
      showToast(gate.reason, "err");
      return;
    }
    const now = Date.now();
    const ev = {
      id: uid(),
      name:  seed.name || "",
      type:  seed.type || "חתונה",
      date:  seed.date || "",
      venue: "",
      brideName:        seed.brideName        || "",
      groomName:        seed.groomName        || "",
      celebrantName:    seed.celebrantName    || "",
      organizationName: seed.organizationName || "",
      ownerName:        seed.ownerName        || "",
      tables: [], guests: [], seating: {}, constraints: [],
      createdAt: now,
      updatedAt:  now,
      version:    1,
    };
    addEvent(ev);
    // `type` is the Hebrew string from EVENT_TYPES, which is what an event
    // actually stores — an English key here would match nothing.
    track(EVENTS.EVENT_CREATED, { type: ev.type, source: "new" });
    // `created` opens the hub on its one-time "the event is open" moment
    // (136 stage D). Router state, not a query string: nothing to strip from
    // a link someone copies, and a reload of the page does not replay it.
    // From a service page's button (192 MP-07): "בנו אתר בחינם" continues to
    // the site editor, "פתחו דף מתנה" to the links screen where the gift
    // page's link is — not to the front page, one more step from what they came for.
    // (utils/startNext.js).
    const to = startDestination(ev.id, seed.next);
    if (to !== `/events/${ev.id}`) navigate(to);
    else navigate(to, { state: { created: true } });
    window.scrollTo(0, 0);
  }, [addEvent, navigate, unpaidEvents, ownEvents, showToast]);

  const deleteEvent = useCallback((id) => {
    const ev = events.find(e => e.id === id);
    // 195.7c — an event shared with this account: deleting it here is leaving it.
    if (ev?.cloudId && isSharedWithMe(ev, user?.id)) {
      removeEvent(id);
      showToast("יצאתם מניהול האירוע. הוא נשאר אצל מי שיצר אותו.");
      return;
    }
    // 195.7a — an event in the cloud goes to "אירועים שנמחקו" for 30 days.
    const inCloud = !!user && !!ev?.cloudId;
    removeEvent(id);
    showToast(inCloud ? "האירוע נמחק. אפשר להחזיר אותו מ\"אירועים שנמחקו\" בתוך 30 יום" : "האירוע נמחק לצמיתות");
  }, [removeEvent, showToast, user, events]);

  // 195.7c — left from פרטי האירוע (the server already let go): off this device now.
  const leftSharedEvent = useCallback((id) => {
    removeEvent(id, { localOnly: true });
    showToast("יצאתם מניהול האירוע. הוא נשאר אצל מי שיצר אותו.");
    navigate("/app");
  }, [removeEvent, showToast, navigate]);

  const handleDuplicateEvent = useCallback((id) => {
    const gate = canCreateEvent(unpaidEvents(ownEvents));
    if (!gate.allowed) {
      showToast(gate.reason, "err");
      return;
    }
    const original = events.find(e => e.id === id);
    if (!original) return;
    const copy = duplicateEvent(original);
    addEvent(copy);
    track(EVENTS.EVENT_CREATED, { type: copy.type, source: "duplicate" });
    navigate(`/events/${copy.id}`);
    window.scrollTo(0, 0);
    showToast("האירוע שוכפל ✓");
  }, [events, ownEvents, addEvent, navigate, unpaidEvents, showToast]);

  // go() for the dashboard Shell — the area rails are hidden on the dashboard,
  // so only the wordmark click and "new event" reach this.
  const dashGo = useCallback((screen, id) => {
    window.scrollTo(0, 0);
    const to = screen === "dashboard" ? "/app" : screen === "start" ? "/start" : id ? `/events/${id}/${screen}` : null;
    // The logo on /app is a tap on the page you are on — no history entry
    // (audit 192 SS-07, as in EventRoutes.go).
    if (to && to !== window.location.pathname) navigate(to);
  }, [navigate]);

  return (
    <>
    {/* <title>, description and canonical per route (checklist 87).
        The build writes a correct <head> into a real document per indexable
        route, which is what a crawler reads; this is the half that keeps the
        tab right once the app has booted and every navigation is client-side.
        A sibling placed BEFORE the route table, not a hook in this component
        — see PageMeta for why the order decides whether a screen's own title
        survives. (No literal tag names in this comment: mainLandmark.test.jsx
        slices the route table out of this file by its opening tag.) */}
    <PageMeta />
    <Suspense fallback={null}><SiteNoticeGate /></Suspense>{/* the owner's notice (176): not on /admin, never in GuestApp */}
    <Routes>
      {/* Landing page — unauthenticated visitors */}
      <Route
        path="/"
        element={<RootGate user={user} loading={authLoading}><Suspense fallback={<Loading />}><LandingScreen /></Suspense></RootGate>}
      />
      {/* The marketing site, reachable while logged in.
          "/" bounces an authenticated visitor into the app — which is right —
          but it also meant there was no way back out to the public page at all,
          short of logging out. The topbar's "עמוד הבית" points here. */}
      <Route
        path="/home"
        element={<Suspense fallback={<Loading />}><LandingScreen user={user} /></Suspense>}
      />
      {/* Dashboard — authenticated app */}
      <Route
        path="/app"
        element={
          /* With no events the dashboard IS the start form, and that is a
             different tour (124) from the one about a list of events. Not
             before the account's events have loaded: a logged-in host's list
             is briefly [] and would get the start tour first. */
          <Suspense fallback={<Loading />}>
          <Shell screen="dashboard" tourKey={!eventsReady || restoringAccount ? null : events.length ? "dashboard" : (user && loadFailed) ? null : "start"} activeEvent={null} go={dashGo}>
            {(migration.shouldPrompt || migration.status !== MIGRATION_STATUS.IDLE) && (
              <MigrationBanner migration={migration} />
            )}
            {restoringAccount ? <Loading label="טוענים את האירועים שלכם…" /> : <DashboardScreen
              events={events}
              signedIn={!!user}
              cloudCapped={cloudCapped}
              loadFailed={loadFailed}
              onRetryLoad={retryLoad}
              /* The unpaid count, not a plan. There is no account-level plan any
                 more — three events can sit on three different packages — and
                 the only thing this screen gated on it was the event
                 allowance. */
              unpaidCount={unpaidEvents(ownEvents)}
              /* 13b — a paid event is not deleted by the customer (the
                 server refuses it too, 20261230100100). */
              deleteLocked={ev => isEventDeleteLocked(purchases, ev)}
              onStartEvent={startEvent}
              onNewEvent={() => { navigate("/start"); window.scrollTo(0, 0); }}
              onOpenEvent={id => { navigate(`/events/${id}`); window.scrollTo(0, 0); }}
              onDeleteEvent={deleteEvent}
              onDuplicateEvent={handleDuplicateEvent}
              onRestoreEvent={adoptRestored}
              showToast={showToast}
              userId={user?.id ?? null}
            />}
            <Toast msg={toast?.msg} variant={toast?.variant} />
          </Shell>
          </Suspense>
        }
      />
      {/* The opening screen — what the product does, and the two facts that are
          true on day one. Its own route so it can be reached again from the
          dashboard, and so the first-run path has an address. */}
      <Route
        path="/start"
        element={
          <Suspense fallback={<Loading />}>
          <Shell screen="dashboard" tourKey={restoringAccount ? null : "start"} activeEvent={null} go={dashGo}>
            {restoringAccount ? <Loading label="טוענים את האירועים שלכם…" />
              /* The account's events could not be read: not the start form
                 here either (resync check — the duplicate-wedding path). */
              : (user && loadFailed && events.length === 0) ? <DashboardScreen events={[]} signedIn loadFailed onRetryLoad={retryLoad} onStartEvent={startEvent} />
              : <StartScreen
              onStart={startEvent}
              signedIn={!!user}
              hasEvents={events.length > 0}
              onCancel={() => navigate("/app")}
            />}
            <Toast msg={toast?.msg} variant={toast?.variant} />
          </Shell>
          </Suspense>
        }
      />
      {/* The sample invitation (136, owner 6.10): a real guest page on demo data. */}
      <Route
        path="/sample-invitation"
        element={
          <Suspense fallback={<Loading />}>
            <SampleInvitationScreen user={user} />
          </Suspense>
        }
      />
      {/* Pricing page */}
      <Route
        path="/pricing"
        element={
          <Suspense fallback={<Loading />}>
            <PricingScreen user={user} />
          </Suspense>
        }
      />
      {/* The purchase page (41) — open without an account, as Grow's review needs. */}
      <Route
        path="/checkout"
        element={
          <Suspense fallback={<Loading />}>
            <CheckoutScreen user={user} />
          </Suspense>
        }
      />
      {/* Service pages. Namespaced under /services/ deliberately: eleven public
          routes already own a top-level segment with a :token after it, and a
          marketing page at /rsvp sitting beside /rsvp/:token is a collision
          waiting for someone to trim a trailing segment off a shared link. */}
      <Route
        path="/services/seating"
        element={
          <Suspense fallback={<Loading />}>
            <SeatingServiceScreen user={user} />
          </Suspense>
        }
      />
      <Route
        path="/services/event-site"
        element={
          <Suspense fallback={<Loading />}>
            <EventSiteServiceScreen user={user} />
          </Suspense>
        }
      />
      <Route
        path="/services/planning"
        element={
          <Suspense fallback={<Loading />}>
            <PlanningServiceScreen user={user} />
          </Suspense>
        }
      />
      <Route
        path="/services/rsvp"
        element={
          <Suspense fallback={<Loading />}>
            <RsvpServiceScreen user={user} />
          </Suspense>
        }
      />
      <Route
        path="/services/event-day"
        element={
          <Suspense fallback={<Loading />}>
            <EventDayServiceScreen user={user} />
          </Suspense>
        }
      />
      <Route
        path="/services/gifts"
        element={
          <Suspense fallback={<Loading />}>
            <GiftsServiceScreen user={user} />
          </Suspense>
        }
      />
      {/* ── Public token-based pages (/rsvp/:token, /invite/:token, /gift/…,
          /entrance/:token…) live in GuestApp.jsx (192 P-11): Root.jsx sends
          those addresses there, so a guest never loads this file. ── */}
      {/* ── עמדת הכניסה — the one day-of screen ──────────────────────────
          Two ways in, one screen: the host's own device (owner, here) and a
          hired greeter's phone with no account (token — GuestApp.jsx).
          `/checkin` stays routed as an alias of the owner's — it is printed on
          QR codes that are already out in the world. */}
      <Route
        path="/events/:eventId/entrance"
        element={<Suspense fallback={<Loading />}><EntranceScreen mode="owner" events={events} patchEventById={patchEventById} loading={authLoading || !eventsReady || syncStatus === SYNC_STATUS.SYNCING} /></Suspense>}
      />
      {/* The alias. Identical to /entrance above — `showToast` used to be
          threaded through the shim and EntranceScreen never had such a prop,
          so it was passed to nothing for as long as the shim existed. */}
      <Route
        path="/events/:eventId/checkin"
        element={<Suspense fallback={<Loading />}><EntranceScreen mode="owner" events={events} patchEventById={patchEventById} loading={authLoading || !eventsReady || syncStatus === SYNC_STATUS.SYNCING} /></Suspense>}
      />
      {/* Host-only draft preview of the event site — renders from local data */}
      <Route
        path="/events/:eventId/preview-site"
        element={<EventSitePreview events={events} ready={!authLoading && eventsReady} syncStatus={syncStatus} />}
      />
      <Route
        path="/events/:eventId/preview-announce/:kind"
        element={<AnnouncementPreview events={events} ready={!authLoading && eventsReady} syncStatus={syncStatus} />}
      />
      <Route
        path="/events/:eventId/*"
        element={
          <EventRoutes
            events={events}
            patchEventById={patchEventById}
            showToast={showToast}
            toast={toast}
            syncStatus={syncStatus}
            refusedIds={refusedIds}
            ready={!authLoading && eventsReady}
            adoptRestored={adoptRestored}
            onLeaveEvent={leftSharedEvent}
          />
        }
      />
      {/* ── Customer auth routes — standalone full-page screens ── */}
      <Route path="/login"         element={<Suspense fallback={<Loading />}><LoginScreen /></Suspense>} />
      {/* 195.7c — an invitation to manage an event, sent by its owner. */}
      <Route path="/join/:code"     element={<Suspense fallback={<Loading />}><Shell screen="account" activeEvent={null} go={dashGo}><JoinEventScreen events={events} onAccepted={adoptRestored} /><Toast msg={toast?.msg} variant={toast?.variant} /></Shell></Suspense>} />
      <Route path="/signup"        element={<Suspense fallback={<Loading />}><SignupScreen /></Suspense>} />
      <Route path="/reset-password" element={<Suspense fallback={<Loading />}><ResetPasswordScreen /></Suspense>} />
      {/* `events`, not only a count. Packages are bought per event, so this screen
          has to be able to say WHICH events were paid for — with a count it could
          only ever show one plan for the whole account, which is the model the
          product moved off. */}
      <Route path="/account"       element={<Suspense fallback={<Loading />}><Shell screen="account" activeEvent={null} go={dashGo}><AccountScreen events={events} eventCount={events.length} showToast={showToast} /><Toast msg={toast?.msg} variant={toast?.variant} /></Shell></Suspense>} />
      <Route path="/auth/callback" element={<Suspense fallback={<Loading />}><AuthCallbackScreen /></Suspense>} />

      {/* ── Legal / policy / help pages ── */}
      <Route path="/help"          element={<Suspense fallback={<Loading />}><HelpScreen /></Suspense>} />
      <Route path="/privacy"       element={<Suspense fallback={<Loading />}><PrivacyScreen /></Suspense>} />
      <Route path="/terms"         element={<Suspense fallback={<Loading />}><TermsScreen /></Suspense>} />
      <Route path="/refunds"       element={<Suspense fallback={<Loading />}><RefundScreen /></Suspense>} />
      <Route path="/accessibility" element={<Suspense fallback={<Loading />}><AccessibilityScreen /></Suspense>} />
      <Route path="/feedback"      element={<Suspense fallback={<Loading />}><FeedbackScreen /></Suspense>} />

      {/* ── Admin area — lazy-loaded, completely isolated from customer app ── */}
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={<Loading />}>
            <AdminApp />
          </Suspense>
        }
      />
      <Route path="*" element={<NotFoundScreen hasApp={!!user || events.length > 0} />} />
    </Routes>
    </>
  );
}

/* The screens a first load can open, by their name in routeChunks.js. A
   static on App rather than an export: this file exports components only. */
const FIRST_SCREENS = {
  Shell, Landing: LandingScreen, Pricing: PricingScreen, Checkout: CheckoutScreen, SampleInvitation: SampleInvitationScreen,
  Login: LoginScreen, Signup: SignupScreen, ResetPassword: ResetPasswordScreen,
  AuthCallback: AuthCallbackScreen, Account: AccountScreen, Dashboard: DashboardScreen,
  Start: StartScreen, Help: HelpScreen, Privacy: PrivacyScreen, Terms: TermsScreen,
  Refunds: RefundScreen, Accessibility: AccessibilityScreen, Feedback: FeedbackScreen,
  SeatingService: SeatingServiceScreen, EventSiteService: EventSiteServiceScreen,
  PlanningService: PlanningServiceScreen, RsvpService: RsvpServiceScreen,
  EventDayService: EventDayServiceScreen, GiftsService: GiftsServiceScreen,
  EventHub: EventHubScreen, EventSetup: EventSetupScreen, TableBuilder: TableBuilderScreen,
  GuestManager: GuestManagerScreen, Constraints: ConstraintsScreen, Seating: SeatingScreen,
  SiteEditor: EventSiteEditorScreen, ShareLinks: ShareLinksScreen,
  RSVPResponses: RSVPResponsesScreen, CollabReview: CollabReviewScreen, Costs: CostScreen,
  Tasks: TasksScreen, AnnounceEditor: AnnouncementsEditorScreen, Vendors: VendorsScreen,
  Messages: MessagesScreen, NameTags: NameTagsScreen, Entrance: EntranceScreen,
};
App.screenReady = (pathname) =>
  Promise.all(chunksFor(pathname).filter(n => FIRST_SCREENS[n]).map(n => FIRST_SCREENS[n].ready()));
