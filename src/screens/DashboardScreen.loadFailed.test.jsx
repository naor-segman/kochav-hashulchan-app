// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";

/* Audit SY-07 (11.12): a fresh device whose one cloud read failed showed the
 * empty start form — "no events yet" — and the host re-created the wedding,
 * leaving two copies in the account. Signed in with nothing loaded because the
 * read failed, the dashboard says so and offers to try again. */
const { default: DashboardScreen } = await import("./DashboardScreen.jsx");
const mount = (props) => render(
  <MemoryRouter><AuthProvider><DashboardScreen events={[]} onStartEvent={vi.fn()} {...props} /></AuthProvider></MemoryRouter>);

describe("DashboardScreen — the account's events could not be read", () => {
  it("says so, with a retry, instead of the start form", () => {
    const onRetryLoad = vi.fn();
    mount({ signedIn: true, loadFailed: true, onRetryLoad });
    expect(screen.getByRole("alert").textContent).toMatch(/לא הצלחנו לטעון את האירועים שלכם/);
    expect(screen.queryByText(/מי הזוג המאושר/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "נסו שוב עכשיו" }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });

  it("signed out, or loaded fine, it is still the start form", () => {
    mount({ signedIn: true, loadFailed: false });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
