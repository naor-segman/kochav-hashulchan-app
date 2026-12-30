import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: false, supabase: null }));
const { cleanToken, cleanEmail, maskEmail, isSharedWithMe, managersErrorNote, inviteManager } = await import("./eventManagers.js");
const { scrubRoute } = await import("./errorReport.js");

const TOKEN = "a".repeat(32) + "0123456789abcdef0123456789abcdef";

describe("eventManagers helpers (195.7c)", () => {
  it("a token is 64 hex characters, nothing else", () => {
    expect(cleanToken(TOKEN)).toBe(TOKEN);
    expect(cleanToken(` ${TOKEN.toUpperCase()} `)).toBe(TOKEN);
    expect(cleanToken(TOKEN.slice(1))).toBeNull();
    expect(cleanToken(TOKEN.slice(1) + "g")).toBeNull();
    expect(cleanToken(undefined)).toBeNull();
  });
  it("an address is trimmed, lower-cased, and must look like one", () => {
    expect(cleanEmail("  Dana@Gmail.COM ")).toBe("dana@gmail.com");
    expect(cleanEmail("dana@gmail")).toBeNull();
    expect(cleanEmail("dana gmail.com")).toBeNull();
    expect(cleanEmail("a@b.c".padStart(260, "x"))).toBeNull();
  });
  it("the address waiting to sign in is shown masked: d***@gmail.com (195, decision 20)", () => {
    expect(maskEmail("dana@gmail.com")).toBe("d***@gmail.com");
    expect(maskEmail(" Dana@Gmail.com ")).toBe("D***@Gmail.com");
    expect(maskEmail("@x.com")).toBe("@x.com");
    expect(maskEmail(null)).toBe("");
  });
  it("shared = another account's event, and only when both ids are known", () => {
    expect(isSharedWithMe({ ownerId: "o" }, "me")).toBe(true);
    expect(isSharedWithMe({ ownerId: "me" }, "me")).toBe(false);
    expect(isSharedWithMe({ ownerId: null }, "me")).toBe(false);
    expect(isSharedWithMe({ ownerId: "o" }, null)).toBe(false);
  });
  it("each server refusal has its own sentence", () => {
    expect(managersErrorNote({ message: "manager_limit — an event has at most 2 managers" })).toMatch(/שני מנהלים/);
    expect(managersErrorNote({ message: "invite_email_mismatch" })).toMatch(/לכתובת מייל אחרת/);
    expect(managersErrorNote({ message: "invite_unconfirmed" })).toMatch(/לאשר את כתובת המייל/);
    expect(managersErrorNote({ message: "invite_expired" })).toMatch(/תוקף/);
    expect(managersErrorNote({ message: "invite_used" })).toMatch(/שומשה או בוטלה/);
    expect(managersErrorNote({ message: "invite_rate — too many" })).toMatch(/יותר מדי/);
    expect(managersErrorNote({ code: "PGRST202" })).toMatch(/עוד לא פעילה/);
    expect(managersErrorNote({ message: "boom" })).toMatch(/בדקו את החיבור/);
  });
  it("without a server, a call says so instead of pretending", async () => {
    await expect(inviteManager("c", "a@b.co")).rejects.toMatchObject({ code: "not_configured" });
  });
  it("the invitation token never reaches an error report or analytics", () => {
    expect(scrubRoute(`/join/${TOKEN}`)).toBe("/join/:token");
  });
});
