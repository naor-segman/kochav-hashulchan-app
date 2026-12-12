// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 192 — the save-the-date / invitation editor and the page it makes. */
let signedIn = true;
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: signedIn ? { id: "u1" } : null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const deleted = [];
vi.mock("../utils/sitePhotos.js", () => ({
  uploadSitePhoto: vi.fn(async () => "https://cdn/new.webp"),
  deleteSitePhoto: (src) => { if (src) deleted.push(src); },
}));
vi.mock("../utils/imageCompress.js", async (orig) => ({
  ...(await orig()),
  compressImage: async () => ({ blob: new Blob(["x"]), ext: "webp" }),
  blobToDataUrl: async () => "data:image/webp;base64,eA==",
}));

const AnnouncementsEditorScreen = (await import("./AnnouncementsEditorScreen.jsx")).default;
const AnnouncementScreen = (await import("./AnnouncementScreen.jsx")).default;

afterEach(() => { signedIn = true; deleted.length = 0; });

const makeEvent = (patch = {}) => normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10",
  tokens: { invite: "tok-invite-1234" }, ...patch,
});

function mount(ev = makeEvent()) {
  const out = { ev, toasts: [] };
  function Host() {
    const [e, setE] = useState(ev);
    const patchEvent = (fn) => setE(prev => { const n = fn(prev); out.ev = n; return n; });
    return <AnnouncementsEditorScreen activeEvent={e} patchEvent={patchEvent} showToast={(m) => out.toasts.push(m)} />;
  }
  render(<MemoryRouter><Host /></MemoryRouter>);
  return out;
}

describe("SI-04 — guest mode does not call the page published", () => {
  it("published without an account: ready, not open, with the way to an account", () => {
    signedIn = false;
    mount(makeEvent({ announcements: { saveTheDate: { enabled: true } } }));
    expect(document.body.textContent).not.toContain("כל מי שיש לו את הקישור יכול לראות אותו");
    expect(document.body.textContent).toContain("הקישור לא ייפתח אצלם");
    expect(screen.getByRole("button", { name: "לפתיחת חשבון חינם" })).toBeTruthy();
  });
  it("…and the way back is 'to a draft', not 'unpublish'", () => {
    signedIn = false;
    const st = mount(makeEvent({ announcements: { saveTheDate: { enabled: true } } }));
    expect(screen.queryByRole("button", { name: "בטלו פרסום" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "החזירו לטיוטה" }));
    expect(st.ev.announcements.saveTheDate.enabled).toBe(false);
  });
  it("with an account it is 'בטלו פרסום'", () => {
    mount(makeEvent({ announcements: { saveTheDate: { enabled: true } } }));
    expect(screen.getByRole("button", { name: "בטלו פרסום" })).toBeTruthy();
  });
});

describe("SI-14 — the site button that will not show yet says why", () => {
  it("ticked while the site is unpublished: a line and a way to the site", () => {
    mount();
    expect(document.body.textContent).toContain("הכפתור לאתר האירוע יופיע אחרי שתפרסמו את");
    expect(screen.getByRole("link", { name: "אתר האירוע" }).getAttribute("href")).toBe("/events/e1/site");
  });
  it("and nothing once the site is up", () => {
    mount(makeEvent({ eventSite: { enabled: true } }));
    expect(document.body.textContent).not.toContain("הכפתור לאתר האירוע יופיע");
  });
});

describe("SI-21 — the message hint matches what guests see", () => {
  it("advice, not a promise to cut it", () => {
    mount();
    expect(document.body.textContent).not.toContain("נשמר על שתי שורות");
    expect(document.body.textContent).toContain("מומלץ עד שתי שורות");
  });
});

describe("SI-20, SI-23 — the photo", () => {
  it("the first photo is 'added', not 'replaced'; removing it deletes the file", async () => {
    const st = mount();
    const input = document.querySelector('input[type="file"]');
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } });
    });
    expect(st.toasts).toContain("התמונה נוספה ✓");
    const photo = st.ev.announcements.saveTheDate.photo;
    expect(photo).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הסירו" }));
    expect(st.ev.announcements.saveTheDate.photo).toBeNull();
    expect(deleted).toContain(photo);
  });
});

describe("SI-15 — the invitation names the event", () => {
  const renderAnn = (ev) => render(
    <MemoryRouter><AnnouncementScreen kind="invitation" localEvent={normalizeEvent(ev)} /></MemoryRouter>
  );
  it("a business event with no organisation: the event's name is the heading", () => {
    renderAnn({ id: "e3", name: "כנס החברה", type: "אירוע עסקי", date: "2027-01-15", tokens: { invite: "t" } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("כנס החברה");
  });
  it("with an organisation: the organisation is the heading, and the event's own name is said", () => {
    renderAnn({ id: "e3", name: "כנס לקוחות 2027", type: "אירוע עסקי", organizationName: "אקמה", date: "2027-01-15", tokens: { invite: "t" } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("אקמה");
    expect(document.body.textContent).toContain("כנס לקוחות 2027");
  });
});

describe("192 r3 — words typed into one page kind stay on that kind", () => {
  it("a kind tab pressed while the field keeps focus commits to the kind typed in", () => {
    vi.useFakeTimers();
    try {
      const st = mount();
      const field = screen.getByLabelText(/כותרת ראשית/);
      const before = field.value;
      act(() => { field.focus(); });
      fireEvent.change(field, { target: { value: before + " XYZ" } });
      // No blur: the tab is activated with the focus still in the field.
      act(() => { screen.getByRole("button", { name: /הזמנה דיגיטלית/ }).click(); });
      act(() => { vi.advanceTimersByTime(1000); });
      expect(st.ev.announcements.saveTheDate.headline).toBe(before + " XYZ");
      expect(st.ev.announcements.invitation?.headline || "").not.toContain("XYZ");
      // The field now on screen is the invitation's, not the typed text.
      expect(screen.getByLabelText(/כותרת ראשית/).value).not.toContain("XYZ");
    } finally { vi.useRealTimers(); }
  });
});
