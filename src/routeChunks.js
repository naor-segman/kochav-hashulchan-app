/* The chunks an address's first screen needs, requested by the HTML itself
 * (192 r3 — the P-11 regression).
 *
 * P-11 took the host app out of the entry: Root.jsx loads App.jsx or
 * GuestApp.jsx by address, and each of those loads its screen lazily. That
 * made a first load two serial round trips after the entry — entry → GuestApp
 * → RSVPScreen, entry → App → LoginScreen — where it used to be one, and the
 * guest's RSVP page, the page P-11 was for, came up LATER than before the
 * split (verifier, iPhone 13, CPU 4x: 1966 → 2078 ms at 150 ms RTT, 3660 →
 * 4423 at 562 ms); /login went 1907 → 2613. Under /events/:id it is three
 * (App → Shell → the screen): a lazy Shell renders no children until it loads.
 *
 * The fix is not an `import()` from the entry. Tried first and measured: an
 * entry that can import every screen directly makes Rollup stop assuming a
 * screen's shared modules are already loaded by App/GuestApp, so it split
 * them into ~30 tiny chunks, and the RSVP page got slower still.
 *
 * Instead the build (vite.config.js, routePreload) puts a small inline script
 * in index.html that reads `location.pathname` through `chunksFor` below and
 * adds a <link rel="modulepreload"> for each chunk the first screen needs —
 * App or GuestApp, Shell, the screen, and everything they import statically,
 * plus their stylesheets. The chunk graph is untouched; the requests leave
 * while the HTML is still being parsed, beside the entry, instead of one round
 * trip after it per level. When the router's lazy() asks for them they are
 * already there (or on the way); nothing is fetched twice, and a wrong guess
 * costs an unused fetch, never a wrong page.
 *
 * Plain data and one self-contained function, with no imports: the build
 * serialises `chunksForWith` into the page with `Function.prototype.toString`,
 * so it may use only its arguments. */

/** Each name → the source module the router loads lazily for it. routeChunks.test.js
 *  holds that every one exists and is a lazy import of App.jsx / GuestApp.jsx. */
export const CHUNK_SOURCES = {
  App: "src/App.jsx",
  GuestApp: "src/GuestApp.jsx",
  Shell: "src/components/layout/Shell.jsx",

  Landing: "src/screens/LandingScreen.jsx",
  Pricing: "src/screens/PricingScreen.jsx",
  Checkout: "src/screens/CheckoutScreen.jsx",
  SampleInvitation: "src/screens/SampleInvitationScreen.jsx",
  Login: "src/screens/LoginScreen.jsx",
  Signup: "src/screens/SignupScreen.jsx",
  ResetPassword: "src/screens/ResetPasswordScreen.jsx",
  AuthCallback: "src/screens/AuthCallbackScreen.jsx",
  Account: "src/screens/AccountScreen.jsx",
  Dashboard: "src/screens/DashboardScreen.jsx",
  Start: "src/screens/StartScreen.jsx",
  Help: "src/screens/HelpScreen.jsx",
  Privacy: "src/screens/PrivacyScreen.jsx",
  Terms: "src/screens/TermsScreen.jsx",
  Refunds: "src/screens/RefundScreen.jsx",
  Accessibility: "src/screens/AccessibilityScreen.jsx",
  Feedback: "src/screens/FeedbackScreen.jsx",
  SeatingService: "src/screens/services/SeatingServiceScreen.jsx",
  EventSiteService: "src/screens/services/EventSiteServiceScreen.jsx",
  PlanningService: "src/screens/services/PlanningServiceScreen.jsx",
  RsvpService: "src/screens/services/RsvpServiceScreen.jsx",
  EventDayService: "src/screens/services/EventDayServiceScreen.jsx",
  GiftsService: "src/screens/services/GiftsServiceScreen.jsx",

  EventHub: "src/screens/EventHubScreen.jsx",
  EventSetup: "src/screens/EventSetupScreen.jsx",
  TableBuilder: "src/screens/TableBuilderScreen.jsx",
  GuestManager: "src/screens/GuestManagerScreen.jsx",
  Constraints: "src/screens/ConstraintsScreen.jsx",
  Seating: "src/screens/SeatingScreen.jsx",
  SiteEditor: "src/screens/EventSiteEditorScreen.jsx",
  ShareLinks: "src/screens/ShareLinksScreen.jsx",
  RSVPResponses: "src/screens/RSVPResponsesScreen.jsx",
  CollabReview: "src/screens/CollabReviewScreen.jsx",
  Costs: "src/screens/CostScreen.jsx",
  Tasks: "src/screens/TasksScreen.jsx",
  AnnounceEditor: "src/screens/AnnouncementsEditorScreen.jsx",
  Vendors: "src/screens/VendorsScreen.jsx",
  Messages: "src/screens/MessagesScreen.jsx",
  NameTags: "src/screens/NameTagsScreen.jsx",
  Entrance: "src/screens/EntranceScreen.jsx",

  RSVP: "src/screens/RSVPScreen.jsx",
  EventSite: "src/screens/EventSiteScreen.jsx",
  Invite: "src/screens/InviteScreen.jsx",
  Gift: "src/screens/GiftScreen.jsx",
  GiftWall: "src/screens/GiftWallScreen.jsx",
  Album: "src/screens/AlbumScreen.jsx",
  Announcement: "src/screens/AnnouncementScreen.jsx",
  Collab: "src/screens/CollabScreen.jsx",
  GuestEntrance: "src/GuestEntrance.jsx",
};

/** The route tables `chunksForWith` reads. GUEST is keyed by the guest
 *  prefixes — the test holds it equal to utils/guestRoutes.js. */
export const ROUTE_TABLES = {
  HOST: {
    "": ["Landing"], home: ["Landing"], pricing: ["Pricing"], checkout: ["Checkout"],
    "sample-invitation": ["SampleInvitation"],
    login: ["Login"], signup: ["Signup"], "reset-password": ["ResetPassword"],
    account: ["Shell", "Account"],
    app: ["Shell", "Dashboard"], start: ["Shell", "Start"],
    help: ["Help"], privacy: ["Privacy"], terms: ["Terms"], refunds: ["Refunds"],
    accessibility: ["Accessibility"], feedback: ["Feedback"],
  },
  SERVICES: {
    seating: "SeatingService", "event-site": "EventSiteService", planning: "PlanningService",
    rsvp: "RsvpService", "event-day": "EventDayService", gifts: "GiftsService",
  },
  EVENT: {
    "": "EventHub", setup: "EventSetup", tables: "TableBuilder", guests: "GuestManager",
    constraints: "Constraints", seating: "Seating", site: "SiteEditor", share: "ShareLinks",
    rsvps: "RSVPResponses", collab: "CollabReview", costs: "Costs", tasks: "Tasks",
    announce: "AnnounceEditor", vendors: "Vendors", quotes: "Vendors", messages: "Messages",
    nametags: "NameTags", entrance: "Entrance", checkin: "Entrance",
  },
  GUEST: {
    rsvp: "RSVP", invite: "EventSite", card: "Invite", gift: "Gift", album: "Album",
    "save-the-date": "Announcement", invitation: "Announcement", collab: "Collab",
    entrance: "GuestEntrance", hostess: "GuestEntrance",
  },
};

/** The names an address's first screen needs. Uses ONLY its arguments — it is
 *  serialised into index.html as source text. */
export function chunksForWith(T, pathname) {
  var seg = String(pathname || "/").split("/");
  var a = (seg[1] || "").toLowerCase(), b = seg[2] || "", c = (seg[3] || "").toLowerCase();
  // A guest page: /<prefix>/<token>, as utils/guestRoutes.js isGuestRoute decides.
  if (b && Object.prototype.hasOwnProperty.call(T.GUEST, a)) {
    return ["GuestApp", a === "gift" && c === "wall" ? "GiftWall" : T.GUEST[a]];
  }
  var out = ["App"];
  if (!b) return out.concat(T.HOST[a] || []);
  if (a === "services" && !c && T.SERVICES[b.toLowerCase()]) return out.concat(T.SERVICES[b.toLowerCase()]);
  if (a === "auth" && b.toLowerCase() === "callback" && !c) return out.concat("AuthCallback");
  if (a === "events") {
    var s = T.EVENT[c];
    if (s === "Entrance") return out.concat(s);
    if (s && !seg[4]) return out.concat("Shell", s);
  }
  return out;
}

export const chunksFor = (pathname) => chunksForWith(ROUTE_TABLES, pathname);

/**
 * The inline script for index.html. `files` maps a name to the emitted files it
 * needs (its chunk, the chunks it imports statically, their CSS), as the build
 * resolves them. Each file is listed once and named by its index — the whole
 * map for every route costs the page about 2 KB gzipped. Never throws into
 * the page: a preload is an optimisation.
 *
 * `lead` is asked for first, on every address: the entry's own stylesheet. It
 * is what the first paint waits on (index.html paints the wait inside #root),
 * and over HTTP/1.1 a style preload and the stylesheet share one priority and
 * leave in the order asked — the route's CSS, preloaded here, put the entry's
 * behind nine others: first paint 2.9 s against 2.1 s before the split, at
 * 562 ms RTT (192 r3, measured on /app).
 */
export function preloadScript(files, lead = []) {
  const list = [...new Set([...lead, ...Object.values(files).flat()])];
  const idx = Object.fromEntries(Object.entries(files).map(([n, fs]) => [n, fs.map(f => list.indexOf(f))]));
  return "(function(){try{" +
    "var T=" + JSON.stringify(ROUTE_TABLES) + ",L=" + JSON.stringify(list) + ",F=" + JSON.stringify(idx) +
    ",A=" + JSON.stringify(lead.map(f => list.indexOf(f))) + ",seen={};" +
    "var chunksForWith=" + chunksForWith.toString() + ";" +
    "function add(i){" +
    "if(seen[i])return;seen[i]=1;var f=L[i],l=document.createElement('link');" +
    // crossOrigin on both: vite adds the stylesheet later with crossorigin="",
    // and a preload in another CORS mode is not reused — it is fetched twice.
    "if(/\\.css$/.test(f)){l.rel='preload';l.setAttribute('as','style');}else{l.rel='modulepreload';}" +
    "l.crossOrigin='';l.href='/'+f;document.head.appendChild(l);}" +
    "A.forEach(add);" +
    "chunksForWith(T,location.pathname).forEach(function(n){(F[n]||[]).forEach(add);});" +
    "}catch(e){}})();";
}
