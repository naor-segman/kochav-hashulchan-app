import { describe, it, expect } from "vitest";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { normalizeEvent, duplicateEvent } from "./eventHelpers.js";
import { applyGuestForm, guestToForm } from "./guestForm.js";

// 138 — a guest's personal-link token lives on the guest row (payload.guests).
// A field the cloud round-trip drops is silent data loss (bug class 3), and
// here the loss would be worse than usual: every link already sent to that
// guest would stop resolving, with nothing on the host's screen to say so.

const T = "pA1b2C3d4E5f6G7h8I9j0K";
const local = normalizeEvent({
  id: "e1", name: "החתונה", createdAt: 1700000000000,
  tables: [], seating: {},
  guests: [{ id: "g1", name: "דנה", side: "bride", group: "חברים", count: 2, linkToken: T, linkSentAt: 1765000000000,
    linkTokenAliases: ["pO1b2C3d4E5f6G7h8I9j0K"], formerIds: ["old-g"] }, { id: "g2", name: "יוסי" }],
});

describe("the guest token survives", () => {
  it("local → cloud → local", () => {
    const payload = mapLocalEventToCloudPayload(local, "user-1");
    const back = mapCloudEventToLocalEvent({ ...payload, id: "cloud-uuid", created_at: new Date(0).toISOString() });
    expect(back.guests.find(g => g.id === "g1").linkToken).toBe(T);
    expect(back.guests.find(g => g.id === "g2").linkToken).toBeUndefined();
    // …and the record that it was sent: without it "לא פתח" vanishes after a sync.
    expect(back.guests.find(g => g.id === "g1").linkSentAt).toBe(1765000000000);
    // …and a merged row's old token and id (review 13.12): without them a
    // link sent before the merge stops resolving after a sync.
    expect(back.guests.find(g => g.id === "g1").linkTokenAliases).toEqual(["pO1b2C3d4E5f6G7h8I9j0K"]);
    expect(back.guests.find(g => g.id === "g1").formerIds).toEqual(["old-g"]);
  });
  it("normalizeEvent (the gateway every load goes through)", () => {
    expect(normalizeEvent(JSON.parse(JSON.stringify(local))).guests[0].linkToken).toBe(T);
    expect(normalizeEvent(JSON.parse(JSON.stringify(local))).guests[0].linkSentAt).toBe(1765000000000);
  });
  it("editing the guest in the form", () => {
    const g = local.guests[0];
    const edited = applyGuestForm(g, { ...guestToForm(g, "חברים"), name: "דנה כהן" }, "חברים");
    expect(edited.name).toBe("דנה כהן");
    expect(edited.linkToken).toBe(T);
    expect(edited.linkSentAt).toBe(1765000000000);
    expect(edited.linkTokenAliases).toEqual(["pO1b2C3d4E5f6G7h8I9j0K"]);
    expect(edited.formerIds).toEqual(["old-g"]);
  });
});

describe("a copied event does not carry the tokens", () => {
  it("duplicateEvent drops them — the copy's links were never sent", () => {
    const dup = duplicateEvent(local);
    expect(dup.guests.every(g => g.linkToken === undefined && g.linkSentAt === undefined
      && g.linkTokenAliases === undefined && g.formerIds === undefined)).toBe(true);
  });
});
