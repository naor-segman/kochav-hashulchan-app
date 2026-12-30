// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

/* "מי מנהל את האירוע" — round 3 (owner 30.12): an addition waits 14 days for
 * the address to sign in. Past them the owner's card says so and renews it
 * (the same call as adding — the server starts the 14 days again). */

const calls = { invite: [] };
let info = null;
vi.mock("../../utils/eventManagers.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    listManagers: vi.fn(async () => info),
    inviteManager: vi.fn(async (cloudId, email) => {
      calls.invite.push([cloudId, email]);
      info = { ...info, invite: { ...info.invite, expired: false, expires_at: new Date(Date.now() + 14 * 864e5).toISOString() } };
      return { invite_id: "i2", email };
    }),
  };
});
const { default: EventManagersCard } = await import("./EventManagersCard.jsx");

const EV = { id: "e1", name: "החתונה", cloudId: "c1", ownerId: "u1" };
const owner = { role: "owner", email: "me@x.test", is_me: true };

beforeEach(() => { calls.invite = []; });

describe("EventManagersCard — the addition's 14 days (round 3)", () => {
  it("an open addition: waiting, with what is left; no renew", async () => {
    info = { i_am_owner: true, managers: [owner], invite: { id: "i1", email: "dana@gmail.com", expired: false, expires_at: new Date(Date.now() + 10 * 864e5 + 3600e3).toISOString() } };
    render(<EventManagersCard activeEvent={EV} userId="u1" showToast={() => {}} />);
    const row = await screen.findByTestId("managers-invite");
    expect(row.textContent).toContain("ממתין שיתחבר");
    expect(row.textContent).toContain("בתוקף עוד 10 ימים");
    expect(row.dataset.expired).toBeUndefined();
    expect(screen.queryByTestId("managers-renew")).toBeNull();
  });
  it("an expired addition: said so, and renewed with the same address", async () => {
    info = { i_am_owner: true, managers: [owner], invite: { id: "i1", email: "dana@gmail.com", expired: true, expires_at: new Date(Date.now() - 864e5).toISOString() } };
    const toast = vi.fn();
    render(<EventManagersCard activeEvent={EV} userId="u1" showToast={toast} />);
    const row = await screen.findByTestId("managers-invite");
    expect(row.dataset.expired).toBe("true");
    expect(row.textContent).toContain("פג תוקף");
    expect(row.textContent).toContain("עברו 14 יום");
    fireEvent.click(screen.getByTestId("managers-renew"));
    await waitFor(() => expect(calls.invite).toEqual([["c1", "dana@gmail.com"]]));
    await waitFor(() => expect(screen.getByTestId("managers-invite").textContent).toContain("ממתין שיתחבר"));
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("חודש ל-14 יום"));
  });
});
