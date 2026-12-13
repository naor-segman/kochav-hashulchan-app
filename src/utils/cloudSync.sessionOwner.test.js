// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

/* Whose session supabase-js will send with the next request (WORKPLAN 192,
 * review 13.12). supabase-js reads the token from storage on every request,
 * so the moment another tab signs a different account in, this tab's writes
 * go out with THAT account's token — while React here still shows the first
 * one. useEvents asks this before a write, and after a refusal or a read. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: { auth: { storageKey: "sb-test-auth-token" } } }));
const { storedSessionUserId } = await import("./cloudSync.js");

beforeEach(() => localStorage.clear());

describe("storedSessionUserId", () => {
  it("the user of the session supabase-js keeps", () => {
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ access_token: "x", user: { id: "uB" } }));
    expect(storedSessionUserId()).toBe("uB");
  });
  it("the user kept beside the session, when supabase-js stores it apart", () => {
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ access_token: "x" }));
    localStorage.setItem("sb-test-auth-token-user", JSON.stringify({ user: { id: "uC" } }));
    expect(storedSessionUserId()).toBe("uC");
  });
  it("null when it cannot tell — nothing stored, or garbled", () => {
    expect(storedSessionUserId()).toBeNull();
    localStorage.setItem("sb-test-auth-token", "{not json");
    expect(storedSessionUserId()).toBeNull();
  });
});
