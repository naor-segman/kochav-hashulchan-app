// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

/* Decisions 13b–13c (owner 29–30.12): a paid event is not deleted by the
 * customer — the delete is replaced by the reason and the way to cancel the
 * purchase (refund policy + support). A free event keeps the 30-day bin, and
 * its dialog has no package line (decision 13). It used to warn that the
 * package goes with the event (סב28) — that sentence is gone with the action. */
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }) }));
const { default: DashboardScreen } = await import("./DashboardScreen.jsx");
const EV = { id: "e1", cloudId: "c1", name: "החתונה", type: "חתונה", guests: [], tables: [], seating: {}, constraints: [] };

const mount = (locked, { signedIn = true } = {}) => {
  const onDeleteEvent = vi.fn();
  render(<MemoryRouter><DashboardScreen events={[EV]} signedIn={signedIn} deleteLocked={() => locked}
    onStartEvent={() => {}} onNewEvent={() => {}} onOpenEvent={() => {}} onDeleteEvent={onDeleteEvent} onDuplicateEvent={() => {}} /></MemoryRouter>);
  return onDeleteEvent;
};

describe("a paid event cannot be deleted by the customer", () => {
  it("paid: no delete — the reason, the refund policy and support instead", async () => {
    const onDeleteEvent = mount(true);
    expect(screen.queryByTitle("מחקו אירוע")).toBeNull();
    fireEvent.click(screen.getByTitle("למה אי אפשר למחוק?"));
    expect(await screen.findByText(/נרכשה חבילה, ולכן אי אפשר למחוק אותו/)).toBeTruthy();
    expect(screen.getByText(/אפשר לשנות בו הכל/)).toBeTruthy();
    const cancel = screen.getByTestId("paid-lock-cancel");
    expect(cancel.querySelector('a[href="/refunds"]')?.textContent).toBe("מדיניות הביטול");
    // supportMailto() — the support address, with a subject (company.test forbids a hand-built one)
    expect(cancel.querySelector('a[href*="subject="]')?.getAttribute("href")).toMatch(/^mailto\b.*plansupport@/);
    // One way out, and it deletes nothing.
    expect(screen.queryByText("ביטול")).toBeNull();
    // the dialog's close (×) and "הבנתי" — no second action button
    expect(screen.getByRole("alertdialog").querySelectorAll("button")).toHaveLength(2);
    fireEvent.click(screen.getByText("הבנתי"));
    expect(onDeleteEvent).not.toHaveBeenCalled();
  });
  it("free, in the cloud: the bin dialog, no package line, and it deletes", async () => {
    const onDeleteEvent = mount(false);
    fireEvent.click(screen.getByTitle("מחקו אירוע"));
    await screen.findByText(/אפשר להחזיר אותו משם בתוך 30 יום/);
    expect(screen.queryByText(/חבילה/)).toBeNull();
    fireEvent.click(screen.getByText("מחקו"));
    await vi.waitFor(() => expect(onDeleteEvent).toHaveBeenCalledWith("e1"));
  });
  it("free, never in the cloud: gone at once, no package line", async () => {
    mount(false, { signedIn: false });
    fireEvent.click(screen.getByTitle("מחקו אירוע"));
    await screen.findByText(/למחוק לצמיתות/);
    expect(screen.queryByText(/חבילה/)).toBeNull();
  });
});
