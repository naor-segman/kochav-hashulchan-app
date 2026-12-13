// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";

/* AdminTable + useAdminList + useListParams (176, spec §6.1 / D6–D8 / §10.5):
 * every state a list can be in, keyset "load more" that appends, the search
 * that waits 300 ms and ignores one character, and filters that live in the
 * URL. The client is a fake PostgREST that pages a fixed set of rows the way
 * the admin_list_* functions do. */
vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { default: AdminTable } = await import("./AdminTable.jsx");
const { useAdminList } = await import("../lib/useAdminList.js");
const { useListParams } = await import("../lib/useListParams.js");

const ROWS = Array.from({ length: 120 }, (_, i) => ({ id: `id-${i}`, email: `user${i}@example.com`, n: i }));
let calls;
let mode;   // "ok" | "notMigrated" | "fail" | "failMore" | "capped" | "empty"
function makeClient() {
  return {
    rpc: vi.fn(async (_name, args) => {
      calls.push(args);
      if (mode === "notMigrated") return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
      if (mode === "fail") return { data: null, error: { code: "XX000", message: "boom" }, status: 500 };
      if (mode === "failMore" && args.p_cursor) return { data: null, error: { code: "XX000", message: "boom" }, status: 500 };
      let rows = mode === "empty" ? [] : ROWS;
      if (args.p_q) rows = rows.filter((r) => r.email.includes(args.p_q));
      if (args.p_filter === "even") rows = rows.filter((r) => r.n % 2 === 0);
      const start = args.p_cursor ? rows.findIndex((r) => r.id === args.p_cursor.id) + 1 : 0;
      const page = rows.slice(start, start + args.p_limit);
      const next = start + args.p_limit < rows.length ? { k: null, id: page[page.length - 1].id } : null;
      return { data: { rows: page, next_cursor: next, total: args.p_cursor ? null : mode === "capped" ? 10000 : rows.length, total_capped: mode === "capped" }, error: null, status: 200 };
    }),
  };
}

let loc;
function Probe() { loc = useLocation(); return null; }
function Screen({ client }) {
  const [params, set, filtered] = useListParams({ q: "", f: "all", sort: "created" });
  const list = useAdminList("admin_list_users", { p_q: params.q || null, p_filter: params.f }, { client });
  return (
    <AdminTable list={list} params={params} setParams={set} filtered={filtered}
      onClearFilters={() => set({ q: "", f: "all" })}
      search={{ label: "חיפוש לקוחות", placeholder: "אימייל" }}
      chips={{ param: "f", options: [{ value: "all", label: "הכל" }, { value: "even", label: "זוגיים" }] }}
      sorts={[{ value: "created", label: "נרשמו לאחרונה" }]}
      columns={[{ key: "email", label: "אימייל", ltr: true }, { key: "n", label: "מספר", num: true }]}
      renderCard={(r) => <span>{r.email}</span>}
      rowLink={(r) => `/admin/customers/${r.id}`}
      emptyText="עוד אין לקוחות." filteredEmptyText="אין לקוחות שמתאימים." />
  );
}
const client = { current: null };
const open = (entry = "/admin/customers") => render(
  <MemoryRouter initialEntries={[entry]}>
    <Probe />
    <Routes><Route path="/admin/customers" element={<Screen client={client.current} />} /></Routes>
  </MemoryRouter>);
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

beforeEach(() => { calls = []; mode = "ok"; client.current = makeClient(); });
afterEach(() => { vi.useRealTimers(); });

describe("AdminTable — states", () => {
  it("loading, then the first 50 rows and 'מציגים 50 מתוך 120'", async () => {
    open();
    expect(screen.getByRole("status").textContent).toMatch(/טוענים/);
    expect(await screen.findByText("user0@example.com")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(51);
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 50 מתוך 120");
    expect(calls[0]).toMatchObject({ p_cursor: null, p_limit: 50, p_filter: "all" });
  });

  it("'הצגת עוד 50' sends the server's cursor and APPENDS; the last page says 'הצגת עוד 20' then stops", async () => {
    open();
    await screen.findByText("user0@example.com");
    fireEvent.click(screen.getByRole("button", { name: "הצגת עוד 50" }));
    expect(await screen.findByText("user99@example.com")).toBeTruthy();
    expect(screen.getByText("user0@example.com")).toBeTruthy();
    expect(calls[1].p_cursor).toEqual({ k: null, id: "id-49" });
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 100 מתוך 120");
    fireEvent.click(screen.getByRole("button", { name: "הצגת עוד 20" }));
    expect(await screen.findByText("user119@example.com")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /הצגת עוד/ })).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(121);
  });

  it("a capped total says 'יותר מ־10,000', never the capped number", async () => {
    mode = "capped";
    open();
    await screen.findByText("user0@example.com");
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 50 מתוך יותר מ־10,000");
  });

  it("empty with no filter: the empty sentence, no 'clear' button", async () => {
    mode = "empty";
    open();
    expect(await screen.findByText("עוד אין לקוחות.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ניקוי/ })).toBeNull();
  });

  it("filtered-empty: its own sentence and a 'clear' that empties the URL", async () => {
    open("/admin/customers?q=nobody");
    expect(await screen.findByText("אין לקוחות שמתאימים.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ניקוי החיפוש והסינון" }));
    await flush();
    expect(loc.search).toBe("");
    expect(await screen.findByText("user0@example.com")).toBeTruthy();
  });

  it("not migrated: the calm box, not an error", async () => {
    mode = "notMigrated";
    open();
    expect(await screen.findByText(/יעבוד אחרי עדכון השרת/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("error: the message and 'נסו שוב', which loads again", async () => {
    mode = "fail";
    open();
    expect((await screen.findByRole("alert")).textContent).toMatch(/משהו השתבש/);
    mode = "ok";
    fireEvent.click(screen.getByRole("button", { name: "נסו שוב" }));
    expect(await screen.findByText("user0@example.com")).toBeTruthy();
  });

  it("partial: 'load more' fails, the rows already shown stay, with a retry", async () => {
    mode = "failMore";
    open();
    await screen.findByText("user0@example.com");
    fireEvent.click(screen.getByRole("button", { name: "הצגת עוד 50" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/לא הצלחנו לטעון עוד/);
    expect(screen.getAllByRole("row")).toHaveLength(51);
    mode = "ok";
    fireEvent.click(screen.getByRole("button", { name: "נסו שוב" }));
    expect(await screen.findByText("user99@example.com")).toBeTruthy();
  });
});

describe("AdminTable — search and filters live in the URL and on the server", () => {
  it("waits 300 ms, ignores one character, then sends the query and writes ?q=", async () => {
    vi.useFakeTimers();
    open();
    await flush();
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "u" } });
    expect(screen.getByText(/לפחות 2 תווים/)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(400); });
    await flush();
    expect(calls).toHaveLength(1);
    fireEvent.change(box, { target: { value: "user11" } });
    await act(async () => { vi.advanceTimersByTime(299); });
    await flush();
    expect(calls).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(1); });
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ p_q: "user11", p_cursor: null });
    expect(new URLSearchParams(loc.search).get("q")).toBe("user11");
  });

  it("a chip writes ?f= and the server gets p_filter; the default leaves the URL", async () => {
    open();
    await screen.findByText("user1@example.com");
    fireEvent.click(screen.getByRole("button", { name: "זוגיים" }));
    await flush();
    expect(loc.search).toBe("?f=even");
    expect(calls.at(-1)).toMatchObject({ p_filter: "even" });
    expect(screen.getByRole("button", { name: "זוגיים" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "הכל" }));
    await flush();
    expect(loc.search).toBe("");
  });

  it("a URL that arrives with ?f=even&q=user2 is what the first request asks for", async () => {
    open("/admin/customers?f=even&q=user2");
    await flush();
    expect(calls[0]).toMatchObject({ p_filter: "even", p_q: "user2" });
    expect(screen.getByRole("searchbox").value).toBe("user2");
  });

  it("the first cell links to the row's screen", async () => {
    open();
    const cell = await screen.findByText("user3@example.com");
    expect(cell.closest("a").getAttribute("href")).toBe("/admin/customers/id-3");
  });
});
