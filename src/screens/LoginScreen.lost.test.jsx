// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen } from "../test/dom.js";

/* Resync check (11.12): while the session is lost the account stays on screen,
 * so `user` is set — and the banner's "התחברו שוב" brought the host to /login
 * only to be redirected straight back. The form has to show. */
let auth;
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
const LoginScreen = (await import("./LoginScreen.jsx")).default;
const show = () => render(
  <MemoryRouter initialEntries={["/login"]}>
    <Routes>
      <Route path="/login" element={<LoginScreen />} />
      <Route path="/app" element={<p>APP</p>} />
    </Routes>
  </MemoryRouter>);

describe("LoginScreen — signing back in after the session was lost", () => {
  it("shows the form instead of redirecting", () => {
    auth = { user: { id: "u1", email: "a@x.co" }, loading: false, signIn: vi.fn(), cloudPaused: true };
    show();
    expect(screen.queryByText("APP")).toBeNull();
    expect(document.querySelector('input[type="email"]')).not.toBeNull();
  });
  it("a live session still goes straight on", () => {
    auth = { user: { id: "u1" }, loading: false, signIn: vi.fn(), cloudPaused: false };
    show();
    expect(screen.getByText("APP")).toBeTruthy();
  });
});
