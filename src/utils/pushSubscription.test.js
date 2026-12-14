// 166 — what this device can do, and turning the summary on and off.
import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.fn();
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: { rpc: (...a) => rpc(...a) } }));
const P = await import("./pushSubscription.js");

const KEY = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15";

function fakeWin({ ua = ANDROID, push = true, permission = "default", standalone = false, touch = 0, existing = null, grant = "granted", subscribeThrows = false } = {}) {
  const sub = existing || {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: KEY, auth: "BTBZMqHH6r4Tts7J_aSIgg" } }; },
    unsubscribe: vi.fn(async () => true),
  };
  let current = existing;
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => { if (subscribeThrows) throw new Error("x"); current = sub; return sub; }),
  };
  const win = {
    navigator: { userAgent: ua, maxTouchPoints: touch, standalone: standalone || undefined,
      serviceWorker: push ? { ready: Promise.resolve({ pushManager }) } : undefined },
    matchMedia: () => ({ matches: standalone }),
    Notification: { permission, requestPermission: vi.fn(async () => grant) },
  };
  if (push) win.PushManager = function () {};
  return { win, sub, pushManager };
}

beforeEach(() => { rpc.mockReset().mockResolvedValue({ error: null }); });

describe("pushSupport", () => {
  it("no key in the build: unconfigured", () => {
    expect(P.pushSupport(fakeWin().win, "")).toBe("unconfigured");
  });
  it("Android Chrome: ok", () => {
    expect(P.pushSupport(fakeWin().win, KEY)).toBe("ok");
  });
  it("iPhone in a Safari tab: add to the home screen (PushManager is missing there)", () => {
    expect(P.pushSupport(fakeWin({ ua: IPHONE, push: false }).win, KEY)).toBe("ios-install");
  });
  it("an iPad that says it is a Mac is still an iPad", () => {
    expect(P.pushSupport(fakeWin({ ua: IPAD, push: false, touch: 5 }).win, KEY)).toBe("ios-install");
    expect(P.pushSupport(fakeWin({ ua: IPAD, push: false, touch: 0 }).win, KEY)).toBe("unsupported");   // a real Mac without push
  });
  it("iPhone from the home screen (iOS 16.4+): ok; older iOS there: unsupported", () => {
    expect(P.pushSupport(fakeWin({ ua: IPHONE, standalone: true }).win, KEY)).toBe("ok");
    expect(P.pushSupport(fakeWin({ ua: IPHONE, standalone: true, push: false }).win, KEY)).toBe("unsupported");
  });
  it("blocked: denied", () => {
    expect(P.pushSupport(fakeWin({ permission: "denied" }).win, KEY)).toBe("denied");
  });
});

describe("keyBytes", () => {
  it("base64url to the 65-byte point", () => {
    const b = P.keyBytes(KEY);
    expect(b).toBeInstanceOf(Uint8Array);
    expect(b.length).toBe(65);
    expect(b[0]).toBe(4);
  });
});

describe("subscribe / unsubscribe", () => {
  it("asks permission, subscribes with the key, saves the keys for the account", async () => {
    const { win, pushManager } = fakeWin();
    await P.subscribeDailySummary(win, KEY);
    expect(win.Notification.requestPermission).toHaveBeenCalled();
    const opts = pushManager.subscribe.mock.calls[0][0];
    expect(opts.userVisibleOnly).toBe(true);
    expect(Array.from(opts.applicationServerKey)).toEqual(Array.from(P.keyBytes(KEY)));
    expect(rpc).toHaveBeenCalledWith("save_push_subscription", {
      p_endpoint: "https://fcm.googleapis.com/fcm/send/abc", p_p256dh: KEY, p_auth: "BTBZMqHH6r4Tts7J_aSIgg", p_user_agent: ANDROID,
    });
  });

  it("permission refused: 'denied', nothing subscribed or saved", async () => {
    const { win, pushManager } = fakeWin({ grant: "denied" });
    await expect(P.subscribeDailySummary(win, KEY)).rejects.toThrow("denied");
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("the server refuses: the browser subscription is undone (never 'on' here and unknown there)", async () => {
    rpc.mockResolvedValue({ error: { message: "bad_endpoint" } });
    const { win, sub } = fakeWin();
    await expect(P.subscribeDailySummary(win, KEY)).rejects.toThrow("save_failed");
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it("the push service refuses: 'subscribe_failed'", async () => {
    const { win } = fakeWin({ subscribeThrows: true });
    await expect(P.subscribeDailySummary(win, KEY)).rejects.toThrow("subscribe_failed");
  });

  it("no service worker (dev): 'no_worker' after the wait", async () => {
    vi.useFakeTimers();
    try {
      const { win } = fakeWin();
      win.navigator.serviceWorker.ready = new Promise(() => {});
      const p = P.subscribeDailySummary(win, KEY);
      const assertion = expect(p).rejects.toThrow("no_worker");
      await vi.advanceTimersByTimeAsync(6000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  it("off: the server forgets the device, then the browser", async () => {
    const existing = { endpoint: "https://fcm.googleapis.com/x", unsubscribe: vi.fn(async () => true), toJSON() { return {}; } };
    const { win } = fakeWin({ existing });
    await P.unsubscribeDailySummary(win);
    expect(rpc).toHaveBeenCalledWith("delete_push_subscription", { p_endpoint: "https://fcm.googleapis.com/x" });
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it("off with the server unreachable: the browser still lets go", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    const existing = { endpoint: "https://fcm.googleapis.com/x", unsubscribe: vi.fn(async () => true), toJSON() { return {}; } };
    const { win } = fakeWin({ existing });
    await expect(P.unsubscribeDailySummary(win)).rejects.toThrow("offline");
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it("resync saves an existing subscription again, and does nothing without one or without permission", async () => {
    const existing = { endpoint: "https://e", unsubscribe: vi.fn(), toJSON() { return { endpoint: "https://e", keys: { p256dh: KEY, auth: "a".repeat(22) } }; } };
    expect(await P.resyncSubscription(fakeWin({ existing, permission: "granted" }).win, KEY)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("save_push_subscription", expect.objectContaining({ p_endpoint: "https://e" }));
    rpc.mockClear();
    expect(await P.resyncSubscription(fakeWin({ permission: "granted" }).win, KEY)).toBe(false);
    expect(await P.resyncSubscription(fakeWin({ existing, permission: "default" }).win, KEY)).toBe(false);
    expect(await P.resyncSubscription(fakeWin({ existing, permission: "granted" }).win, "")).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ error: { message: "x" } });
    expect(await P.resyncSubscription(fakeWin({ existing, permission: "granted" }).win, KEY)).toBe(false);
  });
});
