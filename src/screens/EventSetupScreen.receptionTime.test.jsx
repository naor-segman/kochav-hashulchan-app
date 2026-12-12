// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "../test/dom.js";
import EventSetupScreen from "./EventSetupScreen.jsx";

/* 137 (owner, 6.10): "שעת קבלת פנים" decides the Hebrew date the guests see.
 * Review 6.10: the input sat in a wrapper div, so its label pointed at the
 * div and the field had no accessible name. */
const ev = { id: "e1", name: "החתונה", type: "חתונה", date: "2026-10-06", venue: "", guests: [], tables: [] };

describe("EventSetupScreen — reception time", () => {
  it("is a labelled field, described by the Hebrew date it gives", () => {
    render(<EventSetupScreen activeEvent={ev} patchEvent={vi.fn()} go={() => {}} showToast={vi.fn()} />);
    const input = screen.getByLabelText(/שעת קבלת פנים/);
    expect(input.getAttribute("type")).toBe("time");
    const line = document.getElementById(input.getAttribute("aria-describedby"));
    expect(line.textContent).toMatch(/כ״ה בתשרי תשפ״ז/);
    fireEvent.change(input, { target: { value: "19:30" } });
    expect(line.textContent).toMatch(/כ״ו בתשרי תשפ״ז \(אחרי השקיעה\)/);
  });

  it("is saved with the event when the screen is left", () => {
    const patchEvent = vi.fn();
    const { unmount } = render(<EventSetupScreen activeEvent={ev} patchEvent={patchEvent} go={() => {}} showToast={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/שעת קבלת פנים/), { target: { value: "19:30" } });
    unmount();
    expect(patchEvent.mock.calls[0][0].receptionTime).toBe("19:30");
  });
});

/* 192 r3 (after SI-01): the guest pages date an evening event by the site's
 * schedule when the reception time is empty and the site is published. The
 * line under the field has to say the same date they print. */
describe("EventSetupScreen — the Hebrew date the guests see", () => {
  const evening = {
    ...ev, date: "2027-01-20", receptionTime: "",
    eventSite: { enabled: true, schedule: [{ time: "19:30", title: "קבלת פנים" }] },
  };
  it("with no reception time, a published site's schedule decides it, and the line says so", async () => {
    const { hebrewCalendarDate, hebrewDateTime } = await import("../utils/hebrewDate.js");
    // What a guest page prints for this event (HebrewDate.jsx).
    const guest = hebrewCalendarDate(evening.date, hebrewDateTime({ ...evening, site: evening.eventSite }));
    render(<EventSetupScreen activeEvent={evening} patchEvent={vi.fn()} go={() => {}} showToast={vi.fn()} />);
    const line = document.getElementById("setup-hebrew-date");
    expect(line.textContent).toContain(guest);
    expect(line.textContent).toMatch(/י״ג בשבט תשפ״ז/);
    expect(line.textContent).toMatch(/לפי 19:30 בלו״ז של אתר האירוע/);
  });
  it("an unpublished site's schedule does not count — nor on the guest pages", () => {
    render(<EventSetupScreen activeEvent={{ ...evening, eventSite: { ...evening.eventSite, enabled: false } }} patchEvent={vi.fn()} go={() => {}} showToast={vi.fn()} />);
    const line = document.getElementById("setup-hebrew-date");
    expect(line.textContent).toMatch(/י״ב בשבט תשפ״ז/);
    expect(line.textContent).not.toMatch(/בלו״ז/);
  });
  it("a reception time typed in the form wins over the schedule", () => {
    render(<EventSetupScreen activeEvent={evening} patchEvent={vi.fn()} go={() => {}} showToast={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/שעת קבלת פנים/), { target: { value: "12:00" } });
    const line = document.getElementById("setup-hebrew-date");
    expect(line.textContent).toMatch(/י״ב בשבט תשפ״ז/);
    expect(line.textContent).not.toMatch(/בלו״ז/);
  });
});

/* 192 CD-08: the business example is the same one /start gives, and no
 * company is named after the product's old name ('כוכב'). */
describe("EventSetupScreen — the business example", () => {
  it("is 'חברת אורן בע\"מ', as on /start", () => {
    render(<EventSetupScreen activeEvent={{ ...ev, type: "אירוע עסקי" }} patchEvent={vi.fn()} go={() => {}} showToast={vi.fn()} />);
    const org = screen.getByLabelText(/שם הארגון/);
    expect(org.getAttribute("placeholder")).toBe('לדוגמה: חברת אורן בע"מ');
    expect(document.body.innerHTML).not.toContain("כוכב");
  });
});
