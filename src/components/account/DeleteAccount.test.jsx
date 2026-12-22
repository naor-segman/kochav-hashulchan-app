// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

/* 195.7b — the customer deletes their own account: the word typed, the
 * server's function, then THIS device forgets the account and signs out. */
const signOut = vi.fn(async () => {});
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => ({ user: { id: "u1", email: "dana@walla.co.il" }, signOut }) }));
const DeleteAccount = (await import("./DeleteAccount.jsx")).default;

const KEY = "kochav_hashulchan_v1::u_u1";
const httpErr = (status, body) => ({ name: "FunctionsHttpError", context: new Response(JSON.stringify(body ?? {}), { status }) });
function show(invoke) {
  const client = { functions: { invoke: vi.fn(invoke) } };
  const toast = vi.fn();
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route path="/account" element={<DeleteAccount client={client} showToast={toast} />} />
        <Route path="/" element={<p data-testid="home">בית</p>} />
      </Routes>
    </MemoryRouter>);
  return { client, toast };
}
async function confirmWith(word) {
  fireEvent.click(screen.getByRole("button", { name: "מחיקת החשבון" }));
  const dlg = await screen.findByRole("alertdialog");
  expect(dlg.textContent).toContain("dana@walla.co.il");
  fireEvent.change(dlg.querySelector("input"), { target: { value: word } });
  return dlg;
}

beforeEach(() => { localStorage.clear(); signOut.mockClear(); localStorage.setItem(KEY, JSON.stringify({ events: [{ id: "e1" }] })); });

describe("DeleteAccount (195.7b)", () => {
  it("the button stays off until the word is typed exactly", async () => {
    show(async () => ({ data: { ok: true }, error: null }));
    const dlg = await confirmWith("מחיק");
    const btn = [...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("לצמיתות"));
    expect(btn.disabled).toBe(true);
    fireEvent.change(dlg.querySelector("input"), { target: { value: "מחיקה" } });
    expect(btn.disabled).toBe(false);
  });
  it("deleted on the server → this device forgets the account, signs out, lands home", async () => {
    const { client, toast } = show(async () => ({ data: { ok: true, files_removed: 0 }, error: null }));
    const dlg = await confirmWith("מחיקה");
    fireEvent.click([...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("לצמיתות")));
    await screen.findByTestId("home");
    expect(client.functions.invoke).toHaveBeenCalledWith("account-delete", { body: { confirm: "מחיקה" } });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(signOut).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("החשבון נמחק"));
  });
  it("the server refuses (a paid purchase) → its own words, nothing on the device touched", async () => {
    show(async () => ({ data: null, error: httpErr(422, { code: "invalid", message: "יש בחשבון רכישה פעילה — כתבו לנו ונמחק את החשבון יחד איתכם" }) }));
    const dlg = await confirmWith("מחיקה");
    fireEvent.click([...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("לצמיתות")));
    const alert = await screen.findByTestId("delete-account-error");
    expect(alert.textContent).toContain("רכישה פעילה");
    expect(alert.querySelector("a").getAttribute("href")).toMatch(/^mailto:/);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });
  it("not deployed (404) → the mail route, account kept", async () => {
    show(async () => ({ data: null, error: httpErr(404) }));
    const dlg = await confirmWith("מחיקה");
    fireEvent.click([...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("לצמיתות")));
    await waitFor(() => expect(screen.getByTestId("delete-account-error").textContent).toContain("כתבו לנו"));
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });
  // 195 review #10: the function before its migration answers 503 not_migrated
  // — "check the connection and try again" was wrong advice.
  it("deployed before its migration (503 not_migrated) → 'not available yet', the mail route", async () => {
    show(async () => ({ data: null, error: httpErr(503, { code: "not_migrated" }) }));
    const dlg = await confirmWith("מחיקה");
    fireEvent.click([...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("לצמיתות")));
    const alert = await screen.findByTestId("delete-account-error");
    expect(alert.textContent).toContain("עוד לא זמינה");
    expect(alert.textContent).not.toContain("בדקו את החיבור");
    expect(alert.querySelector("a").getAttribute("href")).toMatch(/^mailto:/);
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });
  it("cancelled → nothing sent", async () => {
    const { client } = show(async () => ({ data: { ok: true }, error: null }));
    const dlg = await confirmWith("מחיקה");
    fireEvent.click([...dlg.querySelectorAll("button")].find((b) => b.textContent === "ביטול"));
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });
});
