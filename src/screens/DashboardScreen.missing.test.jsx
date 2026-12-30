// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, within } from "../test/dom.js";

/* Audit 192 SS-11: /events/<an id this device does not hold>/guests redirected
 * to /app in silence. App.jsx now passes the address it came from; the list
 * says the event was not found here, and why that can be. */
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }) }));
const { default: DashboardScreen } = await import("./DashboardScreen.jsx");

const EV = { id: "e1", name: "החתונה", type: "חתונה", date: "", guests: [], tables: [], seating: {}, constraints: [] };
let loginState = null;
function LoginProbe() { loginState = useLocation().state; return <p>מסך הכניסה</p>; }
let appState;
function AppProbe(props) { appState = useLocation().state; return <DashboardScreen {...props} />; }

const mount = ({ events = [EV], signedIn = false, state = { missingEvent: "/events/zzz/guests" } } = {}) => render(
  <MemoryRouter initialEntries={[{ pathname: "/app", state }]}>
    <Routes>
      <Route path="/app" element={<AppProbe events={events} signedIn={signedIn} deleteLocked={() => false}
        onStartEvent={() => {}} onNewEvent={() => {}} onOpenEvent={() => {}} onDeleteEvent={() => {}} onDuplicateEvent={() => {}} />} />
      <Route path="/login" element={<LoginProbe />} />
    </Routes>
  </MemoryRouter>);

describe("dashboard — a link to an event this device does not hold", () => {
  it("says so, signed out, with a sign-in that comes back to the same link", () => {
    mount();
    expect(screen.getByRole("status").textContent).toMatch(/האירוע שבקישור לא נמצא בדפדפן הזה/);
    fireEvent.click(within(screen.getByRole("status")).getByRole("link", { name: "כניסה לחשבון" }));
    expect(screen.getByText("מסך הכניסה")).toBeInTheDocument();
    expect(loginState).toEqual({ from: "/events/zzz/guests" });
  });

  it("signed in, it says it may be deleted or another account's", () => {
    mount({ signedIn: true });
    expect(screen.getByRole("status").textContent).toMatch(/לא נמצא בחשבון הזה.*נמחק.*לחשבון אחר/);
    expect(within(screen.getByRole("status")).queryByRole("link", { name: "כניסה לחשבון" })).toBeNull();
  });

  it("is said above the start form too, when this device holds no events at all", () => {
    mount({ events: [] });
    expect(screen.getByRole("status").textContent).toMatch(/לא נמצא בדפדפן הזה/);
  });

  it("closes, and is not there on an ordinary visit", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "סגרו את ההודעה" }));
    expect(screen.queryByText(/האירוע שבקישור לא נמצא/)).toBeNull();
  });

  it("is said once: the address no longer carries it, so a reload does not say it again", () => {
    mount();
    expect(screen.getByRole("status").textContent).toMatch(/לא נמצא/);
    // History state survives a reload; it is what brought the note back.
    expect(appState?.missingEvent).toBeUndefined();
  });

  it("an ordinary visit has no note", () => {
    mount({ state: null });
    expect(screen.queryByText(/האירוע שבקישור לא נמצא/)).toBeNull();
  });
});

describe("dashboard — signed out, it says where the events are (audit 192 SY-08)", () => {
  it("only in this browser, with a way in and a way to join", () => {
    mount({ state: null });
    expect(screen.getByText(/לא מחוברים — האירועים כאן שמורים רק בדפדפן הזה/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "כניסה לחשבון" }).getAttribute("href")).toBe("/login");
    expect(screen.getByRole("link", { name: "פתחו חשבון חינם" }).getAttribute("href")).toBe("/signup");
  });
  it("signed in, nothing of the sort", () => {
    mount({ state: null, signedIn: true });
    expect(screen.queryByText(/לא מחוברים/)).toBeNull();
  });
});
