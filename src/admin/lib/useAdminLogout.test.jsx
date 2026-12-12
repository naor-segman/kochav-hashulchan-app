// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

const signOut = vi.fn(async () => ({ error: null }));
vi.mock("../../lib/supabase.js", () => ({ supabase: { auth: { signOut: (...a) => signOut(...a) } } }));
const { useAdminLogout } = await import("./useAdminLogout.js");

function Btn() { const out = useAdminLogout(); return <button onClick={out}>יציאה</button>; }

/* Owner 12.12: leaving the panel signs out THIS device only — the default
 * (global) scope also signed out the phone and every other device. */
describe("useAdminLogout", () => {
  it("signs out this device only", async () => {
    render(<MemoryRouter><Btn /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "יציאה" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
