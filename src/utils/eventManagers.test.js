import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: false, supabase: null }));
const { cleanToken, cleanEmail, maskEmail, isSharedWithMe, managersErrorNote, inviteManager, INVITE_DAYS, inviteLeft } = await import("./eventManagers.js");
const { readFileSync } = await import("node:fs");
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

/* Round 3 (owner 30.12): an addition is good for 14 days. The server's default
 * (20261230100600_round3) and the card's words are the same number. */
describe("the addition's 14 days (round 3)", () => {
  it("INVITE_DAYS is the server's default", () => {
    const sql = readFileSync(new URL("../../supabase/migrations/20261230100600_round3.sql", import.meta.url), "utf8");
    expect(sql).toContain(`alter column expires_at set default now() + interval '${INVITE_DAYS} days';`);
    expect(sql).toContain(`set expires_at = i.created_at + interval '${INVITE_DAYS} days'`);
    expect(INVITE_DAYS).toBe(14);
  });
  it("what is left, in words", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    expect(inviteLeft("2027-01-13T12:00:00Z", now)).toBe("בתוקף עוד 14 ימים");
    expect(inviteLeft("2026-12-31T13:00:00Z", now)).toBe("בתוקף עוד יום אחד");
    expect(inviteLeft("2026-12-30T20:00:00Z", now)).toBe("בתוקף עוד פחות מיום");
    expect(inviteLeft("2026-12-30T11:00:00Z", now)).toBe("");
    expect(inviteLeft(null, now)).toBe("");
    expect(inviteLeft("nonsense", now)).toBe("");
  });
});
