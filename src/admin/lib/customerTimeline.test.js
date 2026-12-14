import { describe, it, expect } from "vitest";
import { buildCustomerTimeline, TIMELINE_KIND } from "./customerTimeline.js";

/* D17 — the per-customer timeline (176). Pure, from admin_user_detail. */
const NOW = new Date("2026-12-14T10:00:00+02:00");
const DETAIL = {
  id: "u1",
  created_at: "2026-11-01T09:00:00+02:00",
  email_confirmed_at: "2026-11-01T09:05:00+02:00",
  last_sign_in_at: "2026-12-13T20:00:00+02:00",
  events: [
    { id: "e1", name: "החתונה של דנה", created_at: "2026-11-02T10:00:00+02:00", updated_at: "2026-12-10T12:00:00+02:00" },
    { id: "e2", name: "", created_at: "2026-11-20T10:00:00+02:00", updated_at: "2026-11-20T10:00:00.400+02:00" },
  ],
  purchases: [
    { id: "s1", event_id: "e1", event_name: "החתונה של דנה", plan: "pro", is_manually_managed: false, created_at: "2026-11-05T10:00:00+02:00", expires_at: null },
    { id: "s2", event_id: null, plan: "enterprise", is_manually_managed: true, created_at: "2026-11-10T10:00:00+02:00", expires_at: "2026-12-01T00:00:00+02:00" },
  ],
  feedback: [{ id: 7, message: "  שאלה   על\nהמקומות " + "א".repeat(200), created_at: "2026-12-11T08:00:00+02:00" }],
  errors: [{ id: 9, message: "TypeError: x is undefined", created_at: "2026-12-12T08:00:00+02:00" }],
  audit: [{ id: 3, at: "2026-12-12T09:00:00+02:00", action: "user.ban", actor_email: "owner@x.test", note: "בקשה בטלפון" }],
};

describe("buildCustomerTimeline", () => {
  it("lists every kind, newest first", () => {
    const t = buildCustomerTimeline(DETAIL, NOW);
    expect(t.map((r) => r.kind)).toEqual([
      "sign_in", "admin", "error", "feedback", "event_updated", "purchase_ended",
      "event_created", "purchase", "purchase", "event_created", "confirm", "signup",
    ]);
    for (let i = 1; i < t.length; i++) expect(t[i - 1].t).toBeGreaterThanOrEqual(t[i].t);
    for (const r of t) expect(TIMELINE_KIND[r.kind]).toBeTruthy();
  });

  it("names events and links them; an unnamed event says so", () => {
    const t = buildCustomerTimeline(DETAIL, NOW);
    const created = t.filter((r) => r.kind === "event_created");
    expect(created.map((r) => r.title)).toEqual(["פתח אירוע בלי שם", "פתח אירוע „החתונה של דנה”"]);
    expect(created[1].to).toBe("/admin/events/e1");
  });

  it("an event saved once is not also 'updated'", () => {
    const t = buildCustomerTimeline(DETAIL, NOW);
    expect(t.filter((r) => r.kind === "event_updated").map((r) => r.id)).toEqual(["event_updated:e1"]);
  });

  it("purchases: paid vs given by an admin, and a package that already ended", () => {
    const t = buildCustomerTimeline(DETAIL, NOW);
    const titles = t.filter((r) => r.kind.startsWith("purchase")).map((r) => r.title);
    expect(titles.some((x) => x.startsWith("רכש חבילה") && x.endsWith("לאירוע „החתונה של דנה”"))).toBe(true);
    expect(titles.some((x) => x.startsWith("קיבל חבילה") && x.endsWith("לכל החשבון"))).toBe(true);
    expect(t.filter((r) => r.kind === "purchase_ended")).toHaveLength(1);
    // Before the end date it has not ended yet.
    expect(buildCustomerTimeline(DETAIL, new Date("2026-11-20T00:00:00+02:00")).some((r) => r.kind === "purchase_ended")).toBe(false);
  });

  it("customer text is shortened and whitespace-collapsed", () => {
    const fb = buildCustomerTimeline(DETAIL, NOW).find((r) => r.kind === "feedback");
    expect(fb.text.startsWith("שאלה על המקומות א")).toBe(true);
    expect(fb.text.length).toBe(90);
    expect(fb.text.endsWith("…")).toBe(true);
  });

  it("admin actions carry the Hebrew label, who and why", () => {
    const a = buildCustomerTimeline(DETAIL, NOW).find((r) => r.kind === "admin");
    expect(a.title).toBe("מנהל: חסימת לקוח");
    expect(a.text).toBe("owner@x.test · בקשה בטלפון");
  });

  it("same second: the signup stays under the event opened with it", () => {
    const at = "2026-11-01T09:00:00Z";
    const t = buildCustomerTimeline({ id: "u", created_at: at, events: [{ id: "e", name: "x", created_at: at, updated_at: at }] }, NOW);
    expect(t.map((r) => r.kind)).toEqual(["event_created", "signup"]);
  });

  it("skips broken or missing dates instead of sorting NaN", () => {
    const t = buildCustomerTimeline({ id: "u", created_at: "not a date", last_sign_in_at: null,
      events: [{ id: "e", name: "x", created_at: "2026-01-01T00:00:00Z", updated_at: "garbage" }], feedback: [{ id: 1, created_at: undefined }] }, NOW);
    expect(t.map((r) => r.id)).toEqual(["event_created:e"]);
  });

  it("is safe on nothing", () => {
    expect(buildCustomerTimeline(null, NOW)).toEqual([]);
    expect(buildCustomerTimeline({}, NOW)).toEqual([]);
    expect(buildCustomerTimeline({ events: "x", purchases: null }, NOW)).toEqual([]);
  });
});
