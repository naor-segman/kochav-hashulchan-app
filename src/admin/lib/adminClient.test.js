import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* The admin site's Supabase client (176, spec §6.1): its own session key, a
 * deadline on every request, and null when the site is not configured. */

const createClient = vi.fn(() => ({ auth: {} }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

beforeEach(() => { vi.resetModules(); createClient.mockClear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("adminClient", () => {
  it("is null, and creates nothing, without the env vars", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const m = await import("./adminClient.js");
    expect(m.supabase).toBeNull();
    expect(m.isSupabaseConfigured).toBe(false);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("keeps the operator's session under its own key, never the customer's", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "k");
    const m = await import("./adminClient.js");
    expect(m.isSupabaseConfigured).toBe(true);
    const [url, key, opts] = createClient.mock.calls[0];
    expect([url, key]).toEqual(["https://x.supabase.co", "k"]);
    expect(opts.auth).toEqual({ storageKey: "unica-admin-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true });
    expect(opts.global.fetch).toBe(m.adminFetch);
  });

  it("puts a 15-second deadline on a request", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    const seen = [];
    vi.stubGlobal("fetch", (input, init) => { seen.push(init); return Promise.resolve("ok"); });
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { adminFetch } = await import("./adminClient.js");
    await adminFetch("https://x/rest/v1/rpc/admin_overview", { method: "POST" });
    expect(timeout).toHaveBeenCalledWith(15000);
    expect(seen[0].signal).toBeInstanceOf(AbortSignal);
    expect(seen[0].method).toBe("POST");
    timeout.mockRestore();
  });

  it("keeps the caller's own abort working alongside the deadline", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    const seen = [];
    vi.stubGlobal("fetch", (input, init) => { seen.push(init); return Promise.resolve("ok"); });
    const { adminFetch } = await import("./adminClient.js");
    const mine = new AbortController();
    await adminFetch("https://x", { signal: mine.signal });
    mine.abort();
    expect(seen[0].signal.aborted).toBe(true);
  });
});
