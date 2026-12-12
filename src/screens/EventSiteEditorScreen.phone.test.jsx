// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 192 — the event-site editor on the owner's phone ("כל הממשק בטלפון לא כזה
 * נוח"). Each block names the finding it pins. */

let signedIn = true;
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: signedIn ? { id: "u1" } : null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const deleted = [];
vi.mock("../utils/sitePhotos.js", () => ({
  uploadSitePhoto: vi.fn(),
  deleteSitePhoto: (src) => { if (src) deleted.push(src); },
}));

const EventSiteEditorScreen = (await import("./EventSiteEditorScreen.jsx")).default;

afterEach(() => { signedIn = true; deleted.length = 0; vi.useRealTimers(); });

const makeEvent = (site = {}) => normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10",
  tokens: { invite: "tok-invite-1234" }, eventSite: { enabled: false, ...site },
});

/** The editor over a real event state, counting the writes it makes. */
function mount(ev = makeEvent()) {
  const out = { patches: 0, ev };
  function Host() {
    const [e, setE] = useState(ev);
    const patchEvent = (fn) => { out.patches++; setE(prev => { const n = fn(prev); out.ev = n; return n; }); };
    return <EventSiteEditorScreen activeEvent={e} patchEvent={patchEvent} showToast={vi.fn()} />;
  }
  render(<MemoryRouter><Host /></MemoryRouter>);
  return out;
}

describe("CD-06 — typing does not write the event per keystroke", () => {
  it("20 characters into the story: no write while typing, ONE after the pause, the whole text kept", async () => {
    vi.useFakeTimers();
    const st = mount();
    const story = screen.getByPlaceholderText("ספרו לאורחים קצת על האירוע…");
    const text = "אחרי שבע שנים ביחד!!";
    for (let i = 1; i <= text.length; i++) fireEvent.change(story, { target: { value: text.slice(0, i) } });
    expect(st.patches).toBe(0);
    expect(story.value).toBe(text);
    await act(async () => { vi.advanceTimersByTime(450); });
    expect(st.patches).toBe(1);
    expect(st.ev.eventSite.story).toBe(text);
  });
  it("leaving the field hands the text over at once", () => {
    const st = mount();
    const story = screen.getByPlaceholderText("ספרו לאורחים קצת על האירוע…");
    fireEvent.change(story, { target: { value: "שלום" } });
    fireEvent.blur(story);
    expect(st.patches).toBe(1);
    expect(st.ev.eventSite.story).toBe("שלום");
  });
});

describe("SI-04 — guest mode does not say the site is open to guests", () => {
  it("published without an account: 'ready', not 'published', and the way to an account", () => {
    signedIn = false;
    mount(makeEvent({ enabled: true }));
    expect(document.body.textContent).not.toContain("האתר מפורסם ✓");
    expect(document.body.textContent).not.toContain("רואים את האתר המלא");
    expect(document.body.textContent).toContain("הקישור לא ייפתח אצל האורחים");
    expect(screen.getByRole("button", { name: "לפתיחת חשבון חינם" })).toBeTruthy();
  });
  it("…and the way back is 'to a draft', not 'unpublish' something never out", () => {
    signedIn = false;
    const st = mount(makeEvent({ enabled: true }));
    expect(screen.queryByRole("button", { name: "בטלו פרסום" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "החזירו לטיוטה" }));
    expect(st.ev.eventSite.enabled).toBe(false);
  });
  it("with an account it is published", () => {
    mount(makeEvent({ enabled: true }));
    expect(document.body.textContent).toContain("האתר מפורסם ✓");
    expect(screen.getByRole("button", { name: "בטלו פרסום" })).toBeTruthy();
  });
});

describe("SI-05 — content the host adds reaches the site", () => {
  it("the first shuttle switches the shuttles section on", () => {
    const st = mount();
    expect(st.ev.eventSite.sections.shuttles).toBeFalsy();
    fireEvent.click(screen.getByRole("button", { name: "+ הוסיפו הסעה" }));
    expect(st.ev.eventSite.sections.shuttles).toBe(true);
  });
  it("writing a dress code switches its section on", () => {
    const st = mount();
    const dc = screen.getByLabelText("הנחיית לבוש לאורחים (אופציונלי)");
    fireEvent.change(dc, { target: { value: "לבן בלבד" } });
    fireEvent.blur(dc);
    expect(st.ev.eventSite.dressCode).toBe("לבן בלבד");
    expect(st.ev.eventSite.sections.dressCode).toBe(true);
  });
  it("a section switched off with content says so inside its fold", () => {
    mount(makeEvent({ dressCode: "לבן", sections: { dressCode: false } }));
    expect(document.body.textContent).toContain("המקטע כבוי, ולכן הוא לא מופיע באתר");
  });
});

describe("SI-09 — an unanswered question is marked", () => {
  it("the fold counts what is shown, and the question says why it is not", () => {
    mount(makeEvent({ faq: [{ id: "a", q: "חניה?", a: "" }, { id: "b", q: "מתי?", a: "בקרוב" }] }));
    expect([...document.querySelectorAll("summary")].map(x => x.textContent)).toContain("השאלות (1 מתוך 2 מוצגות)");
    expect(document.body.textContent).toContain("השאלה לא תוצג באתר עד שתכתבו לה תשובה.");
  });
});

describe("SI-11 — a shuttle is its own labelled block", () => {
  it("contact, phone and note have labels, and the block is named", () => {
    mount(makeEvent({ shuttles: [{ id: "s1", direction: "הלוך", place: "", time: "" }] }));
    expect(screen.getByRole("group", { name: "הסעה 1" })).toBeTruthy();
    expect(screen.getByLabelText("נקודת איסוף")).toBeTruthy();
    expect(screen.getByLabelText("איש קשר (אופציונלי)")).toBeTruthy();
    expect(screen.getByLabelText("טלפון איש הקשר")).toBeTruthy();
    expect(screen.getByLabelText("הערה (אופציונלי)")).toBeTruthy();
  });
});

describe("SI-12 — removing a gallery photo can be undone", () => {
  it("named, undoable, and the file is deleted only once the undo is gone", async () => {
    vi.useFakeTimers();
    const st = mount(makeEvent({ gallery: ["https://x/a.webp", "https://x/b.webp"] }));
    fireEvent.click(screen.getByRole("button", { name: "הסרת תמונה 1" }));
    expect(st.ev.eventSite.gallery).toEqual(["https://x/b.webp"]);
    expect(deleted).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    expect(st.ev.eventSite.gallery).toEqual(["https://x/a.webp", "https://x/b.webp"]);
    fireEvent.click(screen.getByRole("button", { name: "הסרת תמונה 2" }));
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(deleted).toEqual(["https://x/b.webp"]);
  });
});

describe("SI-19 — the Waze link is stored as a link a browser opens", () => {
  it("adds https://", () => {
    const st = mount();
    const w = screen.getByLabelText(/^קישור Waze/);
    fireEvent.change(w, { target: { value: "waze.com/ul?q=abc" } });
    fireEvent.blur(w);
    expect(st.ev.eventSite.wazeUrl).toBe("https://waze.com/ul?q=abc");
  });
  it("…when the field is left, not while it is typed (192 r3)", () => {
    vi.useFakeTimers();
    try {
      const st = mount();
      const w = screen.getByLabelText(/^קישור Waze/);
      act(() => { w.focus(); });
      fireEvent.change(w, { target: { value: "waze" } });
      act(() => { vi.advanceTimersByTime(600); });
      // A pause in typing saves what is there and leaves the text alone.
      expect(w.value).toBe("waze");
      expect(st.ev.eventSite.wazeUrl).toBe("waze");
      fireEvent.change(w, { target: { value: "waze.com/ul?q=abc" } });
      act(() => { vi.advanceTimersByTime(600); });
      expect(w.value).toBe("waze.com/ul?q=abc");
      fireEvent.blur(w);
      expect(st.ev.eventSite.wazeUrl).toBe("https://waze.com/ul?q=abc");
      expect(w.value).toBe("https://waze.com/ul?q=abc");
    } finally { vi.useRealTimers(); }
  });
  it("an empty or already-complete link is not written again on leaving", () => {
    const st = mount();
    const w = screen.getByLabelText(/^קישור Waze/);
    const before = st.patches;
    fireEvent.blur(w);
    expect(st.patches).toBe(before);
  });
});

describe("SI-26 — the site's link is shown whole", () => {
  it("as wrapping text, not a one-line field that hides half of it", () => {
    mount();
    const link = screen.getByLabelText("קישור לאתר האירוע");
    expect(link.tagName).not.toBe("INPUT");
    expect(link.textContent).toMatch(/\/invite\/tok-invite-1234$/);
  });
});
