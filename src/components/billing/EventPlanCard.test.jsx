// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, act } from "../../test/dom.js";
import { priceFor, formatShekel } from "../../data/pricingCurve.js";

/* The event's package card — the only place in the product where money can be
 * spent, measured on the rendered DOM.
 *
 * The assertion that matters most is the last one: that the click hands
 * `startCheckout` the EVENT and not just a plan key. A purchase unlocks one
 * event, so a checkout opened without one writes an account-wide entitlement —
 * one payment, every event unlocked, which is exactly the model this change
 * removes. And it would never show up as an error: the charge succeeds, the
 * host gets more than they paid for, and the only trace is revenue that never
 * arrived.
 */

let authValue;
let purchases;
let stripeConfigured;
const startCheckout = vi.fn();

vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => authValue }));
// What the server holds when the card re-reads it; null = same as `purchases`.
let serverRows = null;
let refreshes = 0;
vi.mock("../../hooks/usePlan.js", async () => {
  const { planForEvent } = await import("../../utils/entitlement.js");
  const React = await import("react");
  return {
    usePlan: (ev) => {
      const [rows, setRows] = React.useState(purchases);
      return {
        plan: planForEvent(rows, ev), loading: false,
        refresh: async () => { refreshes++; const r = serverRows ?? purchases; setRows(r); return r; },
      };
    },
  };
});
vi.mock("../../hooks/useBilling.js", () => ({
  useBilling: () => ({ startCheckout, checkoutTarget: null, error: null }),
}));
vi.mock("../../admin/lib/stripeConfig.js", () => ({
  get isStripeConfigured() { return stripeConfigured; },
  isPaidPlan: (p) => p === "pro" || p === "enterprise",
}));

const EventPlanCard = (await import("./EventPlanCard.jsx")).default;

let lastSearch = null;
function Spy() { lastSearch = useLocation().search; return null; }
const renderCard = (el, url = "/events/local-wedding") => render(
  <MemoryRouter initialEntries={[url]}><Routes><Route path="/events/:id" element={<>{el}<Spy /></>} /></Routes></MemoryRouter>);

// Since 8.12 the price is per RECORD — a row of the list, one phone, whatever
// its count (owner: "לפי רשומות כמו אצלם"). 320 rows of two people each: the
// 350 step (₪349) — not 640 people, and rounded UP, never to the nearest
// (the 300 step, ₪299).
const rows = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, count: 2, ...extra }));
const WEDDING = { id: "local-wedding", cloudId: "cloud-wedding", name: "ישראל ומיכל",
  guests: rows(320) };

beforeEach(() => {
  authValue = { user: { id: "u1" }, loading: false };
  purchases = [];
  stripeConfigured = true;
  startCheckout.mockClear();
  serverRows = null; refreshes = 0; lastSearch = null;
});

describe("EventPlanCard — an unpaid event", () => {
  it("offers the package at THIS event's price, on the button", () => {
    renderCard(<EventPlanCard ev={WEDDING} />);
    const btn = screen.getByRole("button");
    expect(btn.textContent).toContain("₪349");
    expect(document.body.textContent).toContain("עד 350 רשומות");
  });

  // 30.12 (195 decision 27b): the declined ARE priced — "לא מגיע נספר תמיד".
  it("rows that declined are priced like any row; empty slots are not", () => {
    // 320 rows coming + 200 declined: the 550 step, not 350.
    renderCard(<EventPlanCard ev={{ ...WEDDING, guests: [...WEDDING.guests, ...rows(200, { rsvp: "declined" }).map(g => ({ ...g, id: "d" + g.id })), null] }} />);
    expect(screen.getByRole("button").textContent).toContain(formatShekel(priceFor("auto", 550)));
  });

  it("signed out: the price line stays, and the reason comes with a way forward", () => {
    authValue = { user: null, loading: false };
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(document.body.textContent).toContain("עד 350 רשומות");
    expect(document.body.textContent).toContain("כדי לרכוש צריך להיות מחוברים לחשבון");
    expect(screen.getByRole("link", { name: "פתיחת חשבון חינם" }).getAttribute("href")).toBe("/signup");
  });

  it("above 1,000 records there is no price to press — a quote, on WhatsApp", () => {
    renderCard(<EventPlanCard ev={{ ...WEDDING, guests: rows(1001) }} />);
    expect(screen.queryByRole("button")).toBeNull();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    expect(decodeURIComponent(link.getAttribute("href"))).toContain("1001 רשומות");
    expect(document.body.textContent).not.toMatch(/₪/);
  });

  it("says the payment is per event and not a subscription", () => {
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(document.body.textContent).toContain("לא מנוי");
  });

  it("hands startCheckout the EVENT, not just a plan", () => {
    renderCard(<EventPlanCard ev={WEDDING} />);
    screen.getByRole("checkbox").click();   // the purchase terms (41, 2.11)
    screen.getByRole("button").click();
    expect(startCheckout).toHaveBeenCalledTimes(1);
    const [planKey, event] = startCheckout.mock.calls[0];
    expect(planKey).toBe("pro");
    // The event object, because the cloud id is what a purchase references and
    // no caller should have to remember which of an event's two ids that is.
    expect(event).toBe(WEDDING);
    expect(event.cloudId).toBe("cloud-wedding");
  });
});

describe("EventPlanCard — when buying is not possible, it says why", () => {
  /* A disabled button with no explanation is what makes a host think the
     product is broken. Each of these is a real state: signed out (guest mode is
     a supported way to use this app), an event that has not reached the cloud
     yet, and Stripe not configured — which is the state TODAY. */

  it("signed out", () => {
    authValue = { user: null, loading: false };
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(screen.getByRole("button").disabled).toBe(true);
    expect(document.body.textContent).toContain("מחוברים לחשבון");
  });

  it("an event that has never reached the cloud", () => {
    // No cloudId — a guest-mode draft, or a sync that has not landed. The
    // purchase could not be attached to anything, so it must not be offered.
    renderCard(<EventPlanCard ev={{ id: "local-x", cloudId: null, name: "טיוטה" }} />);
    expect(screen.getByRole("button").disabled).toBe(true);
    expect(document.body.textContent).toContain("בענן");
  });

  it("Stripe not configured — which is the state right now", () => {
    stripeConfigured = false;
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(screen.getByRole("button").disabled).toBe(true);
    expect(document.body.textContent).toContain("בקרוב");
  });

  it("never fires a checkout while blocked", () => {
    stripeConfigured = false;
    renderCard(<EventPlanCard ev={WEDDING} />);
    screen.getByRole("button").click();
    expect(startCheckout).not.toHaveBeenCalled();
  });
});

describe("EventPlanCard — a paid event", () => {
  const bought = [{ plan: "pro", event_id: "cloud-wedding", status: "active", expires_at: null }];

  it("says it was purchased, in a word and not only in a colour", () => {
    purchases = bought;
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(document.body.textContent).toContain("נרכש");
  });

  it("stops offering to sell it again", () => {
    purchases = bought;
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("still offers the package on the host's OTHER event", () => {
    // The point of the whole change: the wedding is paid for, the bar mitzvah
    // is not, and the same host sees both answers.
    purchases = bought;
    // No guests yet: the smallest step, 100 records.
    renderCard(<EventPlanCard ev={{ id: "local-bar", cloudId: "cloud-bar", name: "בר מצווה" }} />);
    expect(screen.getByRole("button").textContent).toContain("₪109");
  });
});

describe("EventPlanCard — back from checkout (29.9 review)", () => {
  /* The checkout returns to /events/:id?checkout=success, and nothing on the
     event read it: the host who had just paid landed on a card still offering
     the purchase (the redirect beats the webhook), with a live button that
     would have charged them twice. */
  const bought = [{ plan: "pro", event_id: "cloud-wedding", status: "active", expires_at: null }];
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

  it("says the payment arrived, and takes the buy button away while it waits for the webhook", async () => {
    vi.useFakeTimers();
    try {
      renderCard(<EventPlanCard ev={WEDDING} />, "/events/local-wedding?checkout=success");
      await flush();
      expect(document.body.textContent).toContain("התשלום התקבל — מעדכנים");
      expect(screen.queryByRole("button")).toBeNull();
      expect(lastSearch).toBe("");                                   // a refresh does not replay it
      serverRows = bought;                                           // the webhook lands
      await act(async () => { vi.advanceTimersByTime(3000); });
      await flush();
      expect(document.body.textContent).toContain("החבילה פעילה לאירוע הזה");
      expect(document.body.textContent).toContain("נרכש");
      expect(screen.queryByRole("button")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("a slow webhook: it stops asking, says so, and still does not offer to charge again", async () => {
    vi.useFakeTimers();
    try {
      renderCard(<EventPlanCard ev={WEDDING} />, "/events/local-wedding?checkout=success");
      for (let i = 0; i < 12; i++) { await flush(); await act(async () => { vi.advanceTimersByTime(3000); }); }
      expect(refreshes).toBe(10);
      expect(document.body.textContent).toContain("אין צורך לשלם שוב");
      expect(screen.queryByRole("button")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("a cancelled checkout says nothing was charged, and the offer stays", async () => {
    renderCard(<EventPlanCard ev={WEDDING} />, "/events/local-wedding?checkout=cancelled");
    await flush();
    expect(document.body.textContent).toContain("לא חויבתם");
    expect(screen.getByRole("button").textContent).toContain("₪349");
    expect(refreshes).toBe(0);
  });
});

/* WORKPLAN 41 (2.11): Grow's site review requires the buyer to tick the
 * purchase terms before paying — sign-up consent does not count. */
describe("EventPlanCard — the purchase terms box", () => {
  it("links the purchase terms and the cancellation policy, in a new tab", () => {
    renderCard(<EventPlanCard ev={WEDDING} />);
    const box = screen.getByRole("checkbox");
    const label = box.closest("label");
    const links = [...label.querySelectorAll("a")].map(a => [a.getAttribute("href"), a.getAttribute("target")]);
    expect(links).toEqual([["/terms", "_blank"], ["/refunds", "_blank"]]);
    expect(box.checked).toBe(false);
  });

  it("buying without it: no checkout, the reason under the box, focus on it", () => {
    renderCard(<EventPlanCard ev={WEDDING} />);
    act(() => { screen.getByRole("button").click(); });
    expect(startCheckout).not.toHaveBeenCalled();
    const box = screen.getByRole("checkbox");
    expect(screen.getByRole("alert").textContent).toMatch(/סמנו שקראתם את התקנון/);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(box);
    act(() => { box.click(); });
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => { screen.getByRole("button").click(); });
    expect(startCheckout).toHaveBeenCalledTimes(1);
  });

  it("is there while buying is not open yet — what Grow's reviewer will see today", () => {
    stripeConfigured = false;
    renderCard(<EventPlanCard ev={WEDDING} />);
    expect(screen.getByRole("checkbox")).toBeTruthy();
    expect(screen.getByRole("button").disabled).toBe(true);
  });
});
