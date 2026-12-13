// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";
import PersonalGreetingField from "./PersonalGreetingField.jsx";

/* 138, owner 13.12: "גם ככה הם יכולים לשנות אותו" — the host edits the line a
 * personal link greets the guest with, in the invitation and the site editors. */
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: EventSiteEditorScreen } = await import("../../screens/EventSiteEditorScreen.jsx");
const { default: AnnouncementsEditorScreen } = await import("../../screens/AnnouncementsEditorScreen.jsx");

const makeEvent = (extra = {}) => normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2099-12-01",
  tokens: { invite: "tok-invite", rsvp: "tok-rsvp" }, eventSite: { enabled: true }, ...extra,
});

function Host({ initial, onEvent }) {
  const [ev, setEv] = useState(initial);
  const patchEvent = (fn) => setEv(e => { const n = fn(e); onEvent?.(n); return n; });
  return <PersonalGreetingField ev={ev} patchEvent={patchEvent} />;
}

describe("the greeting field", () => {
  it("starts with the default, and shows how it will look", () => {
    render(<Host initial={makeEvent()} />);
    const input = screen.getByLabelText(/^פנייה אישית לאורח/);
    expect(input.value).toBe("{שם}, מחכים לכם! 🎉");
    expect(document.body.textContent).toContain("„משפחת כהן, מחכים לכם! 🎉”");
  });
  it("what the host writes is stored on the event, and the preview follows", () => {
    const seen = [];
    render(<Host initial={makeEvent()} onEvent={e => seen.push(e)} />);
    const input = screen.getByLabelText(/^פנייה אישית לאורח/);
    fireEvent.change(input, { target: { value: "היי {שם}, איזה כיף! 💛" } });
    fireEvent.blur(input);
    expect(seen.at(-1).personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
    expect(document.body.textContent).toContain("„היי משפחת כהן, איזה כיף! 💛”");
  });
  it("an emptied field stays empty for the host and reads as the default for the guest", () => {
    const seen = [];
    render(<Host initial={makeEvent({ personalGreeting: "משהו" })} onEvent={e => seen.push(e)} />);
    const input = screen.getByLabelText(/^פנייה אישית לאורח/);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(seen.at(-1).personalGreeting).toBe("");
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("{שם}, מחכים לכם! 🎉");
    expect(document.body.textContent).toContain("„משפחת כהן, מחכים לכם! 🎉”");
  });
  it("is capped at 120 characters", () => {
    render(<Host initial={makeEvent()} />);
    expect(screen.getByLabelText(/^פנייה אישית לאורח/).maxLength).toBe(120);
  });
});

describe("both editors offer it, with the event's own value", () => {
  const ev = makeEvent({ personalGreeting: "{שם}, נתראה ברחבה!" });
  it("the site editor", () => {
    render(<MemoryRouter><EventSiteEditorScreen activeEvent={ev} patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    expect(screen.getByLabelText(/^פנייה אישית לאורח/).value).toBe("{שם}, נתראה ברחבה!");
  });
  it("the invitation editor", () => {
    render(<MemoryRouter><AnnouncementsEditorScreen activeEvent={ev} patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    expect(screen.getByLabelText(/^פנייה אישית לאורח/).value).toBe("{שם}, נתראה ברחבה!");
  });
});
