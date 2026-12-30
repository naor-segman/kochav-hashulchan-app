// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../test/dom.js";

/* 195.7b — signed in, the form is the problem report: the event and screen
 * from the app's link, the device, the account's own address for the answer;
 * signed out, the old anonymous feedback, unchanged. */
let auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false };
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => auth }));
const submitProblemReport = vi.fn(async () => ({ ok: true, mailed: true }));
const submitFeedback = vi.fn(async () => ({ ok: true }));
vi.mock("../utils/feedbackReport.js", () => ({
  submitProblemReport: (...a) => submitProblemReport(...a),
  submitFeedback: (...a) => submitFeedback(...a),
  describeDevice: () => "iPhone · Safari · 390×844",
}));
const submitLead = vi.fn(async () => ({ ok: true }));
vi.mock("../utils/leadClient.js", async (orig) => ({ ...(await orig()), submitLead: (...a) => submitLead(...a) }));
vi.mock("../components/layout/Footer.jsx", () => ({ default: () => null }));
const FeedbackScreen = (await import("./FeedbackScreen.jsx")).default;

const EV = "11111111-1111-4111-8111-111111111111";
const show = (state) => render(
  <MemoryRouter initialEntries={[{ pathname: "/feedback", search: "?kind=bug", state }]}><FeedbackScreen /></MemoryRouter>);

beforeEach(() => { submitProblemReport.mockClear(); submitFeedback.mockClear(); submitLead.mockClear(); });

describe("FeedbackScreen as the problem report (195.7b)", () => {
  it("signed in from an event: says what goes with it, and sends the event and the screen", async () => {
    auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false };
    show({ eventId: EV, eventName: "החתונה של דנה", from: "/events/loc-1/seating" });
    const ctx = screen.getByRole("list", { name: "מה יצורף לדיווח" }).textContent;
    expect(ctx).toContain("דיווח על תקלה");
    expect(ctx).toContain("החתונה של דנה");
    expect(ctx).toContain("iPhone · Safari · 390×844");
    expect(ctx).toContain("dana@walla.co.il");
    expect(screen.getByLabelText("טלפון לחזרה (לא חובה)").getAttribute("type")).toBe("tel");
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "השולחנות נעלמו" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("שלחנו אישור למייל"));
    expect(submitProblemReport).toHaveBeenCalledWith(expect.objectContaining({ message: "השולחנות נעלמו", eventId: EV, from: "/events/loc-1/seating" }));
    expect(submitFeedback).not.toHaveBeenCalled();
  });
  it("received but not mailed (no key yet): does not claim an email was sent", async () => {
    submitProblemReport.mockResolvedValueOnce({ ok: true, mailed: false });
    show(null);
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("קיבלנו"));
    expect(screen.getByRole("status").textContent).not.toContain("שלחנו אישור");
  });
  it("the page is \"פנייה לתמיכה\" (195, 16 — it was \"ספרו לנו\")", () => {
    show(null);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("פנייה לתמיכה");
  });
  it("signed out WITH a contact: a lead (195, 17) — not feedback, not a report", async () => {
    auth = { user: null, loading: false };
    show(null);
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "רוצים הצעה לחתונה" } });
    fireEvent.change(screen.getByLabelText("איך לחזור אליכם? (לא חובה)"), { target: { value: "dana@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("נחזור אליכם"));
    expect(submitLead).toHaveBeenCalledWith(expect.objectContaining({ source: "form", contact: "dana@example.com", message: "רוצים הצעה לחתונה" }));
    expect(submitLead.mock.calls[0][0].context).toMatchObject({ kind: "bug", route: "/feedback" });
    expect(submitFeedback).not.toHaveBeenCalled();
    expect(submitProblemReport).not.toHaveBeenCalled();
  });
  it("signed out, a contact that is neither an address nor a phone: saved as anonymous feedback, the text kept (review of 30.12 #7)", async () => {
    auth = { user: null, loading: false };
    show(null);
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "שלום" } });
    fireEvent.change(screen.getByLabelText("איך לחזור אליכם? (לא חובה)"), { target: { value: "בבית" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("השאירו בפעם הבאה מייל או מספר טלפון"));
    expect(submitLead).not.toHaveBeenCalled();
    expect(submitFeedback).toHaveBeenCalledWith(expect.objectContaining({ message: "שלום", contact: "בבית" }));
  });
  it("signed out, a lead the server still refuses: not lost — saved as feedback", async () => {
    auth = { user: null, loading: false };
    submitLead.mockResolvedValueOnce({ ok: false, reason: "invalid" });
    show(null);
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "שלום" } });
    fireEvent.change(screen.getByLabelText("איך לחזור אליכם? (לא חובה)"), { target: { value: "050-123456789012" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("קיבלנו"));
    expect(submitLead).toHaveBeenCalled();
    expect(submitFeedback).toHaveBeenCalledWith(expect.objectContaining({ contact: "050-123456789012" }));
  });
  it("signed out: the anonymous path and no context box", async () => {
    auth = { user: null, loading: false };
    show(null);
    expect(screen.queryByRole("list", { name: "מה יצורף לדיווח" })).toBeNull();
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    await waitFor(() => expect(submitFeedback).toHaveBeenCalled());
    expect(submitProblemReport).not.toHaveBeenCalled();
    expect(submitLead).not.toHaveBeenCalled();
  });
});
