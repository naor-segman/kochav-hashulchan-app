// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor, cleanup, act } from "../test/dom.js";

/* The messages screen, from the 192 phone audit (dayof group). */

const auth = { user: { id: "u1", email: "host@example.com" } };
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: auth.user, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const MessagesScreen = (await import("./MessagesScreen.jsx")).default;

const guests = Array.from({ length: 12 }, (_, i) => ({
  id: `g${i}`, name: i === 7 ? "רינה ברק" : `אורח ${i}`, rsvp: "pending", phone: `05012345${String(i).padStart(2, "0")}`,
}));
const EV = {
  id: "e1", name: "החתונה של דנה ויוסי", date: "2027-06-01", venue: "אולמי הגן",
  guests, tables: [], seating: {}, tokens: { rsvp: "r1234567", invite: "i1234567" },
};

let open;
beforeEach(() => {
  auth.user = { id: "u1", email: "host@example.com" };
  sessionStorage.clear();
  open = vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(() => { open.mockRestore(); });

const mount = (ev = EV) => {
  const patchEvent = vi.fn();
  render(<MemoryRouter><MessagesScreen activeEvent={ev} patchEvent={patchEvent} showToast={() => {}} /></MemoryRouter>);
  return patchEvent;
};
const openStage = (label) => fireEvent.click(screen.getByRole("button", { name: new RegExp(label) }));

describe("192 DP-12 — guest mode: a message with no link is not blocked by the share gate", () => {
  it("a save-the-date with no published page opens WhatsApp, no gate", async () => {
    auth.user = null;
    mount({ ...EV, tokens: {} });
    openStage("שמרו את התאריך");
    fireEvent.click(screen.getAllByRole("button", { name: /^שלחו בוואטסאפ ל/ })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "שלחו בלי קישור" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/כדי לשתף צריך חשבון/)).toBeNull();
  });

  it("a message that DOES carry a link still asks for an account", async () => {
    auth.user = null;
    mount();                                   // invitation stage, RSVP link
    fireEvent.click(screen.getAllByRole("button", { name: /^שלחו בוואטסאפ ל/ })[0]);
    expect(await screen.findByText(/כדי לשתף צריך חשבון/)).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });
});

describe("192 DP-18 — the arrival-details stage says it carries the entry card", () => {
  it("no site published: it does not claim 'בלי קישור' over a preview with the card's link", () => {
    mount({ ...EV, guests: guests.map(g => ({ ...g, rsvp: "confirmed" })) });
    openStage("פרטי הגעה");
    expect(screen.getByText(/כרטיס הכניסה האישי שלכם/)).toBeInTheDocument();   // in the preview
    const note = document.querySelector('[data-tour="messages.link"]').textContent;
    expect(note).toContain("כרטיס הכניסה האישי");
    expect(note).not.toContain("תצא בלי קישור");
  });
});

describe("192 DP-09 — a template edit is not thrown away", () => {
  const type = (text) => fireEvent.change(screen.getByRole("textbox", { name: /תוכן ההודעה/ }), { target: { value: text } });

  it("survives opening another stage and coming back, and is marked as not saved", () => {
    const patchEvent = mount();
    fireEvent.click(screen.getByRole("button", { name: "ערכו תבנית" }));
    type("טיוטה שלי — בדיקה");
    openStage("תזכורת ראשונה");
    expect(screen.getByText("טיוטה לא שמורה")).toBeInTheDocument();     // on the closed הזמנה
    openStage("^הזמנה");
    expect(screen.getByRole("textbox", { name: /תוכן ההודעה/ })).toHaveValue("טיוטה שלי — בדיקה");
    expect(screen.getByText(/השינויים עוד לא נשמרו/)).toBeInTheDocument();
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("survives leaving the screen and coming back", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "ערכו תבנית" }));
    type("טיוטה שלי");
    cleanup();
    mount();
    expect(screen.getByRole("textbox", { name: /תוכן ההודעה/ })).toHaveValue("טיוטה שלי");
  });

  it("'שמרו' saves the draft; 'ביטול' drops it", () => {
    const patchEvent = mount();
    fireEvent.click(screen.getByRole("button", { name: "ערכו תבנית" }));
    type("נוסח חדש");
    fireEvent.click(screen.getByRole("button", { name: "שמרו" }));
    const next = patchEvent.mock.calls[0][0]({});
    expect(next.messageTemplates.invitation).toBe("נוסח חדש");
    expect(sessionStorage.getItem("kh_msg_drafts:e1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ערכו תבנית" }));
    type("עוד נוסח");
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    expect(screen.queryByRole("textbox", { name: /תוכן ההודעה/ })).toBeNull();
    expect(sessionStorage.getItem("kh_msg_drafts:e1")).toBeNull();
  });

  it("closing the tab with a draft asks first", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "ערכו תבנית" }));
    type("טיוטה");
    const e = new Event("beforeunload", { cancelable: true });
    act(() => { window.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
  });
});

describe("192 DP-05 — a long stage can be searched and filtered, and shows the phone", () => {
  it("search by name or phone, 'רק מי שעוד לא קיבל', still-to-send first", () => {
    const sentAt = { invitation: { g0: 1, g1: 1 } };
    mount({ ...EV, messagesSent: sentAt });
    const names = () => [...document.querySelectorAll('[data-tour="messages.guests"] [class*="guestName"]')].map(n => n.textContent);
    // Sent guests go last.
    expect(names().slice(-2)).toEqual(["אורח 0", "אורח 1"]);
    // The phone the message goes to is on the row.
    expect(screen.getByText("0501234507")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("חיפוש אורח ברשימת השליחה"), { target: { value: "רינה" } });
    expect(names()).toEqual(["רינה ברק"]);
    fireEvent.change(screen.getByLabelText("חיפוש אורח ברשימת השליחה"), { target: { value: "4503" } });
    expect(names()).toEqual(["אורח 3"]);
    fireEvent.change(screen.getByLabelText("חיפוש אורח ברשימת השליחה"), { target: { value: "" } });
    fireEvent.click(screen.getByLabelText(/רק מי שעוד לא קיבל/));
    expect(names()).toHaveLength(10);
    expect(names()).not.toContain("אורח 0");
  });
});

/* The verifier, 192: with the list no longer a box, an open invitation stage
 * was ~7,800px tall on a phone and the later stages sat below all of it. */
describe("192 DP-05 follow-up — a long stage shows its first rows, the rest on request", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({
    id: `m${i}`, name: i === 50 ? "שושנה רוזן" : `מוזמן ${i}`, rsvp: "pending", phone: `05212345${String(i).padStart(2, "0")}`,
  }));
  const names = () => [...document.querySelectorAll('[data-tour="messages.guests"] [class*="guestName"]')].map(n => n.textContent);

  it("25 rows, a button for the other 35, and a search still finds any guest", () => {
    mount({ ...EV, guests: many });
    expect(names()).toHaveLength(25);
    expect(names()).not.toContain("שושנה רוזן");
    fireEvent.change(screen.getByLabelText("חיפוש אורח ברשימת השליחה"), { target: { value: "שושנה" } });
    expect(names()).toEqual(["שושנה רוזן"]);
    fireEvent.change(screen.getByLabelText("חיפוש אורח ברשימת השליחה"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /הציגו את כל הרשימה · עוד 35 אורחים/ }));
    expect(names()).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /הציגו את כל הרשימה/ })).toBeNull();
  });

  it("a short list is shown whole, with no button", () => {
    mount({ ...EV, guests: many.slice(0, 28) });
    expect(names()).toHaveLength(28);
    expect(screen.queryByRole("button", { name: /הציגו את כל הרשימה/ })).toBeNull();
  });
});
