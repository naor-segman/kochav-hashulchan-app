/* The sign-in forms (WORKPLAN 136 stage C, owner 5.10). Two things treat them
   differently from every other page: the floating WhatsApp button is not shown
   over them ("שום כפתור צף על הטופס" — the card carries a help line instead),
   and the cookie question shrinks to a strip so it does not cover the form. */
// /admin/login too: the same kind of form, and it had the button and the full sheet.
export const AUTH_FORM_PATHS = ["/login", "/signup", "/reset-password", "/auth/callback", "/admin/login"];

export const isAuthFormRoute = (pathname) =>
  AUTH_FORM_PATHS.includes(String(pathname || "").toLowerCase().replace(/\/+$/, ""));

/* The host's own screens — the event list, the start form, the account, an
   event. The cookie question is a strip there too (192 G4-02): the full
   sheet covered the start form, the setup save bar and the tables tabs. */
export const isHostAppRoute = (pathname) =>
  /^\/(app|start|account)\/?$|^\/events\/[^/]+/i.test(String(pathname || ""));
