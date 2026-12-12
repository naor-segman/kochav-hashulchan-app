// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";

/* 149 (owner, 7.12): the account notice that the "העתיקו" button shows must
 * also come up when the host selects the address in the field and copies it
 * by hand — and the copy must not go through, exactly as the button's does not. */

let user = null;
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { useShareGate } = await import("./useShareGate.jsx");

function Field() {
  const { copyGuard, gate } = useShareGate();
  return (
    <>
      <input readOnly value="https://plan.unica-events.co.il/s/x" aria-label="קישור" onCopy={copyGuard("הקישור לאתר האירוע")} />
      {gate}
    </>
  );
}

// fireEvent returns false when a handler called preventDefault.
const copyWentThrough = () => fireEvent.copy(screen.getByLabelText("קישור"));

describe("copying a link field by hand (149)", () => {
  beforeEach(() => { user = null; });

  it("without an account: the copy is stopped and the account notice opens", () => {
    render(<MemoryRouter><Field /></MemoryRouter>);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(copyWentThrough()).toBe(false);
    expect(screen.getByRole("alertdialog").textContent).toContain("כמו הקישור לאתר האירוע,");
    // The dialog used to prefix "הקישור ל" to a phrase that already said it.
    expect(screen.getByRole("alertdialog").textContent).not.toContain("הקישור להקישור");
    // "הכל שבניתם" is not Hebrew; "כל מה שבניתם" is (192, verifier).
    expect(screen.getByRole("alertdialog").textContent).toContain("כל מה שבניתם עד עכשיו עובר איתכם");
    expect(screen.getByRole("alertdialog").textContent).not.toContain("הכל שבניתם");
  });

  it("with an account: the copy goes through and nothing opens", () => {
    user = { id: "u1" };
    render(<MemoryRouter><Field /></MemoryRouter>);
    expect(copyWentThrough()).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
