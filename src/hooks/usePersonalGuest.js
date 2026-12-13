import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { fetchPersonalGuest, markPersonalLinkViewed } from "../utils/publicTokens.js";
import { readPersonalToken } from "../utils/guestLink.js";

/**
 * A guest page opened from a personal link (138): `?p=<guest token>`.
 *
 * Returns the token (to pass on — to the RSVP button, to the answer) and the
 * guest, once known: { name, count, status, meal, companions } or null. The
 * page shows itself as it always did until — and unless — the guest arrives:
 * a personal link is never worse than the general one.
 *
 * Opening the page tells the host this guest saw it (the server stamps at most
 * once a minute and ignores the host's own visits). `skip` for the host's
 * in-app preview, which is not a guest opening anything.
 *
 * @param {"rsvp"|"invite"} tokenType the page's own token type
 * @param {string} token the page's token
 */
export function usePersonalGuest(tokenType, token, { skip = false } = {}) {
  const { search } = useLocation();
  const guestToken = skip ? null : readPersonalToken(search);
  const [found, setFound] = useState({ key: null, guest: null });
  const key = guestToken ? `${tokenType}:${token}:${guestToken}` : null;
  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    fetchPersonalGuest(tokenType, token, guestToken).then(guest => { if (!cancelled) setFound({ key, guest }); });
    markPersonalLinkViewed(tokenType, token, guestToken);
    return () => { cancelled = true; };
  }, [key, tokenType, token, guestToken]);
  return { guestToken, guest: key && found.key === key ? found.guest : null };
}
