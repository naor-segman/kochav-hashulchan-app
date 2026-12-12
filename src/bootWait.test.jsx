// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRoot } from "react-dom/client";
import { act } from "react";

/* 192 r3. main.jsx holds the first render until the first screen is loaded,
 * so React commits the page and not a Suspense fallback it would keep up for
 * 300 ms. The first version held a blank page meanwhile: on a slow line the
 * first paint came a second later than before the split. index.html now paints
 * the wait inside #root with the HTML, and the first commit replaces it. */

const html = readFileSync("index.html", "utf8");

describe("the wait painted with the page", () => {
  it("#root holds the wait in the HTML itself — never an empty root", () => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const wait = doc.querySelector("#root > [role='status'][data-boot]");
    expect(wait, "no wait inside #root in index.html").not.toBeNull();
    expect(wait.getAttribute("aria-busy")).toBe("true");
    expect(wait.textContent).toContain("טוען…");
    // Styled from the page itself, with the app's tokens — not a bare line of text.
    expect(html).toMatch(/\.boot-wait\s*\{[^}]*color:\s*var\(--muted\)/);
    // The regular weight: its Hebrew and Latin files are the ones preloaded,
    // so the wait does not fetch two more fonts ahead of the app's chunks.
    expect(html).toMatch(/\.boot-wait-label\s*\{[^}]*font-weight:\s*var\(--font-weight-regular\)/);
    expect(html).toMatch(/rel="preload" href="\/fonts\/os-hebrew-400\.woff2"/);
    expect(html).toMatch(/rel="preload" href="\/fonts\/os-latin-400\.woff2"/);
  });

  it("the first commit replaces it: the page, and nothing of the wait", () => {
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const el = document.getElementById("root");
    expect(el.querySelector("[data-boot]")).not.toBeNull();
    const root = createRoot(el);
    act(() => root.render(<h1>הדף</h1>));
    expect(el.innerHTML).toBe("<h1>הדף</h1>");
    act(() => root.unmount());
  });

  it("main.jsx does not cut the wait short: the cap is for a load that never settles", () => {
    const main = readFileSync("src/main.jsx", "utf8");
    const cap = Number(main.match(/FIRST_RENDER_WAIT_MS\s*=\s*(\d+)/)?.[1]);
    expect(cap).toBeGreaterThanOrEqual(5000);
  });
});
