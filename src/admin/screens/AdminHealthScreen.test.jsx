// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, answerAdminFunction, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* מצב המערכת (176, spec night2 §2.3) on the stateful fixtures. */
let state;
let fnMode = "ok";
let notMigrated = false;
const fnCalls = [];
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      const a = answerRpc(name, args, state, { notMigrated });
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
    functions: {
      invoke: async (name, { body }) => {
        fnCalls.push(body);
        const a = answerAdminFunction(body, state, { mode: fnMode });
        if (a.status === 200) return { data: a.body, error: null };
        return { data: null, error: { name: "FunctionsHttpError", context: { status: a.status, clone: () => ({ json: async () => a.body }) } } };
      },
    },
  },
}));
const { default: AdminHealthScreen } = await import("./AdminHealthScreen.jsx");

const open = () => render(<MemoryRouter><AdminHealthScreen /></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); fnMode = "ok"; notMigrated = false; fnCalls.length = 0; });

describe("מצב המערכת — the nightly purge", () => {
  it("ok: 'רץ הלילה ב־… והצליח — נמחקו 12 קבצים', the time LTR, and the last answers", async () => {
    open();
    const v = await screen.findByTestId("purge-verdict");
    expect(v.dataset.verdict).toBe("ok");
    expect(v.textContent).toMatch(/^רץ הלילה ב־\d\d:\d\d והצליח — נמחקו 12 קבצים$/);
    expect(v.querySelector("bdi[dir=ltr]")).not.toBeNull();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1].textContent).toMatch(/הצליח$/);
  });
  it("failed: the copy, the logs link, a 'נכשל (500)' row", async () => {
    state = makeAdminState({ health: "failed" });
    open();
    const v = await screen.findByTestId("purge-verdict");
    expect(v.dataset.verdict).toBe("failed");
    expect(v.textContent).toMatch(/^נכשל ב־.* — התמונות לא נמחקות בזמן\. כדאי לבדוק$/);
    expect(screen.getByRole("link", { name: /יומן הפונקציה/ }).getAttribute("href")).toMatch(/functions\/purge-event-photos\/logs$/);
    expect(screen.getByText((_, el) => el?.tagName === "TD" && el.textContent === "נכשל (500)")).toBeTruthy();
  });
  it("stale and unknown — and unknown never reads as success", async () => {
    state = makeAdminState({ health: "stale" });
    const { unmount } = open();
    expect((await screen.findByTestId("purge-verdict")).textContent).toBe("לא רץ יותר מיממה");
    unmount();
    state = makeAdminState({ health: "unknown" });
    open();
    const v = await screen.findByTestId("purge-verdict");
    expect(v.textContent).toBe("אין עדיין מידע אמין — יופיע אחרי הריצה הבאה");
    expect(document.body.textContent).not.toMatch(/הצליח/);
  });
});

describe("מצב המערכת — storage and the orphan cleanup", () => {
  it("buckets in Hebrew with MB; orphans with a tier-1 'ניקוי' through the function", async () => {
    open();
    await screen.findByTestId("purge-verdict");
    expect(screen.getByText(/תמונות אתר האירוע: 214 קבצים/)).toBeTruthy();
    expect(screen.getByTestId("orphans").textContent).toMatch(/^7 קבצים \(0\.4 MB\) בתיקיות שלא שייכות לאף אירוע$/);
    fireEvent.click(screen.getByRole("button", { name: "ניקוי הקבצים האלה" }));
    expect(screen.getByText("יימחקו 7 קבצים שאינם שייכים לאף אירוע. לא ניתן לבטל.")).toBeTruthy();
    expect(fnCalls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "ניקוי" }));
    await waitFor(() => expect(screen.getByText("נמחקו 7 קבצים.")).toBeTruthy());
    expect(fnCalls).toEqual([{ action: "cleanup_orphans" }]);
    await waitFor(() => expect(screen.getByTestId("orphans").textContent).toBe("אין קבצים בתיקיות שלא שייכות לאף אירוע."));
    expect(screen.queryByRole("button", { name: "ניקוי הקבצים האלה" })).toBeNull();
  });
  it("the button is hidden at 0", async () => {
    state.orphans = { folders: 0, objects: 0, bytes: 0 };
    open();
    await screen.findByTestId("orphans");
    expect(screen.queryByRole("button", { name: "ניקוי הקבצים האלה" })).toBeNull();
  });
  it("the function not deployed: the §0.2 sentence", async () => {
    fnMode = "notDeployed";
    open();
    fireEvent.click(await screen.findByRole("button", { name: "ניקוי הקבצים האלה" }));
    fireEvent.click(screen.getByRole("button", { name: "ניקוי" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("תעבוד אחרי הפעלת הפונקציה בשרת");
  });
});

describe("מצב המערכת — the rest", () => {
  it("database, accounts, the notice and the quick links (Hebrew first, new tab, noopener)", async () => {
    state = makeAdminState({ notice: { active: true, message: "x", ends_at: "2030-01-02T07:00:00Z", version: 1 } });
    open();
    await screen.findByTestId("purge-verdict");
    expect(screen.getByText("12.8 MB")).toBeTruthy();
    expect(screen.getByTestId("unconfirmed").textContent).toBe("חשבון אחד לא אישר את המייל יותר מ־48 שעות");
    expect(screen.getByTestId("health-notice").textContent).toBe("מוצגת עכשיו (עד 02.01.2030 09:00)");
    const links = within(screen.getByRole("heading", { name: /קישורים מהירים/ }).closest("section")).getAllByRole("link");
    expect(links.length).toBeGreaterThanOrEqual(8);
    for (const a of links) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
      expect(a.textContent).toMatch(/^[\u0590-\u05FF]/);
    }
    const hrefs = links.map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://supabase.com/dashboard/project/dtvumvfeeldhwrsnebsh/auth/users");
    expect(hrefs).toContain("https://app.netlify.com/projects/kochav-hashulchan-app/deploys");
    expect(hrefs).toContain("https://app.netlify.com/projects/unica-plan-admin/deploys");
    expect(hrefs).toContain("https://plan.unica-events.co.il/privacy");
  });
  it("not migrated: the calm box, and the quick links are still there", async () => {
    notMigrated = true;
    open();
    expect((await screen.findAllByText(/מחכה/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /קישורים מהירים/ })).toBeTruthy();
  });
});
