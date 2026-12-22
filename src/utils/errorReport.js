import { GUEST_ROUTE_PREFIXES } from "./guestRoutes.js";
import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

/**
 * Send a crash somewhere the owner can actually see it.
 *
 * Before this, an exception on a customer's phone went to that browser's
 * console and vanished — the owner found out only if the couple called. An
 * event happens once; there is no second chance to reproduce it afterwards.
 *
 * Never throws and never blocks. If reporting is what breaks, the user must not
 * notice: a failure here is swallowed on purpose.
 */

// A token in a URL is a credential, and this lands in a table the admin panel
// reads. `/rsvp/8f3c…` becomes `/rsvp/:token` — enough to know WHICH screen
// crashed, without carrying the key to somebody's guest list into a log.
// "entrance" was missing — /entrance/<token> is the door station, and its
// token is the hostess link. Caught only by the uuid rule below, by luck of
// the token's shape. 28.9 audit.
// "join" is a HOST page (/join/<invitation token>, 195.7c) — the token is a
// one-time key to manage someone's event, so it is scrubbed the same way.
const TOKEN_ROUTES = [...GUEST_ROUTE_PREFIXES, "join"];

export function scrubRoute(pathname) {
  // The query and the hash are handled on their own (29.9 review): the site's
  // footer links to /signup?ref=<invite token>, and a token in a query string
  // went out untouched while the same token in a path did not.
  const str = String(pathname || "");
  const cut = str.search(/[?#]/);
  const path = cut < 0 ? str : str.slice(0, cut);
  // Every other VALUE goes too, in the query and in the hash alike (second
  // review, סב10): the personal entry card is /card/<t>?g=<guest id>&n=<guest
  // NAME>&t=<table>, and cleaning `ref=` alone sent a guest's name to
  // PostHog; a Supabase recovery link lands with #access_token=… in the hash.
  // Kept: the keys, utm_* (that is what attribution is), and checkout=.
  //
  // Segment by segment, not key=value pairs only (RG8): a value with NO key —
  // `?<token>`, `#<token>`, `&<guest name>` — matched nothing and went out
  // whole. A segment without "=" is all value, and is replaced.
  const tail = cut < 0 ? "" : str.slice(cut).replace(/([?&#])([^&#]*)/g, (m, sep, seg) => {
    if (!seg) return m;
    const eq = seg.indexOf("=");
    if (eq < 0) return `${sep}:v`;
    const key = seg.slice(0, eq);
    return /^ref$/i.test(key) ? `${sep}${key}=:token`
      : /^(utm_[a-z]+|checkout)$/i.test(key) ? m
      : `${sep}${key}=:v`;
  });
  const parts = path.split("/");
  return parts
    .map((part, i) => {
      if (!part) return part;
      // The router matches these case-insensitively, so this must too:
      // /RSVP/<token> opens the RSVP page (29.9 review).
      if (TOKEN_ROUTES.includes(String(parts[i - 1] || "").toLowerCase())) return ":token";
      // Event ids are uuids or the app's own uid()s — also not worth carrying.
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part)) return ":id";
      return part;
    })
    .join("/") + tail;
}

// Belt and braces on top of the RPC's own 10-minute collapse: a render loop can
// fire hundreds of times a second, and there is no reason to put that on the
// network at all.
const recent = new Map();
const DEDUPE_MS = 60_000;

export function reportError(error, { kind = "render", extra = "" } = {}) {
  try {
    const message = String(error?.message || error || "").slice(0, 500);
    if (!message) return;

    const route = typeof window !== "undefined" ? scrubRoute(window.location.pathname) : "";
    const key   = kind + "|" + message + "|" + route;
    const now   = Date.now();
    const last  = recent.get(key);
    if (last && now - last < DEDUPE_MS) return;
    recent.set(key, now);

    if (typeof console !== "undefined" && console.error) {
      console.error("[kochav]", kind, message, extra || "");
    }

    if (!isSupabaseConfigured || !supabase) return;

    const stack = [error?.stack || "", extra].filter(Boolean).join("\n---\n").slice(0, 4000);

    supabase.rpc("report_error", {
      p_message:    message,
      p_stack:      stack,
      p_route:      route,
      p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      p_kind:       kind,
    }).then(() => {}, () => {});
  } catch {
    // Reporting must never be the thing that breaks the page.
  }
}

/**
 * Catch what never reaches a React boundary: a listener that throws, a rejected
 * promise nobody awaited, a lazy chunk that 404s after a deploy.
 */
export function installGlobalErrorReporting() {
  if (typeof window === "undefined") return;

  window.addEventListener("error", (e) => {
    // Failed <img>/<script> loads also fire this, with no `error` object.
    if (!e?.error) return;
    reportError(e.error, { kind: "window" });
  });

  window.addEventListener("unhandledrejection", (e) => {
    reportError(e?.reason, { kind: "promise" });
  });
}
