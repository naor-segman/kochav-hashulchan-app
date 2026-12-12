import { lazy } from "react";

/**
 * `React.lazy`, plus `.ready()`: load the module ahead of the first render, so
 * that render does not suspend at all (192 r3, the P-11 regression).
 *
 * Why it matters. A lazy component's first render always suspends — even when
 * its chunk is already in the browser, `import()` answers in a later tick —
 * so a <Suspense> fallback is committed, and React 19 then holds the content
 * back until 300 ms after that fallback (FALLBACK_THROTTLE_MS; it stops a
 * page from flickering when data trickles in). Measured on the guest RSVP
 * page, iPhone 13 at 4x CPU, with its chunks preloaded by index.html: every
 * script was in by 1386 ms, the fallback went up at 1456, and the page's h1
 * came at 1847 — a third of a second spent waiting on nothing.
 *
 * Once `.ready()` has resolved, the component hands React a thenable that
 * answers synchronously, which React reads as already loaded: no suspend, no
 * fallback, no throttle. Without `.ready()` it is exactly `React.lazy`.
 */
export function lazyReady(load) {
  let mod = null;
  let pending = null;
  const ready = () => {
    if (mod) return Promise.resolve(mod);
    if (!pending) {
      pending = load().then(
        (m) => { mod = m; return m; },
        (err) => { pending = null; throw err; },
      );
    }
    return pending;
  };
  const Component = lazy(() => (mod ? { then: (resolve) => resolve(mod) } : ready()));
  Component.ready = ready;
  return Component;
}
