import { useEffect, useState } from "react";

/** The current time, re-read every `ms` — for "עודכן לפני X" that keeps up. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * True while the viewport is at least `px` wide. jsdom (and any browser
 * without matchMedia) answers true: the tests read the table layout.
 */
export function useMinWidth(px) {
  const query = `(min-width: ${px}px)`;
  const get = () => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? true : window.matchMedia(query).matches);
  const [wide, setWide] = useState(get);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, [query]);
  return wide;
}
