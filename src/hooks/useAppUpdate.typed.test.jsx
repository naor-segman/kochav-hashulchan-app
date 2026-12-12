// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* 192 CD-05 / PWA-03 — a deploy reloaded the app over a half-typed guest, a
 * new task, a table's rename. Only the setup screen registered its unsaved
 * work; for every other form, a hidden tab or a tap outside the field counted
 * as safe, and the text was gone. */
let needReload = null;
vi.mock("virtual:pwa-register/react", async () => {
  const { useState } = await import("react");
  return {
    useRegisterSW: (opts) => {
      const [, force] = useState(0);
      needReload = () => { opts.onNeedReload(); force(n => n + 1); };
      return { needRefresh: [false, () => {}], updateServiceWorker: () => {} };
    },
  };
});
const mod = await import("./useAppUpdate.js");
const { useAppUpdate, isSafeToReload } = mod;
const forgetTyping = mod.forgetTyping || (() => {});

const hidden = { visibilityState: "hidden", activeElement: null };
const reload = vi.fn();

function field(html = '<input aria-label="שם ושם משפחה">', inForm = true) {
  const wrap = document.createElement(inForm ? "form" : "div");
  wrap.innerHTML = html;
  document.body.appendChild(wrap);
  return { wrap, el: wrap.firstElementChild };
}
const type = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

beforeEach(() => {
  document.body.innerHTML = "";
  forgetTyping();
  reload.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { pathname: "/events/e1/guests", reload } });
});

describe("typed and not sent holds the update reload", () => {
  it("a half-typed guest name holds it — on a hidden tab, with nothing focused", () => {
    renderHook(() => useAppUpdate());
    const { el } = field();
    type(el, "שרה חצי־מוקלדת");
    el.blur();
    expect(isSafeToReload(hidden)).toBe(false);
  });

  it("so does a table's rename in its sheet (no form around it)", () => {
    renderHook(() => useAppUpdate());
    const { el } = field('<input id="sheet-name">', false);
    type(el, "שולחן המשפ");
    expect(isSafeToReload(hidden)).toBe(false);
  });

  it("and a textarea (a task's text)", () => {
    renderHook(() => useAppUpdate());
    const { el } = field("<textarea></textarea>");
    type(el, "להזמין צלם ולבדוק מחיר");
    expect(isSafeToReload(hidden)).toBe(false);
  });

  it("sent: the form was submitted — safe again", () => {
    renderHook(() => useAppUpdate());
    const { wrap, el } = field();
    type(el, "שרה");
    wrap.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(isSafeToReload(hidden)).toBe(true);
  });

  it("emptied (the add form reset itself) or gone (the sheet closed) — safe again", () => {
    renderHook(() => useAppUpdate());
    const a = field(); type(a.el, "שרה"); a.el.value = "";
    expect(isSafeToReload(hidden)).toBe(true);
    const b = field('<input id="sheet-name">', false); type(b.el, "שולחן"); b.wrap.remove();
    expect(isSafeToReload(hidden)).toBe(true);
  });

  it("a search box is not work: a filter left in it does not hold updates back", () => {
    renderHook(() => useAppUpdate());
    const { el } = field('<input aria-label="חיפוש אורח לפי שם">', false);
    type(el, "דנה");
    expect(isSafeToReload(hidden)).toBe(true);
  });

  it("end to end: an update waits while the text is there, and lands once it is sent", async () => {
    vi.useFakeTimers();
    try {
      renderHook(() => useAppUpdate());
      const { wrap, el } = field();
      type(el, "שרה חצי־מוקלדת");
      el.blur();
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      act(() => needReload());
      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(reload, "reloaded over the typed guest").not.toHaveBeenCalled();
      wrap.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await act(async () => { await vi.advanceTimersByTimeAsync(3_500); });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      delete document.visibilityState;
    }
  });
});
