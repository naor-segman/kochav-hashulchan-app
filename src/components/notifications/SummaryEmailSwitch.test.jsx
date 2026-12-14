// @vitest-environment jsdom
// 166 — "גם במייל": the evening summary by email, the account's choice (owner
// 14.12). The real util (summaryEmail.js) against a stand-in Supabase client,
// so the RPC names and arguments are the ones read here.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

const db = { available: true, row: null, setError: null, readError: null };
const calls = [];
const supabase = {
  rpc: vi.fn(async (name, args) => {
    calls.push({ name, args });
    if (name === "summary_email_available") return { data: db.available, error: null };
    if (name === "set_summary_email") {
      if (db.setError) return { data: null, error: db.setError };
      db.row = { summary_email: args.p_on };
      return { data: args.p_on, error: null };
    }
    return { data: null, error: { message: "unknown rpc" } };
  }),
  from: vi.fn(() => ({ select: () => ({ maybeSingle: async () => ({ data: db.row, error: db.readError }) }) })),
};
vi.mock("../../lib/supabase.js", () => ({ supabase, isSupabaseConfigured: true }));

const push = { support: "ok" };
vi.mock("../../utils/pushSubscription.js", () => ({
  pushSupport: () => push.support,
  subscribeDailySummary: vi.fn(),
  unsubscribeDailySummary: vi.fn(),
  resyncSubscription: async () => "off",
}));
const { default: DailyPushSettings } = await import("./DailyPushSettings.jsx");

beforeEach(() => {
  Object.assign(db, { available: true, row: null, setError: null, readError: null });
  push.support = "ok";
  calls.length = 0;
  supabase.rpc.mockClear();
});

describe("גם במייל", () => {
  it("hidden when the server cannot send email; the push part is unchanged", async () => {
    db.available = false;
    render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    await screen.findByRole("button", { name: "שלחו לי סיכום יומי" });
    await waitFor(() => expect(calls.some((c) => c.name === "summary_email_available")).toBe(true));
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("heading")).toHaveTextContent("סיכום יומי לטלפון");
    expect(screen.queryByText("h@example.com")).toBeNull();
  });

  it("no push in this build and no email: nothing at all", async () => {
    push.support = "unconfigured";
    db.available = false;
    const { container } = render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    await waitFor(() => expect(calls.some((c) => c.name === "summary_email_available")).toBe(true));
    expect(container).toBeEmptyDOMElement();
  });

  it("off → on → off through set_summary_email, showing the address it goes to", async () => {
    render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    const sw = await screen.findByRole("switch", { name: "גם במייל" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("h@example.com")).toHaveAttribute("dir", "ltr");
    expect(screen.getByText(/הסיכום יגיע אל/)).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
    expect(calls.filter((c) => c.name === "set_summary_email")).toEqual([{ name: "set_summary_email", args: { p_on: true } }]);
    expect(screen.getByText(/הסיכום מגיע אל/)).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "false"));
    expect(calls.filter((c) => c.name === "set_summary_email").map((c) => c.args)).toEqual([{ p_on: true }, { p_on: false }]);
  });

  it("reads the stored choice: on", async () => {
    db.row = { summary_email: true };
    render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    expect(await screen.findByRole("switch", { name: "גם במייל" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("heading")).toHaveTextContent("סיכום יומי לטלפון ולמייל");
  });

  it("a failed save: an alert, and the switch stays as the server has it", async () => {
    db.setError = { message: "boom" };
    render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    const sw = await screen.findByRole("switch");
    fireEvent.click(sw);
    expect(await screen.findByRole("alert")).toHaveTextContent("לא הצלחנו לשמור את הבחירה");
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it.each([["ios-install"], ["unsupported"], ["denied"], ["unconfigured"]])(
    "push cannot be turned on here (%s): email is still offered on its own", async (state) => {
      push.support = state;
      render(<DailyPushSettings userId="u-a" email="h@example.com" />);
      const sw = await screen.findByRole("switch");
      expect(sw).toHaveAccessibleName(state === "unconfigured" ? "שלחו לי את הסיכום במייל" : "גם במייל");
      if (state === "unconfigured") expect(screen.getByRole("heading")).toHaveTextContent("סיכום יומי במייל");
      fireEvent.click(sw);
      await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
      expect(calls.some((c) => c.name === "set_summary_email" && c.args.p_on === true)).toBe(true);
    });

  it("a failed read of the preference reads as not offered", async () => {
    db.readError = { message: "denied" };
    render(<DailyPushSettings userId="u-a" email="h@example.com" />);
    await screen.findByRole("button", { name: "שלחו לי סיכום יומי" });
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith("summary_prefs"));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("every class resolves (bug class 9)", async () => {
    const { container } = render(<DailyPushSettings userId="u-a" email="h@example.com" sectionClassName="s" labelClassName="l" />);
    await screen.findByRole("switch");
    expect(container.innerHTML).not.toMatch(/class="[^"]*undefined/);
  });
});
