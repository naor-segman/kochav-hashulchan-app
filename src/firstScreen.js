import { lazyReady } from "./utils/lazyReady.js";
import { isGuestRoute } from "./utils/guestRoutes.js";

/* The two apps behind one address bar (192 P-11) and the first screen's wait
 * (192 r3). Root.jsx renders one of these by address. */
export const App      = lazyReady(() => import("./App.jsx"));
export const GuestApp = lazyReady(() => import("./GuestApp.jsx"));

/**
 * Resolves when the app for `pathname` and its first screen are loaded, so the
 * first render commits the page itself rather than a fallback that React then
 * keeps up for 300 ms (utils/lazyReady.js). index.html has been fetching these
 * chunks since it was parsed (routeChunks.js), so this is normally a matter of
 * evaluating them. An app with no `screenReady` static simply resolves.
 */
export function firstScreenReady(pathname) {
  const side = isGuestRoute(pathname) ? GuestApp : App;
  return side.ready().then((m) => m.default.screenReady?.(pathname));
}
