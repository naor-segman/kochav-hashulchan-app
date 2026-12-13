import { describe, it, expect, vi, beforeEach } from "vitest";

// 138 — the client half of the personal guest link: what is sent, and that a
// server WITHOUT migration 20261213000300 leaves every page working as before.

const rpc = vi.fn();
const fromFn = vi.fn();
vi.mock("../lib/supabase.js", () => ({
  supabase: { rpc: (...a) => rpc(...a), from: (...a) => fromFn(...a) },
  isSupabaseConfigured: true,
}));

const { submitRSVP, fetchRSVPResponses, fetchPersonalGuest, markPersonalLinkViewed, fetchGuestLinkViews } =
  await import("./publicTokens.js");

const T = "pA1b2C3d4E5f6G7h8I9j0K";
beforeEach(() => { rpc.mockReset(); fromFn.mockReset(); });

/** A PostgREST query stub: every chained call returns itself; awaiting it gives `result(cols)`. */
function query(result) {
  const calls = [];
  const q = {
    select: (cols) => { calls.push(cols); return q; },
    eq: () => q, order: () => q,
    then: (res, rej) => Promise.resolve(result(calls.at(-1))).then(res, rej),
  };
  return { q, calls };
}

describe("submitRSVP from a personal link", () => {
  it("sends the guest token", async () => {
    rpc.mockResolvedValue({ error: null });
    await submitRSVP("rsvp-tok", { name: "דנה", status: "yes", guestsCount: 2, guestToken: T });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1].guest_token).toBe(T);
  });
  it("the generic link sends exactly the eight arguments it always did", async () => {
    rpc.mockResolvedValue({ error: null });
    await submitRSVP("rsvp-tok", { name: "דנה", status: "yes", guestsCount: 2 });
    expect(Object.keys(rpc.mock.calls[0][1]).sort()).toEqual(
      ["companions", "guest_name", "guests_count", "meal", "phone", "shuttle_id", "status", "token_value"]);
  });
  it("a server without the migration (PGRST202): the answer still goes, as an ordinary one", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "PGRST202", message: "Could not find the function" } })
       .mockResolvedValueOnce({ error: null });
    await submitRSVP("rsvp-tok", { name: "דנה", status: "no", guestToken: T });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1].guest_token).toBeUndefined();
  });
  it("any other error is the guest's to see — not retried as if it were the old server", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0001", message: "rate limited" } });
    await expect(submitRSVP("rsvp-tok", { name: "דנה", status: "no", guestToken: T })).rejects.toMatchObject({ message: "rate limited" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("a malformed token is not sent", async () => {
    rpc.mockResolvedValue({ error: null });
    await submitRSVP("rsvp-tok", { name: "דנה", status: "no", guestToken: "x" });
    expect(rpc.mock.calls[0][1].guest_token).toBeUndefined();
  });
});

describe("fetchRSVPResponses", () => {
  it("asks for guest_id", async () => {
    const { q, calls } = query(() => ({ data: [{ id: "r1", guest_id: "g1" }], error: null }));
    fromFn.mockReturnValue(q);
    const rows = await fetchRSVPResponses("ev1");
    expect(calls[0]).toContain("guest_id");
    expect(rows[0].guest_id).toBe("g1");
  });
  it("before the migration (no such column) the screen still gets every answer", async () => {
    const { q, calls } = query(cols => (cols.includes("guest_id")
      ? { data: null, error: { code: "42703", message: "column rsvp_responses.guest_id does not exist" } }
      : { data: [{ id: "r1" }], error: null }));
    fromFn.mockReturnValue(q);
    const rows = await fetchRSVPResponses("ev1");
    expect(calls.length).toBe(2);
    expect(calls[1]).not.toContain("guest_id");
    expect(rows).toEqual([{ id: "r1" }]);
  });
  it("a real error is still an error", async () => {
    const { q } = query(() => ({ data: null, error: { code: "500", message: "boom" } }));
    fromFn.mockReturnValue(q);
    await expect(fetchRSVPResponses("ev1")).rejects.toMatchObject({ message: "boom" });
  });
});

describe("fetchPersonalGuest", () => {
  it("maps the server's answer", async () => {
    rpc.mockResolvedValue({ data: { name: " דנה כהן ", count: 3, status: "yes", meal: "צמחוני", companions: ["אבי", 7] }, error: null });
    const g = await fetchPersonalGuest("rsvp", "rsvp-tok", T);
    expect(rpc).toHaveBeenCalledWith("personal_guest_by_token", { token_type: "rsvp", token_value: "rsvp-tok", guest_token: T });
    expect(g).toEqual({ name: "דנה כהן", count: 3, status: "yes", meal: "צמחוני", companions: ["אבי"], greeting: null });
  });
  // Owner 13.12: the host's own greeting line rides with the guest.
  it("passes the host's greeting on; blank or not a string is null (the page's default)", async () => {
    rpc.mockResolvedValueOnce({ data: { name: "דנה", count: 1, greeting: "היי {שם}, איזה כיף! 💛" }, error: null });
    expect((await fetchPersonalGuest("rsvp", "rsvp-tok", T)).greeting).toBe("היי {שם}, איזה כיף! 💛");
    rpc.mockResolvedValueOnce({ data: { name: "דנה", count: 1, greeting: "  " }, error: null });
    expect((await fetchPersonalGuest("rsvp", "rsvp-tok", T)).greeting).toBeNull();
    rpc.mockResolvedValueOnce({ data: { name: "דנה", count: 1, greeting: { x: 1 } }, error: null });
    expect((await fetchPersonalGuest("rsvp", "rsvp-tok", T)).greeting).toBeNull();
  });
  it("no guest, an error, or no function on the server: null — the page shows itself without a name", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await fetchPersonalGuest("rsvp", "rsvp-tok", T)).toBeNull();
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    expect(await fetchPersonalGuest("rsvp", "rsvp-tok", T)).toBeNull();
    rpc.mockRejectedValueOnce(new Error("offline"));
    expect(await fetchPersonalGuest("rsvp", "rsvp-tok", T)).toBeNull();
  });
  it("no token: nothing is asked", async () => {
    expect(await fetchPersonalGuest("rsvp", "rsvp-tok", null)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("markPersonalLinkViewed", () => {
  it("calls the stamp", async () => {
    rpc.mockResolvedValue({ error: null });
    await markPersonalLinkViewed("invite", "inv-tok", T);
    expect(rpc).toHaveBeenCalledWith("mark_personal_link_viewed", { token_type: "invite", token_value: "inv-tok", guest_token: T });
  });
  it("never throws", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    await expect(markPersonalLinkViewed("invite", "inv-tok", T)).resolves.toBeUndefined();
  });
});

describe("fetchGuestLinkViews", () => {
  it("guest id → view", async () => {
    const { q } = query(() => ({ data: [{ guest_id: "g1", first_viewed_at: "a", last_viewed_at: "b", views: 2 }], error: null }));
    fromFn.mockReturnValue(q);
    const m = await fetchGuestLinkViews("ev1");
    expect(fromFn).toHaveBeenCalledWith("guest_link_views");
    expect(m.get("g1")).toEqual({ firstViewedAt: "a", lastViewedAt: "b", views: 2 });
  });
  it("no table yet: null (unknown), never an empty map that would read as 'nobody opened'", async () => {
    const { q } = query(() => ({ data: null, error: { code: "42P01" } }));
    fromFn.mockReturnValue(q);
    expect(await fetchGuestLinkViews("ev1")).toBeNull();
  });
});
