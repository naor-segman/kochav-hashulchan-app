// @vitest-environment jsdom
// 166 — turning the evening summary on and off in "החשבון שלי".
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

const m = {
  pushSupport: vi.fn(), currentSubscription: vi.fn(), subscribeDailySummary: vi.fn(),
  unsubscribeDailySummary: vi.fn(), resyncSubscription: vi.fn(),
};
vi.mock("../../utils/pushSubscription.js", () => ({
  pushSupport: (...a) => m.pushSupport(...a),
  currentSubscription: (...a) => m.currentSubscription(...a),
  subscribeDailySummary: (...a) => m.subscribeDailySummary(...a),
  unsubscribeDailySummary: (...a) => m.unsubscribeDailySummary(...a),
  resyncSubscription: (...a) => m.resyncSubscription(...a),
}));
const { default: DailyPushSettings } = await import("./DailyPushSettings.jsx");

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.currentSubscription.mockResolvedValue(null);
  m.resyncSubscription.mockResolvedValue(true);
});

describe("DailyPushSettings", () => {
  it("a build without the VAPID key offers nothing", () => {
    m.pushSupport.mockReturnValue("unconfigured");
    const { container } = render(<DailyPushSettings />);
    expect(container).toBeEmptyDOMElement();
  });

  it("iPhone in a Safari tab: add to the home screen first, and no button that cannot work", () => {
    m.pushSupport.mockReturnValue("ios-install");
    render(<DailyPushSettings />);
    const s = screen.getByTestId("daily-push");
    expect(s).toHaveTextContent("באייפון, קודם מוסיפים את האתר למסך הבית");
    expect(s).toHaveTextContent("הוספה למסך הבית");
    expect(screen.queryByRole("button")).toBeNull();
    expect(m.currentSubscription).not.toHaveBeenCalled();
  });

  it("blocked notifications and browsers without push say what to do", () => {
    m.pushSupport.mockReturnValue("denied");
    const a = render(<DailyPushSettings />);
    expect(screen.getByTestId("daily-push")).toHaveTextContent("ההתראות חסומות");
    a.unmount();
    m.pushSupport.mockReturnValue("unsupported");
    render(<DailyPushSettings />);
    expect(screen.getByTestId("daily-push")).toHaveTextContent("הדפדפן הזה לא מקבל התראות");
  });

  it("off → on", async () => {
    m.pushSupport.mockReturnValue("ok");
    m.subscribeDailySummary.mockResolvedValue({});
    render(<DailyPushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "שלחו לי סיכום יומי" }));
    expect(await screen.findByText(/הטלפון הזה מקבל את הסיכום היומי/)).toBeInTheDocument();
    expect(m.subscribeDailySummary).toHaveBeenCalledTimes(1);
    expect(m.resyncSubscription).not.toHaveBeenCalled();
  });

  it("on → off; an existing subscription is saved again for this account", async () => {
    m.pushSupport.mockReturnValue("ok");
    m.currentSubscription.mockResolvedValue({ endpoint: "https://x" });
    m.unsubscribeDailySummary.mockResolvedValue();
    render(<DailyPushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "הפסיקו את הסיכום בטלפון הזה" }));
    expect(await screen.findByRole("button", { name: "שלחו לי סיכום יומי" })).toBeInTheDocument();
    expect(m.unsubscribeDailySummary).toHaveBeenCalledTimes(1);
    expect(m.resyncSubscription).toHaveBeenCalledTimes(1);
  });

  it("the permission refused: an alert, and the state re-read", async () => {
    m.pushSupport.mockReturnValueOnce("ok").mockReturnValue("denied");
    m.subscribeDailySummary.mockRejectedValue(new Error("denied"));
    render(<DailyPushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "שלחו לי סיכום יומי" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ההתראות לא אושרו");
    await waitFor(() => expect(screen.getByTestId("daily-push")).toHaveTextContent("ההתראות חסומות"));
  });

  it("a server failure: a calm alert, still off", async () => {
    m.pushSupport.mockReturnValue("ok");
    m.subscribeDailySummary.mockRejectedValue(new Error("save_failed"));
    render(<DailyPushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "שלחו לי סיכום יומי" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("לא הצלחנו להפעיל את הסיכום כרגע");
    expect(screen.getByRole("button", { name: "שלחו לי סיכום יומי" })).toBeInTheDocument();
  });

  it("every class resolves (bug class 9)", async () => {
    m.pushSupport.mockReturnValue("ok");
    const { container } = render(<DailyPushSettings sectionClassName="s" labelClassName="l" />);
    await screen.findByRole("button");
    expect(container.innerHTML).not.toMatch(/class="[^"]*undefined/);
  });
});
