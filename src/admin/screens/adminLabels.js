// Small label helpers shared by the customer and event screens (176).

/** A customer's state, from the server's fields: מנהל / חסום / לא אישר מייל / פעיל. */
export function customerState(u, now = Date.now()) {
  if (u?.role === "admin") return { key: "admin", label: "מנהל" };
  if (u?.banned_until && Date.parse(u.banned_until) > now) return { key: "banned", label: "חסום" };
  if (!u?.email_confirmed_at) return { key: "unconfirmed", label: "לא אישר מייל" };
  return { key: "active", label: "פעיל" };
}

/** "אירוע אחד" / "3 אירועים" / "אין אירועים". */
export function eventsPhrase(n) {
  const v = Number(n) || 0;
  if (v === 0) return "אין אירועים";
  if (v === 1) return "אירוע אחד";
  return `${v.toLocaleString("he-IL")} אירועים`;
}
