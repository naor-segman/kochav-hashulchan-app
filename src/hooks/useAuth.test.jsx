// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "./../test/dom.js";

// useAuth is imported by eleven files and had no tests. Its pure core —
// isCloudBacked and pruneCloudBackedEvents — is covered in storage.test.js;
// what was not covered is the WIRING, and the wiring is where the damage is:
// which user's bucket gets pruned, and whether the app ever stops loading.

let sessionResult;          // what getSession() resolves (or rejects) with
let authCallback;           // the handler onAuthStateChange was given
const unsubscribe = vi.fn();
const pruneSpy    = vi.fn();
const resetSpy    = vi.fn();

vi.mock("../lib/supabase.js", () => ({
  supabase: {
    auth: {
      storageKey: "sb-test-auth-token",
      getSession: () => (sessionResult instanceof Error
        ? Promise.reject(sessionResult)
        : Promise.resolve({ data: { session: sessionResult } })),
      onAuthStateChange: (cb) => {
        authCallback = cb;
        return { data: { subscription: { unsubscribe } } };
      },
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signUp: vi.fn(async () => ({ data: { user: { id: "u1" } }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  },
  isSupabaseConfigured: true,
}));

vi.mock("../utils/storage.js", async (orig) => ({
  ...(await orig()),
  pruneCloudBackedEvents: (...a) => pruneSpy(...a),
  userStorageKey: (id) => "kochav_hashulchan_v1::u_" + id,
}));

vi.mock("../lib/analytics.js", async (orig) => ({
  ...(await orig()),
  resetAnalytics: (...a) => resetSpy(...a),
}));

// 166 — the evening summary's push subscription, on leaving an account.
const pushOrder = [];
const forgetSpy  = vi.fn(async () => { pushOrder.push("forget"); });
const releaseSpy = vi.fn(async () => { pushOrder.push("release"); });
vi.mock("../utils/pushSubscription.js", () => ({
  forgetDeviceOnServer: (...a) => forgetSpy(...a),
  releaseDeviceSubscription: (...a) => releaseSpy(...a),
}));

const { AuthProvider, useAuth } = await import("./useAuth.js");

function Probe() {
  const { user, loading } = useAuth();
  return <div data-testid="probe">{loading ? "loading" : (user ? user.id : "anon")}</div>;
}
const show = () => render(<AuthProvider><Probe /></AuthProvider>);
const text = () => screen.getByTestId("probe").textContent;

beforeEach(() => {
  sessionResult = null; authCallback = null;
  unsubscribe.mockReset(); pruneSpy.mockReset();
});

const signedOutElsewhere = () => { localStorage.setItem("unica_signout_at", String(Date.now())); authCallback("SIGNED_OUT", null); };

describe("useAuth — restoring the session", () => {
  it("reports the signed-in user once the session resolves", async () => {
    sessionResult = { user: { id: "u1", email: "a@b.c" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
  });

  // Without the catch, a session restore that fails on venue wifi leaves
  // loading true forever and the app renders a blank screen with no way out.
  it("stops loading even when the session restore fails outright", async () => {
    sessionResult = new Error("network down");
    show();
    await waitFor(() => expect(text()).toBe("anon"));
  });

  it("offline with the session still stored: the stored user, not logged-out (סב14)", async () => {
    // A host at a venue with no signal whose token expired: the restore fails,
    // and their events are under THEIR key on this device.
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id: "u9" } }));
    sessionResult = new Error("Failed to fetch");
    show();
    await waitFor(() => expect(text()).toBe("u9"));
    localStorage.removeItem("sb-test-auth-token");
  });

  it("stops loading when there is simply no session", async () => {
    sessionResult = null;
    show();
    await waitFor(() => expect(text()).toBe("anon"));
  });
});

describe("useAuth — what signing out is allowed to delete", () => {
  // A sign-out the user CHOSE — here, in another tab of this browser, which
  // stamps the moment (useAuth). A session that ends on its own keeps the
  // account on screen and prunes nothing: see the 11.12 block below.
  // The bucket is keyed per user, and by the time SIGNED_OUT arrives the
  // session is already gone — so the id has to come from what was remembered
  // BEFORE. Pruning the wrong key either deletes nothing (leaving a stranger's
  // guest list on a venue tablet) or, on an account switch, the wrong person's.
  it("prunes the bucket of the user who was signed in, not the empty new one", async () => {
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    await act(async () => { signedOutElsewhere(); });
    expect(pruneSpy).toHaveBeenCalledTimes(1);
    expect(pruneSpy.mock.calls[0][0]).toContain("u_u1");
  });

  it("forgets the analytics identity, so the next person is not recorded as this one (סב11)", async () => {
    sessionResult = { user: { id: "u1" } };
    resetSpy.mockClear();
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    await act(async () => { signedOutElsewhere(); });
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it("prunes nothing when nobody was signed in to begin with", async () => {
    sessionResult = null;
    show();
    await waitFor(() => expect(text()).toBe("anon"));
    await act(async () => { signedOutElsewhere(); });
    expect(pruneSpy).not.toHaveBeenCalled();
  });

  it("does not prune on any other auth event", async () => {
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    for (const e of ["SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED", "INITIAL_SESSION"]) {
      await act(async () => { authCallback(e, { user: { id: "u1" } }); });
    }
    expect(pruneSpy).not.toHaveBeenCalled();
  });

  // Storage can be blocked (private mode, a locked-down tablet). The session
  // still has to end — a sign-out that throws leaves the user signed in.
  it("still signs out when the prune throws", async () => {
    pruneSpy.mockImplementation(() => { throw new Error("storage blocked"); });
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    await act(async () => { signedOutElsewhere(); });
    await waitFor(() => expect(text()).toBe("anon"));
  });

  // An account switch: the OLD user's bucket is the one to clear.
  it("follows the switch, so a later sign-out prunes the second account", async () => {
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    await act(async () => { authCallback("SIGNED_IN", { user: { id: "u2" } }); });
    await waitFor(() => expect(text()).toBe("u2"));
    // Another account signing in over u1 leaves u1 the way a sign-out would
    // (audit ACC-06, 11.12) — then a later sign-out prunes u2.
    expect(pruneSpy.mock.calls.map(c => c[0])).toEqual([expect.stringContaining("u_u1")]);
    await act(async () => { signedOutElsewhere(); });
    expect(pruneSpy.mock.calls.map(c => c[0])).toEqual([expect.stringContaining("u_u1"), expect.stringContaining("u_u2")]);
  });
});

describe("useAuth — a reset link for another account (resync check, ACC-06)", () => {
  it("PASSWORD_RECOVERY as a different account leaves the previous one like a sign-out", async () => {
    sessionResult = { user: { id: "bob" } };
    show();
    await waitFor(() => expect(text()).toBe("bob"));
    await act(async () => { authCallback("PASSWORD_RECOVERY", { user: { id: "alice" } }); });
    await waitFor(() => expect(text()).toBe("alice"));
    expect(pruneSpy.mock.calls.map(c => c[0])).toEqual([expect.stringContaining("u_bob")]);
  });
});

describe("useAuth — teardown", () => {
  it("unsubscribes from auth events when it unmounts", async () => {
    sessionResult = { user: { id: "u1" } };
    const { unmount } = show();
    await waitFor(() => expect(text()).toBe("u1"));
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe("useAuth — signing out clears the service worker's Supabase cache (102)", () => {
  it("deletes the cache vite.config.js stores Supabase reads in", async () => {
    const del = vi.fn(async () => true);
    globalThis.caches = { delete: del };
    try {
      sessionResult = { user: { id: "u1" } };
      show();
      await waitFor(() => expect(text()).toBe("u1"));
      await act(async () => { signedOutElsewhere(); });
      expect(del).toHaveBeenCalledWith("supabase-api");
    } finally { delete globalThis.caches; }
  });

  it("and again when a different account signs in — a late read may have re-created it (ב11)", async () => {
    const del = vi.fn(async () => true);
    globalThis.caches = { delete: del };
    try {
      sessionResult = { user: { id: "u1" } };
      show();
      await waitFor(() => expect(text()).toBe("u1"));
      await act(async () => { authCallback("SIGNED_IN", { user: { id: "u1" } }); });
      expect(del).not.toHaveBeenCalled();                 // the same account: a token refresh, not a new person
      await act(async () => { authCallback("SIGNED_IN", { user: { id: "u2" } }); });
      expect(del).toHaveBeenCalledWith("supabase-api");
    } finally { delete globalThis.caches; }
  });

  it("and it is the same name the service worker uses", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("vite.config.js", "utf8")).toMatch(/cacheName: 'supabase-api'/);
  });
});

describe("useAuth — a sign-out the server did not accept (37a)", () => {
  // supabase-js resolves { error } and KEEPS the session when the logout call
  // fails (offline, 5xx). signOut() used to drop that error, so the account
  // screen navigated home as if the host had left while they were still in.
  function Grab({ into }) { into.api = useAuth(); return null; }

  it("throws the error instead of resolving as though it worked", async () => {
    const { supabase } = await import("../lib/supabase.js");
    const err = Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 });
    supabase.auth.signOut.mockResolvedValueOnce({ error: err });
    const box = {};
    render(<AuthProvider><Grab into={box} /></AuthProvider>);
    await waitFor(() => expect(box.api.loading).toBe(false));
    await expect(box.api.signOut()).rejects.toBe(err);
  });

  it("resolves when the server signed the session out", async () => {
    const box = {};
    render(<AuthProvider><Grab into={box} /></AuthProvider>);
    await waitFor(() => expect(box.api.loading).toBe(false));
    await expect(box.api.signOut()).resolves.toBeUndefined();
  });
});

/* Owner 11.12: a sign-out on the phone ended the computer's session (supabase-js
 * signs out GLOBALLY by default), the computer fell silently into signed-out
 * mode, and the two devices ended up with different events. */
const supa = (await import("../lib/supabase.js")).supabase;
describe("useAuth — signing out, and a session that ends on its own (11.12)", () => {
  function LostProbe() {
    const { user, loading, sessionLost, signOut } = useAuth();
    return (<>
      <div data-testid="probe">{loading ? "loading" : (user ? user.id : "anon")}</div>
      <div data-testid="lost">{sessionLost ? "lost" : "ok"}</div>
      <button onClick={() => signOut()}>out</button>
    </>);
  }
  const lost = () => screen.getByTestId("lost").textContent;
  beforeEach(() => { localStorage.clear(); supa.auth.signOut.mockClear(); });

  it("signs out of THIS device only (scope local), and that is not a lost session", async () => {
    sessionResult = { user: { id: "u1" } };
    render(<AuthProvider><LostProbe /></AuthProvider>);
    await waitFor(() => expect(text()).toBe("u1"));
    supa.auth.signOut.mockImplementationOnce(async () => { authCallback("SIGNED_OUT", null); return { error: null }; });
    const writes = vi.spyOn(Storage.prototype, "setItem");
    await act(async () => { screen.getByText("out").click(); });
    // Not even for a moment: no "lost" banner flashes during a chosen sign-out.
    expect(writes.mock.calls.some(([k]) => k === "unica_session_lost")).toBe(false);
    writes.mockRestore();
    expect(supa.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(text()).toBe("anon");
    expect(lost()).toBe("ok");
  });

  it("a session that ends without the user (revoked / expired refresh) shows as lost — also after a reload", async () => {
    sessionResult = { user: { id: "u1" } };
    pruneSpy.mockClear();
    const first = render(<AuthProvider><LostProbe /></AuthProvider>);
    await waitFor(() => expect(text()).toBe("u1"));
    act(() => { authCallback("SIGNED_OUT", null); });
    // The account stays on screen and nothing is pruned (audit ACC-01): the
    // host is not thrown out of the screen they were working on.
    expect(text()).toBe("u1");
    expect(lost()).toBe("lost");
    expect(pruneSpy).not.toHaveBeenCalled();
    first.unmount();
    sessionResult = null;
    render(<AuthProvider><LostProbe /></AuthProvider>);
    // After a reload too: the account is still the one on screen.
    await waitFor(() => expect(text()).toBe("u1"));
    expect(lost()).toBe("lost");
    // Signing back in clears it.
    act(() => { authCallback("SIGNED_IN", { user: { id: "u1" } }); });
    expect(lost()).toBe("ok");
    expect(localStorage.getItem("unica_session_lost")).toBeNull();
  });

  it("leaving the admin panel (it calls supabase signOut directly) is a chosen sign-out, not a lost session", async () => {
    sessionResult = { user: { id: "u1" } };
    pruneSpy.mockClear();
    localStorage.removeItem("unica_signout_at");
    window.history.pushState({}, "", "/admin/users");
    try {
      render(<AuthProvider><LostProbe /></AuthProvider>);
      await waitFor(() => expect(text()).toBe("u1"));
      act(() => { authCallback("SIGNED_OUT", null); });
      expect(text()).toBe("anon");
      expect(lost()).toBe("ok");
      expect(pruneSpy).toHaveBeenCalled();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("signing out while the session is lost leaves the account on this device for real", async () => {
    sessionResult = { user: { id: "u1" } };
    pruneSpy.mockClear();
    render(<AuthProvider><LostProbe /></AuthProvider>);
    await waitFor(() => expect(text()).toBe("u1"));
    act(() => { authCallback("SIGNED_OUT", null); });
    expect(lost()).toBe("lost");
    await act(async () => { screen.getByText("out").click(); });
    expect(text()).toBe("anon");
    expect(lost()).toBe("ok");
    expect(pruneSpy.mock.calls.map(c => c[0])).toEqual([expect.stringContaining("u_u1")]);
  });

  it("a reload while lost keeps the account on screen, and the cloud stays paused even with the banner hidden", async () => {
    sessionResult = { user: { id: "u1", email: "a@x.co" } };
    function PausedProbe() {
      const { user, sessionLost, cloudPaused, dismissSessionLost } = useAuth();
      return (<>
        <div data-testid="probe">{user ? user.id : "anon"}</div>
        <div data-testid="lost">{sessionLost ? "lost" : "ok"}</div>
        <div data-testid="paused">{cloudPaused ? "paused" : "live"}</div>
        <button onClick={dismissSessionLost}>hide</button>
      </>);
    }
    const first = render(<AuthProvider><PausedProbe /></AuthProvider>);
    await waitFor(() => expect(text()).toBe("u1"));
    act(() => { authCallback("SIGNED_OUT", null); });
    first.unmount();
    sessionResult = null;                     // reload: no session any more
    render(<AuthProvider><PausedProbe /></AuthProvider>);
    await waitFor(() => expect(text()).toBe("u1"));
    // supabase-js then reports INITIAL_SESSION with no session — not a sign-out.
    act(() => { authCallback("INITIAL_SESSION", null); });
    expect(text()).toBe("u1");
    expect(screen.getByTestId("paused").textContent).toBe("paused");
    act(() => { screen.getByText("hide").click(); });
    expect(lost()).toBe("ok");
    expect(screen.getByTestId("paused").textContent).toBe("paused");
  });
});


describe("useAuth — the evening summary leaves with the account (166 review)", () => {
  function Grab({ into }) { into.api = useAuth(); return null; }
  beforeEach(() => {
    localStorage.clear(); pushOrder.length = 0;
    forgetSpy.mockClear(); releaseSpy.mockClear(); supa.auth.signOut.mockClear();
  });

  it("a chosen sign-out: the server forgets the device BEFORE the session ends, then the browser lets go", async () => {
    sessionResult = { user: { id: "u1" } };
    supa.auth.signOut.mockImplementationOnce(async () => {
      pushOrder.push("signOut"); authCallback("SIGNED_OUT", null); return { error: null };
    });
    const box = {};
    render(<AuthProvider><Grab into={box} /></AuthProvider>);
    await waitFor(() => expect(box.api.user?.id).toBe("u1"));
    // A lost session left over from an earlier test lives in module scope;
    // a sign-in clears it, as it does in the app.
    act(() => { authCallback("SIGNED_IN", { user: { id: "u1" } }); });
    pushOrder.length = 0;
    await act(async () => { await box.api.signOut(); });
    expect(pushOrder).toEqual(["forget", "signOut", "release"]);
  });

  it("a sign-out in another tab and another account signing in over this one both let the browser's subscription go", async () => {
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    await act(async () => { authCallback("SIGNED_IN", { user: { id: "u2" } }); });
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    await act(async () => { signedOutElsewhere(); });
    expect(releaseSpy).toHaveBeenCalledTimes(2);
    expect(forgetSpy).not.toHaveBeenCalled();     // no session of theirs here to ask the server with
  });

  it("a session that ended on its own keeps the subscription (the same person's phone)", async () => {
    sessionResult = { user: { id: "u1" } };
    show();
    await waitFor(() => expect(text()).toBe("u1"));
    act(() => { authCallback("SIGNED_OUT", null); });
    expect(releaseSpy).not.toHaveBeenCalled();
  });
});
