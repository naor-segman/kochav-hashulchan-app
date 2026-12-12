// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor, cleanup, act } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";

/* The greeter's link (/entrance/:token), from the 192 phone audit. */

const server = { rows: null };
const answer = async () => ({
  cloudId: "c1", name: "החתונה", writesOpen: true,
  guests: server.rows, tables: [], seating: {},
});
const fetchData = vi.fn(answer);
const mark = vi.fn();
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchHostessData: (...a) => fetchData(...a),
  markArrivalByToken: (...a) => mark(...a),
}));
const { default: EntranceScreen } = await import("./EntranceScreen.jsx");
const mount = () => render(
  <AuthProvider><MemoryRouter initialEntries={["/entrance/tok12345678"]}><Routes>
    <Route path="/entrance/:token" element={<EntranceScreen mode="token" />} />
  </Routes></MemoryRouter></AuthProvider>);

beforeEach(() => {
  sessionStorage.clear();
  server.rows = [
    { id: "g1", name: "מאיה גבאי", count: 1 },
    { id: "g2", name: "אליה מלכה", count: 1 },
  ];
  fetchData.mockReset();
  fetchData.mockImplementation(answer);
  mark.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

const markBtn = (name) => screen.getByRole("button", { name: `הגיע/ה — ${name}` });
const search = (q) => fireEvent.change(screen.getByLabelText("חיפוש אורח"), { target: { value: q } });

describe("192 DP-10 — the greeter is not told to search by phone", () => {
  it("the empty-state hint offers names only", async () => {
    mount();
    expect(await screen.findByText("הקלידו שם")).toBeInTheDocument();
    expect(screen.getByText("שם של אורח או של מי שהגיע איתו")).toBeInTheDocument();
    expect(screen.queryByText(/מספר טלפון/)).toBeNull();
  });
});

describe("192 DP-11 — a mark made with no signal stays marked, and pending", () => {
  it("a network failure keeps the row marked, with a 'ממתין לשליחה' tag", async () => {
    mark.mockRejectedValue(new Error("Failed to fetch"));
    mount();
    await screen.findByText("הקלידו שם");
    fetchData.mockRejectedValue(new Error("Failed to fetch"));   // the hall's dead spot
    search("אליה");
    fireEvent.click(markBtn("אליה מלכה"));
    await screen.findByText(/לא נשמר: אליה מלכה/);
    await waitFor(() => expect(fetchData).toHaveBeenCalledTimes(2));
    expect(markBtn("אליה מלכה")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/ממתין לשליחה/)).toBeInTheDocument();
  });

  it("a mark the LINK refused (marking closed / link replaced) is put back", async () => {
    mark.mockRejectedValue(new Error("invalid token"));
    mount();
    await screen.findByText("הקלידו שם");
    search("אליה");
    fireEvent.click(markBtn("אליה מלכה"));
    await screen.findByText(/לא נשמר: אליה מלכה/);
    await waitFor(() => expect(markBtn("אליה מלכה")).toHaveAttribute("aria-pressed", "false"));
    expect(screen.queryByText(/ממתין לשליחה/)).toBeNull();
  });

  it("after a reload with no signal, a SAVED mark and a QUEUED mark both still show", async () => {
    mark.mockResolvedValueOnce(undefined).mockRejectedValue(new Error("Failed to fetch"));
    mount();
    await screen.findByText("הקלידו שם");
    search("מאיה");
    fireEvent.click(markBtn("מאיה גבאי"));            // saved on the server
    await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
    fetchData.mockRejectedValue(new Error("Failed to fetch"));
    search("אליה");
    fireEvent.click(markBtn("אליה מלכה"));            // queued
    await screen.findByText(/לא נשמר: אליה מלכה/);
    cleanup();                                         // reload, still offline
    mount();
    await screen.findByText(/אין חיבור כרגע/);
    search("מ");
    await waitFor(() => expect(markBtn("מאיה גבאי")).toHaveAttribute("aria-pressed", "true"));
    expect(markBtn("אליה מלכה")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/ממתין לשליחה/)).toBeInTheDocument();
  });
});

describe("192 P-10 — the greeter's link stops pulling while the phone is locked", () => {
  let hidden = false;
  beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  });
  afterEach(() => { delete document.hidden; });
  const setHidden = (h) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };

  it("pauses when hidden, pulls at once and resumes when shown", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(fetchData).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); });
    expect(fetchData).toHaveBeenCalledTimes(2);
    await act(async () => { setHidden(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(25000 * 4); });
    expect(fetchData).toHaveBeenCalledTimes(2);
    await act(async () => { setHidden(false); });
    expect(fetchData).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); });
    expect(fetchData).toHaveBeenCalledTimes(4);
  });
});
