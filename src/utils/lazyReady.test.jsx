// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { Suspense } from "react";
import { render, act } from "../test/dom.js";
import { lazyReady } from "./lazyReady.js";

/* 192 r3 (the P-11 regression). A lazy screen's first render suspends even
 * when its chunk is already in the browser; React 19 then keeps the fallback
 * up for 300 ms after it was shown. `.ready()` loads the module before the
 * first render, and the render then commits the screen itself. */
const Screen = () => <h1>המסך</h1>;
const later = () => new Promise((r) => setTimeout(() => r({ default: Screen }), 5));

describe("lazyReady", () => {
  it("without ready(): exactly React.lazy — the fallback first, the screen after", async () => {
    const C = lazyReady(later);
    const { container } = render(<Suspense fallback={<p>טוען…</p>}><C /></Suspense>);
    expect(container.textContent).toBe("טוען…");
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(container.textContent).toBe("המסך");
  });

  it("after ready(): the first render is the screen, no fallback ever committed", async () => {
    const C = lazyReady(later);
    await C.ready();
    const seen = [];
    const { container } = render(<Suspense fallback={<Fallback seen={seen} />}><C /></Suspense>);
    expect(container.textContent).toBe("המסך");
    expect(seen).toEqual([]);
  });

  it("ready() loads once, and a failed load can be tried again", async () => {
    let calls = 0, fail = true;
    const C = lazyReady(() => { calls++; return fail ? Promise.reject(new Error("404")) : later(); });
    await expect(C.ready()).rejects.toThrow("404");
    fail = false;
    await C.ready();
    await C.ready();
    expect(calls).toBe(2);
  });
});

function Fallback({ seen }) { seen.push("fallback"); return <p>טוען…</p>; }
