import { describe, it, expect } from "vitest";
import { DEFAULT_PERSONAL_GREETING, greetingParts, greetingText, normalizePersonalGreeting, PERSONAL_GREETING_MAX } from "./personalGreeting.js";
import { normalizeEvent } from "./eventHelpers.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { syncBaseOf, threeWayScalars } from "./syncBase.js";

// 138, owner 13.12: "הנוסח צריך להיות קצת יותר קליל … גם ככה הם יכולים לשנות אותו".

describe("the default greeting", () => {
  it("is light, plural and celebratory — not the formal לכבוד", () => {
    expect(DEFAULT_PERSONAL_GREETING).toBe("{שם}, מחכים לכם! 🎉");
    expect(greetingText(null, "משפחת כהן")).toBe("משפחת כהן, מחכים לכם! 🎉");
    expect(greetingText("", "דנה")).not.toContain("לכבוד");
  });
  it("an empty or blank greeting reads as the default", () => {
    expect(greetingText("   ", "דנה")).toBe("דנה, מחכים לכם! 🎉");
    expect(greetingText(undefined, "דנה")).toBe("דנה, מחכים לכם! 🎉");
  });
});

describe("the host's own greeting", () => {
  it("puts the name where {שם} is — and {{שם}}, the messages screen's spelling", () => {
    expect(greetingParts("היי {שם}, נתראה!", "דנה")).toEqual(["היי ", { name: "דנה" }, ", נתראה!"]);
    expect(greetingText("היי {{שם}} 💛", "דנה")).toBe("היי דנה 💛");
    expect(greetingParts("{שם} ו{שם}", "X")).toEqual([{ name: "X" }, " ו", { name: "X" }]);
  });
  it("without a placeholder: shown as written", () => {
    expect(greetingParts("מחכים לכם!", "דנה")).toEqual(["מחכים לכם!"]);
  });
  it("is capped, and anything but a string is null", () => {
    expect(normalizePersonalGreeting("א".repeat(500))).toHaveLength(PERSONAL_GREETING_MAX);
    expect(normalizePersonalGreeting(42)).toBeNull();
    expect(normalizePersonalGreeting(undefined)).toBeNull();
    expect(normalizePersonalGreeting("")).toBe("");
  });
});

describe("the greeting is stored on the event and survives (bug class 3)", () => {
  const ev = normalizeEvent({ id: "e1", name: "החתונה", createdAt: 1700000000000, personalGreeting: "היי {שם}, איזה כיף! 💛" });
  it("normalizeEvent keeps it; an event that never set one has null", () => {
    expect(ev.personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
    expect(normalizeEvent({ id: "e2" }).personalGreeting).toBeNull();
    expect(normalizeEvent(JSON.parse(JSON.stringify(ev))).personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
  });
  it("local → cloud → local, and the payload carries it for the server", () => {
    const payload = mapLocalEventToCloudPayload(ev, "user-1");
    expect(payload.payload.personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
    const back = mapCloudEventToLocalEvent({ ...payload, id: "cloud-uuid", created_at: new Date(0).toISOString() });
    expect(back.personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
    expect(normalizeEvent(back).personalGreeting).toBe("היי {שם}, איזה כיף! 💛");
  });
  it("a cleared field ('') survives as '', not as null", () => {
    const cleared = normalizeEvent({ ...ev, personalGreeting: "" });
    const payload = mapLocalEventToCloudPayload(cleared, "user-1");
    expect(mapCloudEventToLocalEvent({ ...payload, id: "c", created_at: new Date(0).toISOString() }).personalGreeting).toBe("");
  });
  // A stale laptop's unrelated, newer edit must not put the old greeting back.
  it("a sync against the base: the side that changed it wins", () => {
    const base = syncBaseOf(ev);
    const local = { ...ev, personalGreeting: "{שם}, איזה כיף שאתם באים!" };
    const cloud = { ...ev, name: "החתונה של דנה" };
    const { event } = threeWayScalars(cloud, local, cloud, base);
    expect(event.personalGreeting).toBe("{שם}, איזה כיף שאתם באים!");
  });
});
