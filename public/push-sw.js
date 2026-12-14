/* The host's evening summary arriving on the phone (WORKPLAN 166).
 *
 * Loaded into the generated service worker by Workbox's `importScripts`
 * (vite.config.js) — the worker itself, its precache and its update flow
 * (src/hooks/useAppUpdate.js) are untouched. Plain script, no imports: it runs
 * in the worker's global scope.
 *
 * The message is JSON from supabase/functions/send-daily-summary:
 *   { title, body, url, tag }
 * Anything else — an empty push, text, a foreign url — still shows a calm
 * notification and still opens the app, never another site.
 *
 * Driven by qa/pushSw.mjs: a synthetic PushEvent and NotificationEvent inside
 * the real built worker, the notification read back from the registration.
 */
(function () {
  var FALLBACK_TITLE = "סיכום היום";

  /* Only a path on this site: "/events/abc". Never "https://…", never
     "javascript:" (no leading "/"), and never "//evil.example" or
     "/\\evil.example" — those start with "/" but resolve to another origin,
     which the origin check refuses. */
  function safePath(u) {
    if (typeof u !== "string" || u.charAt(0) !== "/") return "/app";
    try {
      var url = new URL(u, self.location.origin);
      return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/app";
    } catch {
      return "/app";
    }
  }

  function text(v, max) {
    return typeof v === "string" ? v.slice(0, max) : "";
  }

  self.addEventListener("push", function (event) {
    var data;
    try {
      data = event.data ? event.data.json() : {};
    } catch {
      data = { body: event.data ? event.data.text() : "" };
    }
    if (!data || typeof data !== "object") data = {};
    var title = text(data.title, 120) || FALLBACK_TITLE;
    event.waitUntil(self.registration.showNotification(title, {
      body: text(data.body, 400),
      icon: "/pwa-192x192.png",
      badge: "/favicon-96x96.png",
      lang: "he",
      dir: "rtl",
      // One summary on the screen at a time: tomorrow's replaces today's.
      tag: text(data.tag, 64) || "daily-summary",
      data: { url: safePath(data.url) },
    }));
  });

  self.addEventListener("notificationclick", function (event) {
    event.notification.close();
    var path = safePath(event.notification.data && event.notification.data.url);
    var target = new URL(path, self.location.origin).href;
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      // The app already open: bring it forward on that page.
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (new URL(c.url).origin === self.location.origin && "focus" in c) {
          return (c.navigate ? c.navigate(target).catch(function () { return c; }) : Promise.resolve(c))
            .then(function (w) { return (w || c).focus(); });
        }
      }
      return self.clients.openWindow(target);
    }));
  });
})();
