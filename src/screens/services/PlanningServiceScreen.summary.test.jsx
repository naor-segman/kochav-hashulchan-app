// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render } from "../../test/dom.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));

/* 166 review: the planning page said "אין התראות" while the account screen
 * offered a daily notification. What the page says follows what this build
 * offers — the summary exists only with the VAPID public key. */
const KEY = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const words = (t) => t.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;

async function renderWith(key) {
  vi.resetModules();
  vi.stubEnv("VITE_VAPID_PUBLIC_KEY", key);
  const { default: Page } = await import("./PlanningServiceScreen.jsx");
  return render(<MemoryRouter><Page /></MemoryRouter>).container.querySelector("main");
}
afterEach(() => { vi.unstubAllEnvs(); });

describe("planning page and the evening summary (166)", () => {
  it("a build that offers the summary says so, and no longer says 'no notifications'", async () => {
    const main = await renderWith(KEY);
    expect(main.textContent).toMatch(/סיכום אחד בערב לטלפון, רק כשיש משהו חדש/);
    expect(main.textContent).not.toMatch(/אין התראות/);
    expect(words(main.textContent)).toBeLessThanOrEqual(300);   // the 173 budget, with the longer note
  });

  it("a build without it keeps the sentence that is true there", async () => {
    const main = await renderWith("");
    expect(main.textContent).toMatch(/אין התראות/);
    expect(main.textContent).not.toMatch(/סיכום אחד בערב/);
  });
});
