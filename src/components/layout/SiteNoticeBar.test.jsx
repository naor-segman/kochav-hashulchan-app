// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import SiteNoticeBar from "./SiteNoticeBar.jsx";
import { NOTICE_DISMISS_KEY, NOTICE_SUPPORT_MAILTO } from "../../utils/siteNotice.js";

/* The owner's notice bar (176, spec night2 §6.3) and where it is mounted. */

const hook = vi.hoisted(() => ({ value: null, calls: 0 }));
vi.mock("../../hooks/useSiteNotice.js", () => ({ useSiteNotice: () => { hook.calls += 1; return hook.value; } }));
const { default: SiteNoticeGate } = await import("./SiteNoticeGate.jsx");

const N = (over = {}) => ({ version: 5, kind: "info", message: "גרסה חדשה עלתה", link_url: null, link_label: null, ends_at: null, ...over });

describe("SiteNoticeBar", () => {
  it("renders nothing for null or a bad notice", () => {
    const { container } = render(<><SiteNoticeBar notice={null} /><SiteNoticeBar notice={{ kind: "x", message: "y", version: 1 }} /></>);
    expect(container.innerHTML).toBe("");
  });
  it("a status line, the message as text — never HTML — and no class=\"undefined\"", () => {
    const { container } = render(<SiteNoticeBar notice={N({ message: "<img src=x onerror=alert(1)> שלום" })} />);
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("<img src=x onerror=alert(1)> שלום");
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toMatch(/undefined/);
    expect(bar.querySelector("[dir=auto]")).not.toBeNull();
  });
  it("info and warning have a 'סגירה' button that reports the notice", () => {
    const onDismiss = vi.fn();
    render(<SiteNoticeBar notice={N({ kind: "warning" })} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "סגירת ההודעה" }));
    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ version: 5 }));
  });
  it("maintenance cannot be closed; it opens in full on a tap", () => {
    render(<SiteNoticeBar notice={N({ kind: "maintenance", message: "עבודות תחזוקה בין 02:00 ל־03:00" })} />);
    expect(screen.queryByRole("button", { name: "סגירת ההודעה" })).toBeNull();
    const line = screen.getByRole("button", { name: /עבודות תחזוקה/ });
    expect(line).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(line);
    expect(line).toHaveAttribute("aria-expanded", "true");
  });
  it("a link only when it passes the check; https opens a new tab, mailto does not", () => {
    const { container, rerender } = render(<SiteNoticeBar notice={N({ link_url: "https://evil.example/", link_label: "לחצו" })} />);
    expect(container.querySelector("a")).toBeNull();
    rerender(<SiteNoticeBar notice={N({ link_url: "https://plan.unica-events.co.il/pricing", link_label: "למחירים" })} />);
    const a = screen.getByRole("link", { name: "למחירים" });
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    rerender(<SiteNoticeBar notice={N({ link_url: NOTICE_SUPPORT_MAILTO })} />);
    expect(screen.getByRole("link", { name: "כתבו לנו" })).not.toHaveAttribute("target");
  });
  it("preview shows a draft whose window has closed (the admin's 'כך זה ייראה')", () => {
    const old = N({ ends_at: "2020-01-01T00:00:00Z" });
    const { container, rerender } = render(<SiteNoticeBar notice={old} />);
    expect(container.innerHTML).toBe("");
    rerender(<SiteNoticeBar notice={old} preview />);
    expect(screen.getByRole("status")).toHaveTextContent("גרסה חדשה עלתה");
  });
  it("its CSS uses tint grounds with --text, never --accent as a colour, square corners, logical sides", () => {
    const css = readFileSync("src/components/layout/SiteNoticeBar.module.css", "utf8");
    expect(css).toMatch(/\.info\s*\{[^}]*background:\s*var\(--accent-bg\)/);
    expect(css).toMatch(/\.maintenance\s*\{[^}]*background:\s*var\(--warn-bg\)/);
    expect(css).not.toMatch(/color:\s*var\(--accent\)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/(margin|padding)-(left|right)|\b(left|right):/);
    expect(css).not.toMatch(/position:\s*(sticky|fixed)/);
  });
});

describe("SiteNoticeGate — where it shows", () => {
  beforeEach(() => { hook.value = null; hook.calls = 0; localStorage.clear(); });
  const at = (path) => render(<MemoryRouter initialEntries={[path]}><SiteNoticeGate /></MemoryRouter>);

  it("on the landing page and a signed-in screen", () => {
    hook.value = N();
    at("/");
    expect(screen.getByRole("status")).toHaveTextContent("גרסה חדשה עלתה");
  });
  it("not on /admin — and the panel never even asks", () => {
    hook.value = N();
    const { container } = at("/admin/notice");
    expect(container.innerHTML).toBe("");
    expect(hook.calls).toBe(0);
    at("/admin");
    expect(hook.calls).toBe(0);
  });
  it("not on the event-day door or the host's previews of what guests see", () => {
    hook.value = N();
    for (const p of ["/events/e1/entrance", "/events/e1/checkin", "/events/e1/preview-site", "/events/e1/preview-announce/rsvp"]) {
      const { container, unmount } = at(p);
      expect(container.innerHTML, p).toBe("");
      unmount();
    }
    expect(hook.calls).toBe(0);
  });
  it("still on the event's working screens, including the site editor", () => {
    hook.value = N();
    for (const p of ["/events/e1", "/events/e1/site", "/events/e1/seating", "/events/e1/announce"]) {
      const { unmount } = at(p);
      expect(screen.getByRole("status"), p).toBeInTheDocument();
      unmount();
    }
  });
  it("a path that only starts with the letters is still a customer page", () => {
    hook.value = N();
    at("/administration-help");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
  it("closing remembers the version; an edited notice shows again", () => {
    hook.value = N();
    const first = at("/app");
    fireEvent.click(screen.getByRole("button", { name: "סגירת ההודעה" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(localStorage.getItem(NOTICE_DISMISS_KEY)).toBe("5");
    first.unmount();
    at("/app");
    expect(screen.queryByRole("status")).toBeNull();
    hook.value = N({ version: 6 });
    at("/app");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
  it("is mounted once in App.jsx above the route table, and nowhere in GuestApp", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app.match(/<SiteNoticeGate \/>/g)).toHaveLength(1);
    // Right above the TOP route table (the one holding "/"), not inside a screen.
    expect(app).toMatch(/<SiteNoticeGate \/>[^\n]*\n\s*<Routes>\s*\{\/\* Landing page/);
    // Lazy: the entry and the App chunk carry none of it (qa/noticeBundle.mjs measures).
    expect(app).toMatch(/const SiteNoticeGate = lazy\(\(\) => import\("\.\/components\/layout\/SiteNoticeGate\.jsx"\)\)/);
    const guest = readFileSync("src/GuestApp.jsx", "utf8");
    expect(guest).not.toMatch(/SiteNotice|site_notice/);
  });
});
