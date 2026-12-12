// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "../test/dom.js";
import EventSetupScreen from "./EventSetupScreen.jsx";
import { getSideLabels } from "../utils/eventHelpers.js";

/* 11.12, the owner: "במחשב מופיע לי שם אירוע אחד ובטלפון משהו אחר". The audit
 * (SS-01 / SY-02 / CD-02) reproduced it: the setup form copied the event once,
 * on mount, and wrote ALL of it back on save — so a rename made on the other
 * device came back out of this form as a fresh local edit and reverted the
 * cloud. The form now follows the event while untouched, and sends only what
 * the host changed. */
const ev0 = { id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "", venue: "", guests: [], tables: [] };
const props = (ev, patchEvent) => ({ activeEvent: ev, patchEvent, go: vi.fn(), showToast: vi.fn() });
const venue = () => screen.getByLabelText(/שם האולם/);
const nameInput = () => screen.getByLabelText(/שם האירוע/);

describe("EventSetupScreen — two devices, one event", () => {
  it("an untouched form follows a rename that arrived from the other device", () => {
    const patchEvent = vi.fn();
    const { rerender } = render(<EventSetupScreen {...props(ev0, patchEvent)} />);
    expect(nameInput().value).toBe("החתונה של דנה ויוסי");
    rerender(<EventSetupScreen {...props({ ...ev0, name: "החתונה של דנה ויוסי — יוני" }, patchEvent)} />);
    expect(nameInput().value).toBe("החתונה של דנה ויוסי — יוני");
  });

  it("saving sends only the field the host changed — never the name it did not touch", () => {
    const patchEvent = vi.fn();
    const { rerender } = render(<EventSetupScreen {...props(ev0, patchEvent)} />);
    fireEvent.change(venue(), { target: { value: "אולם הפרחים" } });
    // The rename lands while this form already holds an edit.
    rerender(<EventSetupScreen {...props({ ...ev0, name: "שם חדש מהמחשב" }, patchEvent)} />);
    fireEvent.click(screen.getByRole("button", { name: "שמרו בלבד" }));
    expect(patchEvent).toHaveBeenCalledTimes(1);
    expect(patchEvent.mock.calls[0][0]).toEqual({ venue: "אולם הפרחים" });
  });

  it("a second save on the same form does not send the first save's fields again", () => {
    const patchEvent = vi.fn();
    render(<EventSetupScreen {...props(ev0, patchEvent)} />);
    fireEvent.change(venue(), { target: { value: "אולם א" } });
    fireEvent.click(screen.getByRole("button", { name: "שמרו בלבד" }));
    fireEvent.change(venue(), { target: { value: "אולם ב" } });
    fireEvent.click(screen.getByRole("button", { name: "שמרו בלבד" }));
    expect(patchEvent.mock.calls.map(c => c[0])).toEqual([{ venue: "אולם א" }, { venue: "אולם ב" }]);
  });

  it("leaving with an edit saves only that edit", () => {
    const patchEvent = vi.fn();
    const { unmount } = render(<EventSetupScreen {...props(ev0, patchEvent)} />);
    fireEvent.change(venue(), { target: { value: "אולם הפרחים" } });
    unmount();
    expect(patchEvent).toHaveBeenCalledWith({ venue: "אולם הפרחים" });
  });
});

describe("one custom side name (audit SS-06)", () => {
  it("is used on its own, the other side keeps its usual name", () => {
    const labels = getSideLabels({ type: "חתונה", brideName: "דנה", groomName: "יוסי", sideLabels: { bride: "המשפחה של דנה", groom: "" } });
    expect(labels).toEqual({ bride: "המשפחה של דנה", groom: "צד יוסי" });
  });

  it("comes back in its field after a reload", () => {
    render(<EventSetupScreen {...props({ ...ev0, sideLabels: { bride: "המשפחה של דנה", groom: "" } }, vi.fn())} />);
    expect(screen.getByDisplayValue("המשפחה של דנה")).toBeTruthy();
  });
});
