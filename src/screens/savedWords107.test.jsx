// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { eventSaveState } from "../utils/saveState.js";
import { SYNC_STATUS } from "../utils/cloudSync.js";

/* WORKPLAN 107: "נשמר" was said before the cloud had answered. The setup form
 * kept "הפרטים נשמרו ✓" on screen under a header chip reading "שגיאה בשמירה".
 * A screen that says "saved" itself now reads the chip's own state. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchEventGifts: async () => [] }));
const EventSetupScreen = (await import("./EventSetupScreen.jsx")).default;
const CostScreen = (await import("./CostScreen.jsx")).default;
const MessagesScreen = (await import("./MessagesScreen.jsx")).default;
const PhotoRetentionNotice = (await import("../components/feedback/PhotoRetentionNotice.jsx")).default;

const base = { id: "e1", name: "החתונה של נוי ועידו", type: "חתונה", date: "", venue: "", guests: [], tables: [], seating: {} };
const held   = { ...base, cloudId: "c1", version: 4, syncedVersion: 4 };
const edited = { ...base, cloudId: "c1", version: 5, syncedVersion: 4 };
const STATES = {
  synced:  eventSaveState({ signedIn: true,  syncStatus: SYNC_STATUS.SYNCED,     event: held }),
  device:  eventSaveState({ signedIn: false, syncStatus: SYNC_STATUS.LOCAL_ONLY, event: base }),
  pending: eventSaveState({ signedIn: true,  syncStatus: SYNC_STATUS.SYNCED,     event: edited }),
  saving:  eventSaveState({ signedIn: true,  syncStatus: SYNC_STATUS.SYNCING,    event: edited }),
  failed:  eventSaveState({ signedIn: true,  syncStatus: SYNC_STATUS.ERROR,      event: edited }),
  lost:    eventSaveState({ signedIn: true,  cloudPaused: true, syncStatus: SYNC_STATUS.SYNCED, event: edited }),
};
const WAITING = "נשמר במכשיר, ונשלח עכשיו לענן";
const DEVICE_ONLY = "נשמר במכשיר הזה בלבד, עוד לא בענן";
const EXPECT = { synced: null, device: null, pending: WAITING, saving: WAITING, failed: DEVICE_ONLY, lost: DEVICE_ONLY };

describe("the setup form after a save", () => {
  for (const [name, words] of Object.entries(EXPECT)) {
    it(`${name}: ${words || "הפרטים נשמרו"}`, () => {
      const showToast = vi.fn();
      const { container } = render(
        <MemoryRouter><EventSetupScreen activeEvent={base} patchEvent={() => {}} go={() => {}} showToast={showToast} saveState={STATES[name]} /></MemoryRouter>);
      fireEvent.change(screen.getByPlaceholderText("לדוגמה: אולמי גן עדן, תל אביב"), { target: { value: "גן" } });
      fireEvent.click(screen.getByRole("button", { name: "שמרו בלבד" }));
      const text = container.textContent;
      if (words) {
        expect(text).toContain(words);
        expect(text).not.toMatch(/הפרטים נשמרו|עודכן בהצלחה/);
        expect(screen.queryByRole("button", { name: "נשמר" })).toBeNull();
      } else {
        expect(text).toContain("הפרטים נשמרו");
        expect(screen.getByRole("button", { name: "נשמר" })).toBeInTheDocument();
        expect(text).not.toContain("בענן");
      }
      // Said at the tap, before any write went out: never "saved".
      expect(showToast.mock.calls.map(c => c[0])).toEqual(["פרטי האירוע עודכנו ✓"]);
    });
  }

  it("leaving with edits does not say 'saved' either", () => {
    const showToast = vi.fn();
    const { unmount } = render(
      <MemoryRouter><EventSetupScreen activeEvent={base} patchEvent={() => {}} go={() => {}} showToast={showToast} saveState={STATES.synced} /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText("לדוגמה: אולמי גן עדן, תל אביב"), { target: { value: "גן" } });
    unmount();
    expect(showToast.mock.calls.map(c => c[0])).toEqual(["פרטי האירוע עודכנו ✓"]);
  });
});

describe("the budget's own line under the table", () => {
  for (const [name, words] of Object.entries(EXPECT)) {
    it(`${name}: ${words || "✓ נשמר אוטומטית"}`, () => {
      const { container } = render(<CostScreen activeEvent={base} patchEvent={() => {}} showToast={() => {}} saveState={STATES[name]} />);
      const line = container.querySelector("[class*='savedHint']");
      expect(line.textContent.trim()).toBe(words || "נשמר אוטומטית");
      expect(!!line.querySelector("svg")).toBe(!words);
    });
  }
});

describe("toasts said at the tap", () => {
  it("a message template is 'updated', not 'saved'", () => {
    const showToast = vi.fn();
    render(<MemoryRouter><MessagesScreen activeEvent={{ ...base, guests: [{ id: "g1", name: "טל", rsvp: "pending", phone: "0501234567" }] }} patchEvent={() => {}} showToast={showToast} /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole("button", { name: /ערכו תבנית/ })[0]);
    fireEvent.change(document.querySelector("textarea"), { target: { value: "שלום {{שם}}" } });
    fireEvent.click(screen.getByRole("button", { name: "שמרו" }));
    expect(showToast).toHaveBeenCalledWith("התבנית עודכנה ✓");
  });

  it("postponing the photo deletion holds from the cloud save — the server deletes by its own copy", () => {
    vi.useFakeTimers({ now: new Date("2027-06-28T12:00:00Z") });
    try {
      const showToast = vi.fn();
      render(<PhotoRetentionNotice ev={{ ...held, date: "2027-06-01", eventSite: { coverPhoto: "https://x.test/a.jpg" } }} patchEvent={() => {}} showToast={showToast} />);
      fireEvent.click(screen.getByRole("button"));
      expect(showToast).toHaveBeenCalledWith("התמונות יישמרו ל-30 ימים נוספים, ברגע שהשינוי יישמר בענן");
    } finally { vi.useRealTimers(); }
  });
});

it("the seating screen does not promise an immediate save — the cloud write waits 1.5 s, or fails", () => {
  expect(readFileSync("src/screens/SeatingScreen.jsx", "utf8")).not.toMatch(/נשמר מיידית/);
});
