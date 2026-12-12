// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act, cleanup, within } from "../test/dom.js";

/* 192 G-02 / G-14 (audit, measured in a browser):
 *  - an edit whose save failed lived only in React state. The page said "מה
 *    שהקלדתם נשמר כאן"; with the connection back it was never sent again, and
 *    a reload showed the old value — the typing gone;
 *  - a save refused because the host closed the link was blamed on the
 *    connection, then the page flipped to "הקישור אינו פעיל" and dropped what
 *    was typed. */
const server = new Map();
let linkOpen = true;
let upsertMode = "ok";          // ok | offline | closed | refused
let listFails = false;
const upsert = vi.fn(async (_t, row) => {
  if (upsertMode === "offline") throw new TypeError("Failed to fetch");
  if (upsertMode === "closed") throw new Error("invalid token");
  if (upsertMode === "refused") throw new Error("value too long for type character varying(60)");
  server.set(row.id, { ...row });
});
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabEvent: async () => (linkOpen ? { cloudId: "c1", name: "החתונה", type: "חתונה", brideName: "דנה", groomName: "יוסי" } : null),
  fetchCollabGuests: async () => {
    if (listFails) throw new Error("offline");
    return linkOpen ? [...server.values()].map(r => ({ ...r })) : [];
  },
  deleteCollabGuest: async () => {},
  upsertCollabGuest: (...a) => upsert(...a),
}));
const { default: CollabScreen } = await import("./CollabScreen.jsx");
const tick = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const KEY = "collab_unsaved:tok12345";

const open = async () => {
  render(<MemoryRouter initialEntries={["/collab/tok12345"]}><Routes>
    <Route path="/collab/:token" element={<CollabScreen />} />
  </Routes></MemoryRouter>);
  await tick(0); await tick(0);
};
const phoneOf = () => screen.getAllByLabelText("טלפון")[0];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  upsert.mockClear();
  linkOpen = true; upsertMode = "ok"; listFails = false;
  server.clear();
  server.set("r1", { id: "r1", name: "משפחת כהן", phone: "0501234500", side: "bride", guest_group: "משפחה", guests_count: 1, companions: [] });
});
afterEach(() => vi.useRealTimers());

describe("a save that failed (192 G-02)", () => {
  it("is kept on the device, said honestly, and sent again by itself once the table answers", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));   // (complete rows start folded)
    upsertMode = "offline";
    listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0521111111" } });
    await tick(700);
    expect(screen.getByText(/לא נשמר עדיין — נשלח שוב לבד כשהחיבור יחזור/)).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(KEY)).r1.row.phone).toBe("0521111111");

    upsertMode = "ok"; listFails = false;               // the line is back — no new typing
    await tick(3100 + 700);
    expect(server.get("r1").phone).toBe("0521111111");
    expect(screen.queryByText(/לא נשמר עדיין/)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("the browser's 'online' looks at the table at once and sends it again, without waiting for the next poll", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0522222222" } });
    await tick(700);
    upsertMode = "ok"; listFails = false;
    const before = upsert.mock.calls.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await tick(700);                                    // well before the 3s poll
    expect(upsert.mock.calls.length).toBe(before + 1);
    expect(server.get("r1").phone).toBe("0522222222");
  });

  it("'online' with the table still silent sends a row it never had, and holds one it had until it answers", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0524444444" } });
    fireEvent.click(screen.getByRole("button", { name: "+ הוסיפו שורה" }));
    fireEvent.change(screen.getAllByLabelText("שם מלא")[0], { target: { value: "רינה" } });
    await tick(700);
    upsertMode = "ok";
    act(() => { window.dispatchEvent(new Event("online")); });
    await tick(700);
    expect(upsert.mock.calls.slice(-1)[0][1].name).toBe("רינה");
    expect(server.get("r1").phone).toBe("0501234500");  // not yet: the table has not said r1 is still there
    listFails = false;
    await tick(3100);
    expect(server.get("r1").phone).toBe("0524444444");
  });

  it("a row another relative deleted while the edit waited is not re-created when the line returns, and the person is told", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0525555555" } });
    await tick(700);
    server.delete("r1");                                // someone else deletes it
    upsertMode = "ok"; listFails = false;
    const before = upsert.mock.calls.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await tick(3100 + 700);
    expect(upsert.mock.calls.length).toBe(before);
    expect(server.has("r1")).toBe(false);
    expect(screen.queryByDisplayValue("0525555555")).toBeNull();
    expect(screen.getByText(/נמחקה מהטבלה על ידי מישהו אחר/)).toBeTruthy();
    expect(screen.getAllByText(/משפחת כהן/).map(e => e.textContent)).toEqual(["משפחת כהן · 0525555555"]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("survives a reload: the field shows the typing and it is sent", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0523333333" } });
    await tick(700);
    cleanup();                                          // the tab is closed / reloaded

    upsertMode = "ok"; listFails = false;
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    expect(phoneOf().value).toBe("0523333333");
    await tick(700);
    expect(server.get("r1").phone).toBe("0523333333");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("a row another relative deleted meanwhile is not brought back by a reload", async () => {
    localStorage.setItem(KEY, JSON.stringify({ gone: { row: { id: "gone", name: "רון", phone: "", side: "bride", guest_group: "משפחה", guests_count: 1, companions: [] }, known: true } }));
    await open();
    expect(screen.queryByDisplayValue("רון")).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe("a save refused because the link was closed (192 G-14)", () => {
  it("says the link is closed, and the closed-link page lists what was not saved", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "closed";
    fireEvent.change(phoneOf(), { target: { value: "0529999999" } });
    await tick(700);
    expect(screen.getByText(/הקישור כבר לא פעיל/)).toBeTruthy();
    expect(screen.queryByText(/כשהחיבור יחזור/)).toBeNull();
    const sends = upsert.mock.calls.length;
    linkOpen = false;
    await tick(3100);
    expect(screen.getByText("הקישור אינו פעיל")).toBeTruthy();
    expect(document.body.textContent).toMatch(/משפחת כהן · 0529999999/);
    expect(upsert.mock.calls.length).toBe(sends);       // a refusal is not hammered every poll
  });
});

describe("a save the table refuses for a reason the page does not know (192 round 2)", () => {
  it("is not blamed on the connection, not re-sent every poll, and stops after a few tries", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "refused";
    fireEvent.change(phoneOf(), { target: { value: "0526666666" } });
    await tick(700);
    expect(screen.getByText(/הטבלה לא קיבלה את השורה — ננסה שוב בעוד דקה/)).toBeTruthy();
    expect(screen.queryByText(/כשהחיבור יחזור/)).toBeNull();
    const first = upsert.mock.calls.length;
    await tick(15_500);                                 // five polls answered
    expect(upsert.mock.calls.length).toBe(first);       // was 5 more, one per poll
    await tick(60_000);                                 // a minute later: tried again
    expect(upsert.mock.calls.length).toBe(first + 1);
    await tick(63_000);
    expect(upsert.mock.calls.length).toBe(first + 2);
    expect(screen.getByText(/הטבלה לא מקבלת את השורה הזו/)).toBeTruthy();
    await tick(180_000);                                // and then it is left to the person
    expect(upsert.mock.calls.length).toBe(first + 2);
    expect(JSON.parse(localStorage.getItem(KEY)).r1.row.phone).toBe("0526666666");
    // Changing the row sends it again, as any edit does.
    upsertMode = "ok";
    fireEvent.change(phoneOf(), { target: { value: "0526666667" } });
    await tick(700);
    expect(server.get("r1").phone).toBe("0526666667");
    expect(screen.queryByText(/הטבלה לא (קיבלה|מקבלת)/)).toBeNull();
  });
});

/* 192 r3: every "kept" line said "מה שהקלדתם שמור בטלפון הזה" — and the same
 * component shows on a laptop. */
describe("where the typing is kept is said without naming a phone (192 r3)", () => {
  it("the connection, refused-then-retry and refused lines all say 'במכשיר הזה'", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0527777777" } });
    await tick(700);
    const lines = [screen.getByText(/לא נשמר עדיין/).textContent];
    upsertMode = "refused"; listFails = false;
    fireEvent.change(phoneOf(), { target: { value: "0527777778" } });
    await tick(700);
    lines.push(screen.getByText(/הטבלה לא קיבלה את השורה/).textContent);
    await tick(64_000); await tick(64_000); await tick(64_000);
    lines.push(screen.getByText(/הטבלה לא מקבלת את השורה הזו/).textContent);
    for (const l of lines) {
      expect(l).toMatch(/מה שהקלדתם שמור במכשיר הזה\.$/);
      expect(l).not.toMatch(/בטלפון/);
    }
  });
});

/* 192 r3: with two rows the line read "שורות נמחקו … בזמן שהשינוי שלכם חיכה
 * לחיבור, ולכן הוא לא נשלח" — singular for several rows. */
describe("rows deleted elsewhere: the sentence agrees with the count (192 r3)", () => {
  it("one row is singular throughout, two rows plural throughout", async () => {
    server.set("r2", { id: "r2", name: "משפחת לוי", phone: "0501234501", side: "groom", guest_group: "משפחה", guests_count: 1, companions: [] });
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^פתחו את הפרטים של כולם|^פתחו הכול/ }));
    upsertMode = "offline"; listFails = true;
    const phones = screen.getAllByLabelText("טלפון");
    fireEvent.change(phones[0], { target: { value: "0525555551" } });
    fireEvent.change(phones[1], { target: { value: "0525555552" } });
    await tick(700);
    server.delete("r1"); server.delete("r2");
    upsertMode = "ok"; listFails = false;
    await tick(3100 + 700);
    const line = screen.getByText(/נמחקו מהטבלה/).textContent;
    expect(line).toBe("שורות נמחקו מהטבלה על ידי מישהו אחר בזמן שהשינויים שלכם בהן חיכו לחיבור, ולכן הם לא נשלחו:");
    expect(line).not.toMatch(/השינוי שלכם|הוא לא/);
  });

  it("one row", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0525555553" } });
    await tick(700);
    server.delete("r1");
    upsertMode = "ok"; listFails = false;
    await tick(3100 + 700);
    expect(screen.getByText(/נמחקה מהטבלה/).textContent)
      .toBe("שורה נמחקה מהטבלה על ידי מישהו אחר בזמן שהשינוי שלכם בה חיכה לחיבור, ולכן הוא לא נשלח:");
  });
});

/* 192 r3: on load every restored row was set to "נשלח שוב לבד כשהחיבור
 * יחזור" with no try count — a row the TABLE refused was blamed on the
 * connection again, sent at once, and its three tries started over. */
describe("a refused row after a reload (192 r3)", () => {
  it("keeps the table's words, its minute's wait and its try count", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "refused";
    fireEvent.change(phoneOf(), { target: { value: "0528888888" } });
    await tick(700);
    const first = upsert.mock.calls.length;
    cleanup();                                          // reload

    await open();
    expect(screen.getByText(/הטבלה לא קיבלה את השורה — ננסה שוב בעוד דקה/)).toBeTruthy();
    expect(screen.queryByText(/כשהחיבור יחזור/)).toBeNull();
    await tick(3100 * 3);
    expect(upsert.mock.calls.length).toBe(first);       // not sent at once
    await tick(60_000);
    expect(upsert.mock.calls.length).toBe(first + 1);   // the second try
    await tick(63_000);
    expect(upsert.mock.calls.length).toBe(first + 2);   // the third — the last
    expect(screen.getByText(/הטבלה לא מקבלת את השורה הזו/)).toBeTruthy();
    cleanup();

    await open();                                       // and a reload does not start over
    expect(screen.getByText(/הטבלה לא מקבלת את השורה הזו/)).toBeTruthy();
    await tick(180_000);
    expect(upsert.mock.calls.length).toBe(first + 2);
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    expect(phoneOf().value).toBe("0528888888");         // the typing is still there
  });

  it("a row that failed on the connection still says so after a reload, and goes at once", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "offline"; listFails = true;
    fireEvent.change(phoneOf(), { target: { value: "0528888889" } });
    await tick(700);
    cleanup();
    upsertMode = "ok"; listFails = false;
    await open();
    expect(screen.getByText(/לא נשמר עדיין — נשלח שוב לבד כשהחיבור יחזור/)).toBeTruthy();
    await tick(700);
    expect(server.get("r1").phone).toBe("0528888889");
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

/* 192 r3: typing lost to a closed link stayed in localStorage for good and was
 * listed — a guest's name and phone — on every later visit to the dead link. */
describe("typing lost to a closed link does not stay on the device for good (192 r3)", () => {
  const CLOSED = "collab_closed:tok12345";
  // A dead link on a fresh load shows the design mock in a dev build.
  beforeEach(() => { vi.stubEnv("DEV", false); });
  afterEach(() => { vi.unstubAllEnvs(); });
  const loseTyping = async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /הפרטים של משפחת כהן/ }));
    upsertMode = "closed";
    fireEvent.change(phoneOf(), { target: { value: "0529999990" } });
    await tick(700);
    linkOpen = false;
    await tick(3100);
    expect(document.body.textContent).toMatch(/משפחת כהן · 0529999990/);
  };

  it("the closed page clears it on request, after asking", async () => {
    await loseTyping();
    expect(document.body.textContent).toMatch(/יימחק ממנו לבד אחרי 30 יום/);
    fireEvent.click(screen.getByRole("button", { name: "מחקו מהמכשיר" }));
    await tick(0);
    const dlg = screen.getByRole("alertdialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "ביטול" }));
    await tick(0);
    expect(localStorage.getItem(KEY)).not.toBeNull();            // cancel keeps it
    fireEvent.click(screen.getByRole("button", { name: "מחקו מהמכשיר" }));
    await tick(0);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "מחיקה" }));
    await tick(0);
    expect(document.body.textContent).not.toMatch(/0529999990/);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(CLOSED)).toBeNull();
    cleanup();
    await open();
    expect(screen.getByText("הקישור אינו פעיל")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/0529999990/);
  });

  it("clears itself 30 days after this device first found the link closed", async () => {
    await loseTyping();
    cleanup();
    vi.setSystemTime(Date.now() + 29 * 86_400_000);
    await open();
    expect(document.body.textContent).toMatch(/משפחת כהן · 0529999990/);   // 29 days: still listed
    cleanup();
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    await open();
    expect(screen.getByText("הקישור אינו פעיל")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/0529999990/);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("a stash on a live link is never aged out, and a link that opens again stops the clock", async () => {
    await loseTyping();
    expect(localStorage.getItem(CLOSED)).not.toBeNull();
    cleanup();
    linkOpen = true; upsertMode = "offline"; listFails = false;
    await open();                                                 // the host opened it again
    expect(localStorage.getItem(CLOSED)).toBeNull();
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });
});
